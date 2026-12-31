// End-to-end test of the Spotify playlists view in headless Chrome, against a stand-in Spotify (sign-in with PKCE,
// tokens, profile, playlists, playlist items, liked songs) and the real sign-in page from spotify/. It checks
// signing in (handed back by the page, or pasted), matching songs to a music folder, loading them, store links,
// filters, copying the missing songs, retries, the quota message, refreshing the sign-in, caching and disconnecting.
// Usage: node tests/spotify.browser.test.js index.html [output folder]
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { chromium } = require('playwright');
const { FAKES } = require('./fakes');
const { synth, wav, aiff } = require('./synth');

const file = process.argv[2], out = path.resolve(process.argv[3] || 'test-output');
let url = 'file://' + path.resolve(file); // (replaced below by the app served from the test server)
const pageFile = path.join(path.dirname(path.resolve(file)), 'spotify', 'index.html'), appFile = path.resolve(file);
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};

// ---------- the music folder: short tone files named like real songs
const S = synth(22050);
const tone = (f) => { const x = new Float32Array(22050 * 2); S.tone(x, f, 0, 2, 0.2); return x; };
const LOCAL = [
  ['Childish Gambino - Arrangement (ft Gonage).wav', 220],
  ['Daft Punk - One More Time (Radio Edit).wav', 247],
  ['Simon & Garfunkel - The Boxer.wav', 262],
  ['Beyonce - Halo.wav', 277],
  ['Adele - Hello.wav', 294]
];
const folder = path.join(out, 'spotify', 'Music');
fs.rmSync(path.join(out, 'spotify'), { recursive: true, force: true });
fs.mkdirSync(folder, { recursive: true });
for (const [n, f] of LOCAL) fs.writeFileSync(path.join(folder, n), wav(tone(f), 22050));
fs.writeFileSync(path.join(folder, 'Track 01.aiff'), aiff(tone(311), 22050, { TIT2: 'Track 01', TSRC: 'USRC17607839' }));
const allFiles = fs.readdirSync(folder);

// ---------- a stand-in Spotify
const CLIENT = 'abcdef0123456789abcdef0123456789';
const tr = (id, name, artists, extra = {}) => Object.assign({ type: 'track', id, name, artists: artists.map((a) => ({ name: a })), album: { name: name + ' (single)' }, duration_ms: 2000,
  external_ids: { isrc: '' }, external_urls: { spotify: 'https://open.spotify.com/track/' + id }, is_local: false }, extra);
const LIKED = [
  tr('t1', 'Arrangement (feat. Gonage)', ['Childish Gambino']),
  tr('t2', 'One More Time', ['Daft Punk']),
  tr('t3', 'The Boxer', ['Simon & Garfunkel']),
  tr('t4', 'Halo', ['Beyoncé']),
  tr('t5', 'Smells Like Teen Spirit', ['Nirvana'], { external_ids: { isrc: 'US-RC1-76-07839' } }),
  tr('t6', 'Hello', ['Lionel Richie']),
  tr('t7', 'Get Lucky (feat. Pharrell Williams)', ['Daft Punk', 'Pharrell Williams'])
];
for (let i = 0; i < 53; i++) LIKED.push(tr('x' + i, 'Filler Song ' + i, ['Nobody ' + i])); // 60 in all: two pages of 50
const PLAYLISTS = [
  { id: 'pl1', name: 'Mashup Night', snapshot_id: 's1', owner: { display_name: 'JD' }, items: { total: 3 }, external_urls: { spotify: 'https://open.spotify.com/playlist/pl1' } },
  { id: 'pl2', name: 'Old Shape', snapshot_id: 's1', owner: { display_name: 'JD' }, tracks: { total: 2 }, external_urls: { spotify: 'https://open.spotify.com/playlist/pl2' } },
  { id: 'ed1', name: 'Today\'s Top Hits', snapshot_id: 'e1', owner: { display_name: 'Spotify' }, items: { total: 50 }, external_urls: { spotify: 'https://open.spotify.com/playlist/ed1' } },
  { id: 'busy', name: 'Busy One', snapshot_id: 'b1', owner: { display_name: 'JD' }, items: { total: 1 }, external_urls: { spotify: 'https://open.spotify.com/playlist/busy' } },
  { id: 'quota', name: 'Quota One', snapshot_id: 'q1', owner: { display_name: 'JD' }, items: { total: 1 }, external_urls: { spotify: 'https://open.spotify.com/playlist/quota' } }
];
const ITEMS = {
  pl1: [{ item: LIKED[1], is_local: false }, { item: LIKED[6], is_local: false }, { item: { type: 'episode', id: 'e9', name: 'A podcast' }, is_local: false }],
  pl2: [{ track: LIKED[2], is_local: false }, { track: tr('loc', 'My Own Edit', ['JD'], { external_urls: {}, is_local: true }), is_local: true }],
  busy: [{ item: LIKED[3] }]
};
const log = [];
const codes = new Map();
const tokens = { access: new Set(), refresh: new Set() };
let busyHits = 0;
const b64url = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname;
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Expose-Headers': 'Retry-After' };
  const send = (code, body, extra = {}) => { res.writeHead(code, Object.assign({ 'Content-Type': 'application/json' }, cors, extra)); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
  log.push(req.method + ' ' + p + u.search);
  if (p.startsWith('/songs/')) { const f = path.join(folder, decodeURIComponent(p.slice(7))); res.writeHead(200, cors); res.end(fs.readFileSync(f)); return; }
  if (p === '/app/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(fs.readFileSync(appFile)); return; } // (the app served from the site, like GitHub Pages does)
  if (p === '/spotify/' || p === '/coop/spotify/') { // the real sign-in page; /coop/ cuts the link to the app, like some sign-in pages do
    res.writeHead(200, Object.assign({ 'Content-Type': 'text/html; charset=utf-8' }, p.startsWith('/coop') ? { 'Cross-Origin-Opener-Policy': 'same-origin' } : {}));
    res.end(fs.readFileSync(pageFile)); return;
  }
  if (p === '/accounts/authorize') {
    const q = u.searchParams;
    const bad = q.get('client_id') !== CLIENT ? 'INVALID_CLIENT: Invalid client' : q.get('response_type') !== 'code' ? 'bad response_type' : q.get('code_challenge_method') !== 'S256' ? 'bad method'
      : !/(playlist-read-private).*(user-library-read)|(user-library-read).*(playlist-read-private)/.test(q.get('scope') || '') ? 'bad scope' : !q.get('redirect_uri') ? 'no redirect' : '';
    if (bad) { res.writeHead(400, { 'Content-Type': 'text/plain' }); res.end(bad); return; }
    const deny = server.deny;
    const code = 'CODE' + crypto.randomBytes(8).toString('hex');
    codes.set(code, { challenge: q.get('code_challenge'), redirect: q.get('redirect_uri') });
    const back = new URL(q.get('redirect_uri'));
    if (deny) back.searchParams.set('error', 'access_denied'); else back.searchParams.set('code', code);
    back.searchParams.set('state', q.get('state'));
    res.writeHead(302, { Location: back.toString() }); res.end(); return;
  }
  if (p === '/accounts/api/token' && req.method === 'POST') {
    let body = ''; for await (const c of req) body += c;
    const f = new URLSearchParams(body);
    if (f.get('client_id') !== CLIENT) return send(400, { error: 'invalid_client' });
    if (f.get('grant_type') === 'authorization_code') {
      const c = codes.get(f.get('code'));
      if (!c) return send(400, { error: 'invalid_grant', error_description: 'Invalid authorization code' });
      if (c.redirect !== f.get('redirect_uri')) return send(400, { error: 'invalid_grant', error_description: 'Invalid redirect URI' });
      if (b64url(crypto.createHash('sha256').update(f.get('code_verifier') || '').digest()) !== c.challenge) return send(400, { error: 'invalid_grant', error_description: 'code_verifier was incorrect' });
      codes.delete(f.get('code'));
      const a = 'AT' + crypto.randomBytes(4).toString('hex'), r = 'RT' + crypto.randomBytes(4).toString('hex');
      tokens.access.add(a); tokens.refresh.add(r);
      return send(200, { access_token: a, token_type: 'Bearer', scope: 'playlist-read-private user-library-read', expires_in: 3600, refresh_token: r });
    }
    if (f.get('grant_type') === 'refresh_token') {
      if (!tokens.refresh.has(f.get('refresh_token'))) return send(400, { error: 'invalid_grant', error_description: 'Refresh token revoked' });
      tokens.refresh.delete(f.get('refresh_token'));
      const a = 'AT' + crypto.randomBytes(4).toString('hex'), r = 'RT' + crypto.randomBytes(4).toString('hex');
      tokens.access.add(a); tokens.refresh.add(r);
      return send(200, { access_token: a, token_type: 'Bearer', expires_in: 3600, refresh_token: r });
    }
    return send(400, { error: 'unsupported_grant_type' });
  }
  if (p.startsWith('/api/')) {
    const auth = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!tokens.access.has(auth)) return send(401, { error: { status: 401, message: 'The access token expired' } });
    const base = `http://127.0.0.1:${server.address().port}/api`, off = +(u.searchParams.get('offset') || 0), lim = +(u.searchParams.get('limit') || 20);
    const page = (all, href) => ({ href, limit: lim, offset: off, total: all.length, items: all.slice(off, off + lim), next: off + lim < all.length ? `${href}?offset=${off + lim}&limit=${lim}` : null, previous: null });
    if (p === '/api/me') return send(200, { id: 'jd', display_name: 'JD', type: 'user' });
    if (p === '/api/me/playlists') return send(200, page(PLAYLISTS, base + '/me/playlists'));
    if (p === '/api/me/tracks') return send(200, page(LIKED.map((t) => ({ added_at: '2026-12-01T00:00:00Z', track: t })), base + '/me/tracks'));
    const m = /^\/api\/playlists\/([^/]+)\/items$/.exec(p);
    if (m) {
      if (m[1] === 'ed1') return send(404, { error: { status: 404, message: 'Resource not found' } });
      if (m[1] === 'quota') return send(429, { error: { status: 429, message: 'API quota exceeded' }, reason: 'QUOTA_EXCEEDED' }, { 'Retry-After': '3600' });
      if (m[1] === 'busy' && busyHits++ === 0) return send(429, { error: { status: 429, message: 'API rate limit exceeded' } }, { 'Retry-After': '1' });
      return send(200, page(ITEMS[m[1]] || [], `${base}/playlists/${m[1]}/items`));
    }
    return send(404, { error: { status: 404, message: 'no such endpoint' } });
  }
  res.writeHead(404); res.end();
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  // The app runs from another address than the sign-in page (localhost, not 127.0.0.1), like the app on your PC and the
  // sign-in page on GitHub Pages: the code comes back by message. (Served rather than opened as a file: this test browser
  // doesn't always share a file page's storage between its tabs, which the "opened again" part needs.)
  url = base.replace('127.0.0.1', 'localhost') + '/app/';
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--disable-background-networking', '--no-first-run'] });
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  await ctx.addInitScript(FAKES);
  await ctx.addInitScript(`window.__mtime = 1767100000000; window.FUD_SPOTIFY_ACCOUNTS = '${base}/accounts'; window.FUD_SPOTIFY_API = '${base}/api';
    if (!localStorage.getItem('fudprn.settings')) localStorage.setItem('fudprn.settings', JSON.stringify({ spotifyRedirect: '${base}/spotify/' }));`);
  const open = async () => {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console: ' + m.text()); });
    await page.goto(url);
    await page.waitForTimeout(300);
    await page.evaluate(async ([b, names]) => {
      const dir = window.__fakeDir('Music');
      for (const n of names) { const bytes = new Uint8Array(await (await fetch(`${b}/songs/${encodeURIComponent(n)}`)).arrayBuffer()); const w = await (await dir.getFileHandle(n, { create: true })).createWritable(); await w.write(bytes); await w.close(); }
      window.showDirectoryPicker = async () => dir; document.getElementById('btnFolder').click();
    }, [base, allFiles]);
    await page.waitForFunction((n) => window.__app.Lib.items.length === n && /ready/.test(document.getElementById('libStatus').textContent), allFiles.length, { timeout: 15000 });
    return { page, errs };
  };
  const text = (page, id) => page.evaluate((x) => document.getElementById(x).textContent.replace(/\s+/g, ' ').trim(), id);
  const rows = (page) => page.evaluate(() => [...document.querySelectorAll('#spRows .sprow')].map((r) => ({
    name: r.querySelector('.spwho b').textContent, have: r.classList.contains('have'), state: (r.querySelector('.spin, .spout') || {}).textContent,
    loads: [...r.querySelectorAll('button[data-load]')].map((b) => b.textContent).join(','), shops: [...r.querySelectorAll('.spact a')].map((a) => a.textContent + '=' + a.href), spotify: (r.querySelector('a.splink') || {}).href || ''
  })));

  // ---- signing in, with the sign-in page handing the code back
  let { page, errs } = await open();
  await page.click('#libTabs button[data-v="spotify"]');
  check('the Spotify tab shows the one-time setup, with the Redirect URI to copy', !(await page.isHidden('#spSetup')) && (await text(page, 'spRedirShow')) === base + '/spotify/' && /developer\.spotify\.com\/dashboard/.test(await page.innerHTML('#spSetup')), await text(page, 'spRedirShow'));
  check('…and hides the song list and its buttons', await page.isHidden('#list') && await page.isHidden('#btnSplitAll'));
  const shot = async (name) => { if (process.env.SHOTS) { await page.locator('#library').screenshot({ path: path.join(process.env.SHOTS, name) }); } };
  await shot('spotify_setup.png');
  await page.fill('#spClient', 'not-a-client-id');
  await page.click('#spConnect');
  check('a Client ID that isn\'t one is caught before anything opens', /doesn't look like a Client ID/.test(await text(page, 'spMsg')), await text(page, 'spMsg'));
  await page.fill('#spClient', CLIENT);
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.click('#spConnect')]);
  await page.waitForFunction(() => /Connected as JD/.test(document.getElementById('spWho').textContent), null, { timeout: 15000 });
  check('Connect: the sign-in window opens, Spotify comes back to the sign-in page, and it hands the code to the app (PKCE checked)', true);
  await page.waitForTimeout(800);
  check('the sign-in window closes itself', popup.isClosed());
  const tokenReq = log.filter((l) => l.startsWith('POST /accounts/api/token')).length;
  check('the app swapped the code for a sign-in once', tokenReq === 1, log.filter((l) => /token/.test(l)));
  const auth = await page.evaluate(() => JSON.parse(localStorage.getItem('fudprn.spotify')));
  check('the sign-in is kept in this browser (Client ID, access and refresh tokens)', auth.clientId === CLIENT && /^AT/.test(auth.access) && /^RT/.test(auth.refresh) && auth.exp > Date.now(), auth && { clientId: auth.clientId, exp: auth.exp });
  await page.waitForFunction(() => document.querySelectorAll('#spRows .sprow').length >= 60, null, { timeout: 10000 });
  await shot('spotify_liked.png');
  let R = await rows(page);
  check('liked songs load first, all 60 (two pages of 50)', R.length === 60 && log.filter((l) => l.startsWith('GET /api/me/tracks')).length === 2, [R.length, log.filter((l) => l.startsWith('GET /api/me/tracks'))]);
  const by = (n) => R.find((r) => r.name === n);
  check('matched: "Arrangement (feat. Gonage)" is the folder\'s "Arrangement (ft Gonage)"', by('Arrangement (feat. Gonage)').have && /Arrangement \(ft Gonage\)/.test(by('Arrangement (feat. Gonage)').state), by('Arrangement (feat. Gonage)'));
  check('matched: "One More Time" (the radio edit file), "The Boxer" (Simon & Garfunkel), "Halo" (Beyoncé without the accent)', by('One More Time').have && by('The Boxer').have && by('Halo').have);
  check('matched by ISRC: "Smells Like Teen Spirit" is the AIFF called "Track 01"', by('Smells Like Teen Spirit').have && /Track 01/.test(by('Smells Like Teen Spirit').state));
  check('not matched: Lionel Richie\'s "Hello" (the folder has Adele\'s)', !by('Hello').have);
  check('songs you have load on deck 1 or 2', by('Halo').loads === '▸ 1,▸ 2');
  const lucky = by('Get Lucky (feat. Pharrell Williams)');
  check('songs you don\'t have link to Bandcamp, Beatport and Amazon searches', !lucky.have && lucky.shops.length === 3 && /bandcamp\.com\/search\?q=Daft%20Punk%20get%20lucky/.test(lucky.shops[0]), lucky.shops);
  check('every song links to Spotify (attribution)', R.every((r) => /^https:\/\/open\.spotify\.com\/track\//.test(r.spotify)));
  check('the summary counts them: 5 of 60 liked songs are in your music folder; 55 missing', /5 of 60 songs you liked on Spotify are in your music folder; 55 missing/.test(await text(page, 'spSum')), await text(page, 'spSum'));
  await page.click('#spShow button[data-show="have"]');
  check('"In my folder" shows just the 5', (await rows(page)).length === 5);
  await page.click('#spShow button[data-show="miss"]');
  check('"Missing" shows the other 55', (await rows(page)).length === 55 && (await rows(page)).every((r) => !r.have));
  await page.click('#spCopyMiss');
  await page.waitForTimeout(150);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check('Copy missing copies them as Artist - Title, one a line', clip.split('\n').length === 55 && clip.includes('Daft Punk, Pharrell Williams - Get Lucky (feat. Pharrell Williams)') && clip.includes('Lionel Richie - Hello'), clip.split('\n').slice(0, 3));
  await page.click('#spShow button[data-show="all"]');
  await page.evaluate(() => { const r = [...document.querySelectorAll('#spRows .sprow')].find((x) => x.querySelector('.spwho b').textContent === 'Halo'); r.querySelector('button[data-load="1"]').click(); });
  await page.waitForFunction(() => window.__app.deck1.track && /Halo/.test(window.__app.deck1.track.path), null, { timeout: 10000 });
  check('▸ 1 loads Beyonce - Halo on deck 1', true);
  await page.evaluate(() => document.querySelector('#spRows .sprow.have .spin').click());
  check('clicking a matched song\'s name finds it in the Songs tab', await page.evaluate(() => { const L = window.__app.Lib; return !document.getElementById('library').classList.contains('sp') && /One More Time|Arrangement|Boxer|Halo|Track 01/.test(L.view[L.sel].path); }));
  await page.click('#libTabs button[data-v="spotify"]');

  // ---- playlists
  const opts = await page.evaluate(() => [...document.querySelectorAll('#spList option')].map((o) => o.textContent));
  check('the list has Liked songs and your playlists with their song counts', opts.join('|') === "Liked songs|Mashup Night (3)|Old Shape (2)|Today's Top Hits (50)|Busy One (1)|Quota One (1)", opts);
  const loaded = (id) => page.waitForFunction((x) => window.__app.Sp.tracks.has(x) && !window.__app.Sp.busy, id, { timeout: 10000 });
  await page.selectOption('#spList', 'pl1');
  await loaded('pl1');
  R = await rows(page);
  check('a playlist: its songs (episodes left out), matched the same way', R.map((r) => r.name + (r.have ? '+' : '-')).join('|') === 'One More Time+|Get Lucky (feat. Pharrell Williams)-', R.map((r) => r.name));
  check('…with a link to open the playlist in Spotify', /Open the playlist in Spotify/.test(await page.innerHTML('#spSum')));
  await page.selectOption('#spList', 'pl2');
  await loaded('pl2');
  R = await rows(page);
  check('older answers (songs under "track") and your Spotify local files work too', R.length === 2 && R[0].name === 'The Boxer' && R[0].have && R[1].name === 'My Own Edit' && !R[1].spotify, R);
  await page.selectOption('#spList', 'ed1');
  await page.waitForTimeout(600);
  check('a playlist made by Spotify (404): it says Spotify doesn\'t share its songs with apps', /Spotify doesn't share the songs of “Today's Top Hits” with apps/.test(await text(page, 'spMsg')), await text(page, 'spMsg'));
  await page.selectOption('#spList', 'busy');
  await loaded('busy');
  check('"too many requests": it waits as Spotify asks, then gets the songs', busyHits === 2 && (await rows(page)).length === 1);
  await page.selectOption('#spList', 'quota');
  await page.waitForTimeout(700);
  check('the quota for personal apps used up: it stops and says when to try again', /used up what Spotify allows personal apps for now\. Try again in 1:00:00/.test(await text(page, 'spMsg')) && log.filter((l) => /playlists\/quota/.test(l)).length === 1, await text(page, 'spMsg'));

  // ---- the sign-in runs out: refreshed by itself
  await page.selectOption('#spList', 'liked');
  await page.evaluate(() => { const a = window.__app.Sp.auth; a.exp = 0; });
  const before = log.length;
  await page.click('#spRefresh');
  await page.waitForFunction(() => document.querySelectorAll('#spRows .sprow').length >= 60 && !window.__app.Sp.busy, null, { timeout: 10000 });
  const after = log.slice(before);
  check('an hour later: the sign-in is refreshed by itself, once (a new refresh token kept)', after.filter((l) => l.startsWith('POST /accounts/api/token')).length === 1 && (await page.evaluate(() => JSON.parse(localStorage.getItem('fudprn.spotify')).refresh)) !== auth.refresh, after);
  check('↻ Refresh gets the playlists and the liked songs again', after.filter((l) => l.startsWith('GET /api/me/playlists')).length === 1 && after.filter((l) => l.startsWith('GET /api/me/tracks')).length === 2, after);
  await page.evaluate(() => { const a = window.__app.Sp.auth; a.access = 'AT-EXPIRED'; a.exp = Date.now() + 3600e3; });
  const before401 = log.length;
  await page.click('#spRefresh');
  await page.waitForFunction(() => document.querySelectorAll('#spRows .sprow').length >= 60 && !window.__app.Sp.busy, null, { timeout: 10000 });
  check('a sign-in Spotify won\'t take (401): refreshed and tried again', !/Signing|didn't/.test(await text(page, 'spMsg')) && (await page.evaluate(() => window.__app.Sp.auth.access)) !== 'AT-EXPIRED');
  check('…refreshed once, even with several requests turned away at the same time', log.slice(before401).filter((l) => l.startsWith('POST /accounts/api/token')).length === 1, log.slice(before401));
  // several requests that all find the sign-in run out at once: still one refresh, and still signed in
  const beforePar = log.length;
  const par = await page.evaluate(async () => {
    const a = window.__app.Sp.auth; a.exp = 0;
    const got = await Promise.all(['/me', '/me/playlists?limit=1', '/me/tracks?limit=1'].map((p) => window.__app.spGet(p).then(() => 'ok', (e) => String(e && e.message || e))));
    return { got, signedIn: !!(window.__app.Sp.auth && window.__app.Sp.auth.refresh), kept: !!JSON.parse(localStorage.getItem('fudprn.spotify')).refresh };
  });
  check('three requests at once with the sign-in run out: one refresh, all answered, still signed in', par.got.every((g) => g === 'ok') && par.signedIn && par.kept && log.slice(beforePar).filter((l) => l.startsWith('POST /accounts/api/token')).length === 1, [par, log.slice(beforePar)]);
  check('no errors', errs.length === 0, errs);

  // ---- opened again: still connected; playlists and liked songs come from what the app kept
  await page.close();
  const n0 = log.length;
  const again = await open();
  await again.page.click('#libTabs button[data-v="spotify"]');
  await again.page.waitForFunction(() => document.querySelectorAll('#spRows .sprow').length >= 60, null, { timeout: 10000 }).catch(async () => console.log('  info reopen', JSON.stringify(await again.page.evaluate(() => ({ msg: document.getElementById('spMsg').textContent, sum: document.getElementById('spSum').textContent, busy: window.__app.Sp.busy, cur: window.__app.Sp.cur, lists: !!window.__app.Sp.lists, auth: !!(window.__app.Sp.auth && window.__app.Sp.auth.refresh), setup: document.getElementById('spSetup').hidden, rows: document.querySelectorAll('#spRows .sprow').length, stored: localStorage.getItem('fudprn.spotify') }))), log.slice(n0)));
  const fresh = log.slice(n0).filter((l) => l.startsWith('GET /api/'));
  check('opened again: still connected, with the lists the app kept (only the profile is asked for)', /Connected as JD/.test(await text(again.page, 'spWho')) && fresh.join() === 'GET /api/me', fresh);
  await again.page.click('#spOut');
  check('Disconnect: back to the setup, the Client ID kept, the sign-in and the kept lists gone', !(await again.page.isHidden('#spSetup')) && (await again.page.inputValue('#spClient')) === CLIENT
    && await again.page.evaluate(async () => { await new Promise((r) => setTimeout(r, 300)); const a = JSON.parse(localStorage.getItem('fudprn.spotify')); const keys = await new Promise((r) => { const q = indexedDB.open('fudprn-dj'); q.onsuccess = () => { const g = q.result.transaction('kv').objectStore('kv').getAllKeys(); g.onsuccess = () => r(g.result); }; }); return !a.refresh && !a.access && !keys.some((k) => String(k).startsWith('spotify.')); }));

  // ---- the sign-in page can't reach the app (cut link): the code is pasted instead
  await again.page.evaluate((b) => { window.__app.settings.spotifyRedirect = b + '/coop/spotify/'; }, base);
  const [pop2] = await Promise.all([again.page.waitForEvent('popup'), again.page.click('#spConnect')]);
  await pop2.waitForSelector('#manual:not([hidden])', { timeout: 10000 });
  const code = await pop2.inputValue('#code');
  check('with the link cut, the sign-in page shows the code to paste', /^[A-Za-z0-9._~-]+:CODE[0-9a-f]+$/.test(code) && !(await again.page.isHidden('#spPasteRow')), code);
  await again.page.fill('#spPaste', 'wrongstate123:' + code.split(':')[1]);
  await again.page.click('#spUsePaste');
  check('a code from another sign-in is refused', /different sign-in/.test(await text(again.page, 'spMsg')), await text(again.page, 'spMsg'));
  await again.page.fill('#spPaste', code);
  await again.page.click('#spUsePaste');
  await again.page.waitForFunction(() => !document.getElementById('spMain').hidden && /Connected as JD/.test(document.getElementById('spWho').textContent), null, { timeout: 10000 });
  check('pasting the code connects', true);
  await pop2.close();
  await again.page.click('#spOut');
  await again.page.evaluate((b) => { window.__app.settings.spotifyRedirect = b + '/spotify/'; }, base);
  server.deny = true;
  const [pop3] = await Promise.all([again.page.waitForEvent('popup'), again.page.click('#spConnect')]);
  await again.page.waitForFunction(() => /cancelled/.test(document.getElementById('spMsg').textContent), null, { timeout: 10000 }).catch(() => {});
  check('saying no on Spotify\'s page: "sign-in was cancelled"', /Spotify sign-in was cancelled/.test(await text(again.page, 'spMsg')), await text(again.page, 'spMsg'));
  await pop3.close().catch(() => {});
  server.deny = false;
  check('no errors after opening again', again.errs.length === 0, again.errs);

  // ---- the app on the same site as the sign-in page (like mad-samurai.github.io/fudprn/), with the link cut: the site's
  // storage hands the code over, nothing to paste
  const ctx2 = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  await ctx2.addInitScript(FAKES);
  await ctx2.addInitScript(`window.FUD_SPOTIFY_ACCOUNTS = '${base}/accounts'; window.FUD_SPOTIFY_API = '${base}/api';
    if (!localStorage.getItem('fudprn.settings')) localStorage.setItem('fudprn.settings', JSON.stringify({ spotifyRedirect: '${base}/coop/spotify/' }));`);
  const site = await ctx2.newPage();
  const siteErrs = [];
  site.on('pageerror', (e) => siteErrs.push(String(e)));
  await site.goto(base + '/app/');
  await site.waitForTimeout(300);
  await site.click('#libTabs button[data-v="spotify"]');
  await site.fill('#spClient', CLIENT);
  const [pop4] = await Promise.all([site.waitForEvent('popup'), site.click('#spConnect')]);
  await site.waitForFunction(() => /Connected as JD/.test(document.getElementById('spWho').textContent), null, { timeout: 10000 }).catch(() => {});
  check('app on the same site, link cut: handed over through the site\'s storage, nothing to paste', /Connected as JD/.test(await text(site, 'spWho')), await text(site, 'spMsg'));
  await site.waitForTimeout(700);
  check('…and the sign-in page closes itself', pop4.isClosed());
  check('no errors on the site', siteErrs.length === 0, siteErrs);
  await ctx2.close();

  await browser.close();
  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
