// End-to-end test of timed lyrics (step 6) in real headless Chrome: lyrics from an .lrc file next to the song, from
// LRCLIB (a stand-in server here, with the real one's CORS rules), from what the speech AI heard (a stand-in that
// "hears" given words), the lines under the decks, the big view, jumping and looping by words, fixing a word, and
// finding or pasting lyrics. The lyrics are made up for the test.
// Usage: node tests/lyrics.browser.test.js index.html [output folder]
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');
const { FAKES, BRAVE } = require('./fakes');
const { mockModel } = require('./mock-model');

const file = process.argv[2], out = path.resolve(process.argv[3] || 'test-output');
const url = 'file://' + path.resolve(file);
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};
const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;

// ---------- test songs: steady tones, 16-bit WAV
const songsDir = path.join(out, 'lyrics', 'Music');
fs.rmSync(path.join(out, 'lyrics'), { recursive: true, force: true });
fs.mkdirSync(songsDir, { recursive: true });
function wav(secs, f1) {
  const sr = 44100, n = Math.round(sr * secs), b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const t = i / sr, v = 0.25 * Math.sin(2 * Math.PI * f1 * t) + 0.12 * Math.sin(2 * Math.PI * 55 * t);
    b.writeInt16LE(Math.round(v * 32767), 44 + i * 4); b.writeInt16LE(Math.round(v * 0.9 * 32767), 46 + i * 4);
  }
  return b;
}
const SONGS = {
  'Test Artist - Own File.wav': wav(20, 220),
  'Online Artist - Found Online.wav': wav(24, 247),
  'Online Artist - Word Synced.wav': wav(18, 262),
  'Nobody - Not Online.wav': wav(12, 294),
  'Untitled.wav': wav(10, 330)
};
for (const [n, b] of Object.entries(SONGS)) fs.writeFileSync(path.join(songsDir, n), b);
// the user's own .lrc file next to the first song (line times only)
const OWN_LRC = '[ti:Own File]\n[ar:Test Artist]\n[00:02.00]Morning comes over the hill\n[00:06.00]Coffee cups and quiet talk\n[00:10.00]Every window catches light\n[00:14.00]Here we go again tonight\n';
fs.writeFileSync(path.join(songsDir, 'Test Artist - Own File.lrc'), OWN_LRC);
const modelFile = path.join(out, 'lyrics', 'mock_htdemucs.onnx');
fs.writeFileSync(modelFile, mockModel());
const MOCK_SHA = require('crypto').createHash('sha256').update(mockModel()).digest('hex');

// ---------- what the stand-in LRCLIB knows
const FOUND_SYNCED = '[00:01.00]Paper boats along the river\n[00:05.00]Sailing slowly out of sight\n[00:09.00]Little lanterns on the water\n[00:13.00]Glowing softly through the night\n[00:17.00] \n';
const WORD_YAML = `version: '1.0'
metadata:
  title: Word Synced
  artist: Online Artist
lines:
- text: Count the stars with me
  start_ms: 2000
  end_ms: 4000
  words:
  - text: 'Count '
    start_ms: 2000
  - text: 'the '
    start_ms: 2400
  - text: 'stars '
    start_ms: 2700
  - text: 'with '
    start_ms: 3200
  - text: me
    start_ms: 3500
    end_ms: 4000
- text: One by one they fall
  start_ms: 6000
  end_ms: 8000
  words:
  - text: 'One '
    start_ms: 6000
  - text: 'by '
    start_ms: 6500
  - text: 'one '
    start_ms: 6800
  - text: 'they '
    start_ms: 7200
  - text: fall
    start_ms: 7500
    end_ms: 8000
`;
const LRCLIB_DB = [
  { id: 11, trackName: 'Found Online', artistName: 'Online Artist', albumName: 'Test Album', duration: 24, instrumental: false, hasWordSync: false, plainLyrics: FOUND_SYNCED.replace(/\[[^\]]*\]/g, ''), syncedLyrics: FOUND_SYNCED, lyricsfile: 'version: 1' },
  { id: 12, trackName: 'Found Online', artistName: 'Online Artist', albumName: 'Live', duration: 61, instrumental: false, hasWordSync: false, plainLyrics: 'Wrong version', syncedLyrics: '[00:01.00]Wrong version', lyricsfile: '' },
  { id: 21, trackName: 'Word Synced', artistName: 'Online Artist', albumName: 'A', duration: 30, instrumental: false, hasWordSync: false, plainLyrics: 'Count the stars', syncedLyrics: '[00:02.00]Count the stars with me (long edit)', lyricsfile: '' },
  { id: 22, trackName: 'Word Synced', artistName: 'Online Artist', albumName: 'B', duration: 18, instrumental: false, hasWordSync: true, plainLyrics: 'Count the stars with me\nOne by one they fall', syncedLyrics: '[00:02.00]Count the stars with me\n[00:06.00]One by one they fall', lyricsfile: WORD_YAML },
  { id: 31, trackName: 'Pasted Song', artistName: 'Someone', albumName: '', duration: 12, instrumental: false, hasWordSync: false, plainLyrics: 'Not timed\nat all', syncedLyrics: null, lyricsfile: '' }
];
// the stand-in speech AI: what it "hears" in each song's vocals (Found Online: its lyrics, 0.3 s after the line times,
// with one word misheard; Not Online: words of its own)
const heard = (lines) => lines.flatMap(([t0, text]) => text.split(' ').map((w, k) => ({ w, t: +(t0 + k * 0.4).toFixed(2), end: +(t0 + k * 0.4 + 0.3).toFixed(2) })));
const HEARD_FOUND = heard([[1.3, 'paper boats along the river'], [5.3, 'sailing slowly out of sights'], [9.3, 'little lanterns on the water'], [13.3, 'glowing softly through the night']]);
const HEARD_NOT_ONLINE = heard([[1.0, 'thunder rolling'], [2.0, 'over the bay.'], [5.5, 'nobody knows'], [6.6, 'my name']]);

// ---------- a local stand-in for jsDelivr, Hugging Face and LRCLIB
const ortDist = path.dirname(require.resolve('onnxruntime-web'));
const served = [], lrclibCalls = [];
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), p = decodeURIComponent(u.pathname);
  served.push(p);
  const cors = { 'Access-Control-Allow-Origin': '*' };
  if (p.startsWith('/lrclib/')) {
    if (req.method === 'OPTIONS') { // the real LRCLIB allows its client header in a preflight
      res.writeHead(200, Object.assign({ 'Access-Control-Allow-Methods': '*', 'Access-Control-Allow-Headers': 'content-type,x-user-agent,lrclib-client,lrclib-app-id,lrclib-api-key' }, cors));
      return res.end();
    }
    const q = Object.fromEntries(u.searchParams);
    lrclibCalls.push({ path: p.slice(7), q, client: req.headers['lrclib-client'] || null });
    if (p === '/lrclib/api/search') {
      const t = (q.track_name || q.q || '').toLowerCase(), a = (q.artist_name || '').toLowerCase();
      if (t === 'busy song') { res.writeHead(429, Object.assign({ 'Content-Type': 'application/json', 'Retry-After': '1' }, cors)); return res.end('{"name":"RateLimitExceeded"}'); }
      const rows = LRCLIB_DB.filter((r) => r.trackName.toLowerCase().includes(t) && r.artistName.toLowerCase().includes(a));
      res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors));
      return res.end(JSON.stringify(rows));
    }
    res.writeHead(404, cors); return res.end();
  }
  let f = null;
  if (p.startsWith('/ort/')) f = path.join(ortDist, path.basename(p));
  else if (p === '/model/htdemucs_embedded.onnx') f = modelFile;
  else if (p.startsWith('/songs/')) f = path.join(songsDir, path.basename(p));
  if (!f || !fs.existsSync(f)) { res.writeHead(404, cors); res.end('not found'); return; }
  const body = fs.readFileSync(f);
  const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm' };
  res.writeHead(200, Object.assign({ 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Content-Length': body.length }, cors));
  res.end(body);
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required', '--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-component-update']
  });
  async function open(opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addInitScript(`window.FUD_LRCLIB = '${base}/lrclib';`);
    await ctx.addInitScript(FAKES);
    if (opts.brave) await ctx.addInitScript(BRAVE);
    const mock = JSON.stringify(Object.assign({ songs: [{ secs: 24, words: HEARD_FOUND }, { secs: 12, words: HEARD_NOT_ONLINE }], delay: 250 }, opts.mock || {}));
    await ctx.addInitScript(`window.FUD_ORT_BASE = '${base}/ort/'; window.FUD_MODEL_URL = '${base}/model/htdemucs_embedded.onnx'; window.FUD_MODEL_SHA256 = '${MOCK_SHA}'; window.FUD_SPEECH_MOCK = ${mock};`);
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await page.goto(url);
    await page.waitForTimeout(400);
    return { ctx, page, errs };
  }
  // A pretend music folder with the test songs (and the user's .lrc file), opened the way Chrome would.
  const openFolder = (page) => page.evaluate(async ([b, names, lrc]) => {
    const dir = window.__fakeDir('Music');
    for (const n of names) {
      const bytes = new Uint8Array(await (await fetch(`${b}/songs/${encodeURIComponent(n)}`)).arrayBuffer());
      const w = await (await dir.getFileHandle(n, { create: true })).createWritable(); await w.write(bytes); await w.close();
    }
    const w = await (await dir.getFileHandle('Test Artist - Own File.lrc', { create: true })).createWritable(); await w.write(lrc); await w.close();
    window.__musicDir = dir;
    window.showDirectoryPicker = async () => dir;
    document.getElementById('btnFolder').click();
  }, [base, Object.keys(SONGS), OWN_LRC]);
  const text = (page, id) => page.evaluate((x) => document.getElementById(x).textContent, id);
  const hidden = (page, id) => page.evaluate((x) => document.getElementById(x).hidden, id);
  const fileText = (page, p) => page.evaluate((x) => { const f = window.__files[x]; return f ? new TextDecoder().decode(f.bytes.slice(0, f.size)) : null; }, p);
  const rec = (page, key) => page.evaluate((k) => new Promise((r) => { const q = indexedDB.open('fudprn-dj'); q.onsuccess = () => { const g = q.result.transaction('lyrics').objectStore('lyrics').get(k); g.onsuccess = () => r(g.result || null); }; }), key);
  const load = async (page, deck, re) => {
    await page.evaluate(([n, src]) => { const app = window.__app, it = app.Lib.items.find((x) => new RegExp(src).test(x.path)); return app.loadTrack(app['deck' + n], it, true); }, [deck, re.source]);
    await page.waitForFunction((n) => { const d = window.__app['deck' + n]; return d.lyr && d.lyr.state !== 'loading'; }, deck, { timeout: 15000 });
  };
  const deckLyr = (page, n) => page.evaluate((k) => { const L = window.__app['deck' + k].lyr; return L && { state: L.state, source: L.source, timed: L.timed, words: !!(L.lyrics && L.lyrics.words), lines: L.lines.map((l) => l.text), flat: L.flat.map((w) => [w.w, +w.t.toFixed(3), +w.end.toFixed(3), !!w.est]) }; }, n);
  const seekTo = (page, n, s) => page.evaluate(([k, x]) => window.__app.seek(window.__app['deck' + k], x), [n, s]);
  const posOf = (page, n) => page.evaluate((k) => window.__app.posNow(window.__app['deck' + k]), n);
  const center = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);

  // ======================================================================================= Chrome
  console.log('-- Chrome: lyrics from files, LRCLIB and the speech AI');
  let { ctx, page, errs } = await open();
  check('page loaded without errors, header says step 6', errs.length === 0 && /step 6/.test(await page.textContent('h1')), errs);
  check('each deck has a LYRICS strip with a big-view button, and the library a Time words switch (on)', await page.evaluate(() => [1, 2].every((n) => document.getElementById('lyrLines' + n) && document.getElementById('lyrBig' + n)) && document.getElementById('timeWords').checked));
  await openFolder(page);
  await page.waitForFunction(() => window.__app.Lib.items.length === 5, null, { timeout: 15000 });
  check('.lrc files are not listed as songs', !(await page.evaluate(() => window.__app.Lib.items.some((i) => /\.lrc$/.test(i.path)))));
  await page.mouse.click(700, 140);
  await page.waitForFunction(() => window.__app.A.ctx && window.__app.A.ctx.state === 'running', null, { timeout: 5000 });

  // ---- 1. the user's own .lrc file
  await load(page, 1, /Own File/);
  let L1 = await deckLyr(page, 1);
  check('own .lrc: read from next to the song, 4 lines with their times', L1.state === 'ok' && L1.source === 'file' && L1.timed && L1.lines.length === 4 && L1.lines[1] === 'Coffee cups and quiet talk', L1);
  check('own .lrc: the strip says where the lyrics came from (line times)', /From your \.lrc file · line times/.test(await text(page, 'lyrMsg1')), await text(page, 'lyrMsg1'));
  check('own .lrc: no online lookup for a song that has its lyrics', !lrclibCalls.some((c) => /own file/i.test(c.q.track_name || '')), lrclibCalls);
  await seekTo(page, 1, 7.0);
  await page.waitForTimeout(250);
  const strip = await page.evaluate(() => [...document.querySelectorAll('#lyrLines1 .ll')].map((l) => [l.className, l.textContent]));
  check('strip: three lines, the current one in the middle', strip.length === 3 && /cur/.test(strip[1][0]) && strip[1][1] === 'Coffee cups and quiet talk' && strip[0][1] === 'Morning comes over the hill' && strip[2][1] === 'Every window catches light', strip);
  const marks = await page.evaluate(() => [...document.querySelectorAll('#lyrLines1 .ll.cur .lw')].map((w) => (w.classList.contains('now') ? 'now' : w.classList.contains('past') ? 'past' : '-')));
  check('strip: the word being sung is lit, the words before it marked sung', marks.indexOf('now') > 0 && marks.slice(0, marks.indexOf('now')).every((m) => m === 'past') && marks.slice(marks.indexOf('now') + 1).every((m) => m === '-'), marks);
  // click a word: the deck jumps to it
  L1 = await deckLyr(page, 1);
  const every = L1.flat.findIndex((w) => w[0] === 'Every');
  await seekTo(page, 1, 9.5); await page.waitForTimeout(200);
  await page.click(`#lyrLines1 .lw[data-k="${every}"]`);
  await page.waitForTimeout(150);
  check('clicking a word jumps the deck to it', near(await posOf(page, 1), L1.flat[every][1], 0.06), { pos: await posOf(page, 1), word: L1.flat[every] });
  // drag across words: a loop from the first word's start to the last word's end
  await page.waitForTimeout(200);
  const w0 = await center(page, `#lyrLines1 .ll.cur .lw[data-k="${every + 1}"]`), w1 = await center(page, `#lyrLines1 .ll.cur .lw[data-k="${every + 3}"]`);
  await page.mouse.move(w0.x, w0.y); await page.mouse.down(); await page.mouse.move((w0.x + w1.x) / 2, w0.y, { steps: 4 }); await page.mouse.move(w1.x, w1.y, { steps: 4 }); await page.mouse.up();
  await page.waitForTimeout(150);
  let loop = await page.evaluate(() => Object.assign({}, window.__app.deck1.loop));
  check('dragging across 3 words loops exactly those words', loop.on && near(loop.in, L1.flat[every + 1][1] - 0.01, 0.002) && near(loop.out, L1.flat[every + 3][2], 0.002), { loop, words: L1.flat.slice(every + 1, every + 4) });
  check('the loop buttons light up (RELOOP and OUT)', await page.evaluate(() => document.getElementById('reloop1').classList.contains('on')));
  await page.waitForTimeout(300);
  check('looped words are underlined in the strip', await page.evaluate(() => document.querySelectorAll('#lyrLines1 .lw.inloop').length === 3));
  const p1 = await posOf(page, 1);
  check('the deck sits at the loop start', near(p1, loop.in, 0.05), { p1, loop });

  // ---- 2. the big view
  await page.keyboard.press('KeyY');
  await page.waitForTimeout(250);
  check('Y opens the big view on the keyboard deck, with every line', !(await hidden(page, 'lyrPanel')) && (await page.evaluate(() => document.querySelectorAll('#lpLines .lpl').length)) === 4 && /Own File/.test(await text(page, 'lpTitle')));
  check('big view: the loop bar shows the looped words', !(await hidden(page, 'lpLoop')) && /“window catches light”/.test(await text(page, 'lpLoopText')), await text(page, 'lpLoopText'));
  const inBefore = loop.in;
  await page.click('#lpInR'); await page.click('#lpInR', { modifiers: ['Shift'] });
  await page.click('#lpOutL');
  loop = await page.evaluate(() => Object.assign({}, window.__app.deck1.loop));
  check('loop start and end nudge by 10 ms (Shift: 50 ms)', near(loop.in, inBefore + 0.06, 1e-6) && near(loop.out, L1.flat[every + 3][2] - 0.01, 1e-6), loop);
  await page.click('#lpExit');
  check('Exit loop leaves the loop', !(await page.evaluate(() => window.__app.deck1.loop.on)) && (await hidden(page, 'lpLoop')));
  await page.keyboard.press('Tab');
  await page.waitForTimeout(150);
  check('Tab switches the big view to deck 2 (no song yet)', /Deck 2: no song loaded/.test(await text(page, 'lpTitle')) && (await page.evaluate(() => document.querySelector('#lpTabs button[data-deck="2"]').classList.contains('on'))));
  await page.click('#lpTabs button[data-deck="1"]');
  check('clicking the Deck 1 tab goes back (and aims the keyboard at deck 1)', /Own File/.test(await text(page, 'lpTitle')) && (await page.evaluate(() => window.__app.kb().id)) === 1);
  // fixing a word with a double-click
  const coffee = L1.flat.findIndex((w) => w[0] === 'Coffee');
  await page.dblclick(`#lpLines .lw[data-k="${coffee}"]`);
  await page.waitForSelector('#lpLines input.lwedit');
  await page.fill('#lpLines input.lwedit', 'Tea');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /fixed by you/.test(document.getElementById('lyrMsg1').textContent), null, { timeout: 5000 });
  const ownKey = `Test Artist - Own File.wav|${SONGS['Test Artist - Own File.wav'].length}`;
  let r1 = await rec(page, ownKey);
  check('a fixed word is saved (marked as fixed by you), keeping its time', r1 && r1.edited && /Tea cups and quiet talk/.test(r1.lrc) && /fixed by you/.test(await text(page, 'lyrMsg1')), r1 && { edited: r1.edited, lrc: r1.lrc });
  check("the user's own .lrc file is never changed", (await fileText(page, 'Music/Test Artist - Own File.lrc')) === OWN_LRC);
  await page.keyboard.press('Escape');
  check('Esc closes the big view', await hidden(page, 'lyrPanel'));

  // ---- 3. LRCLIB: line times, and the right version by length
  lrclibCalls.length = 0;
  await load(page, 2, /Found Online/);
  let L2 = await deckLyr(page, 2);
  check('LRCLIB: lyrics found by title and artist, the 24 s version (not the 61 s live one)', L2.state === 'ok' && L2.source === 'lrclib' && L2.lines[0] === 'Paper boats along the river' && L2.lines.length === 4, L2);
  check('LRCLIB: asked once, with the app named in the Lrclib-Client header', lrclibCalls.length === 1 && lrclibCalls[0].path === '/api/search' && lrclibCalls[0].q.track_name === 'Found Online' && lrclibCalls[0].q.artist_name === 'Online Artist' && /^Fud Prn DJ v\d/.test(lrclibCalls[0].client || ''), lrclibCalls);
  const foundLrc = await fileText(page, 'Music/Online Artist - Found Online.lrc');
  check('LRCLIB: the lyrics are saved as an .lrc file next to the song, marked as the app\'s (line times only, as LRCLIB has them)', foundLrc && /\[re:Füd Prn DJ\]/.test(foundLrc) && /\n\[00:05\.00\]Sailing slowly out of sight\n/.test(foundLrc), foundLrc);
  check('LRCLIB: the empty line marks where the last line ends (no word runs past it)', L2.flat[L2.flat.length - 1][2] <= 17.001 && L2.flat[L2.flat.length - 1][1] > 13, L2.flat.slice(-1));
  // load it again: no second lookup (kept in the app)
  await load(page, 2, /Own File/); await load(page, 2, /Found Online/);
  check('loading the song again uses the kept lyrics (no new lookup)', lrclibCalls.length === 1, lrclibCalls.length);

  // ---- 4. LRCLIB with a time for every word (its Lyricsfile), chosen over a line-timed record of the wrong length
  await load(page, 2, /Word Synced/);
  const L3 = await deckLyr(page, 2);
  check('LRCLIB word times: every word timed from its Lyricsfile', L3.source === 'lrclib' && L3.words && L3.flat.length === 10 && near(L3.flat[2][1], 2.7, 0.01) && near(L3.flat[4][2], 4.0, 0.01) && near(L3.flat[9][1], 7.5, 0.01), L3.flat);
  check('the strip shows no "line times" note when every word is timed', /^From LRCLIB$/.test(await text(page, 'lyrMsg2')), await text(page, 'lyrMsg2'));

  // ---- 5. nothing online; songs without an artist aren't looked up
  lrclibCalls.length = 0;
  await load(page, 2, /Not Online/);
  check('not on LRCLIB: "No lyrics found", and remembered so it isn\'t asked again for two weeks', (await deckLyr(page, 2)).state === 'none' && /No lyrics found/.test(await text(page, 'lyrMsg2')) && (await rec(page, `Nobody - Not Online.wav|${SONGS['Nobody - Not Online.wav'].length}`)).notFound === true);
  await load(page, 2, /Untitled/);
  check('a song with no artist is not looked up (a title alone matches too many songs)', lrclibCalls.length === 1, lrclibCalls);
  await load(page, 2, /Not Online/);
  check('reloading a song that was not found does not ask again', lrclibCalls.length === 1, lrclibCalls.length);

  // ---- 6. split a song: the speech AI times every word of the LRCLIB lyrics
  await page.evaluate(() => { const app = window.__app; app.select(app.Lib.view.findIndex((x) => /Found Online/.test(x.path))); });
  await page.click('#btnSplit');
  await page.waitForFunction(() => !document.getElementById('splitGo').hidden, null, { timeout: 5000 });
  const seen = { words: false, badge: false, deck: false };
  const watch = setInterval(async () => {
    try {
      const v = await page.evaluate(() => ({ bar: document.getElementById('splitText').textContent, badge: [...document.querySelectorAll('.row .pbadge')].map((b) => b.textContent).join(' '), deck: document.getElementById('lyrMsg2').textContent + document.getElementById('pNote2').textContent }));
      if (/Timing the words of “Found Online”/.test(v.bar)) seen.words = true;
      if (/⏱ \d+%/.test(v.badge)) seen.badge = true;
      if (/Timing the words/.test(v.deck)) seen.deck = true;
    } catch (e) { /* busy */ }
  }, 60);
  await load(page, 2, /Found Online/);
  await page.click('#splitGo');
  await page.waitForFunction(() => window.__app.Split.have.has('Online Artist - Found Online.wav') && !window.__app.Split.running, null, { timeout: 180000 });
  clearInterval(watch);
  check('after the split, the bar, the library row and the deck show the words being timed', seen.words && seen.badge, seen);
  const foundKey = `Online Artist - Found Online.wav|${SONGS['Online Artist - Found Online.wav'].length}`;
  let r2 = await rec(page, foundKey);
  check('the speech AI listened, and its words timed the LRCLIB lyrics', r2 && r2.source === 'lrclib+ai' && r2.words && r2.ai && r2.ai.length === HEARD_FOUND.length && r2.matched > 0.9, r2 && { source: r2.source, words: r2.words, matched: r2.matched, ai: r2.ai && r2.ai.length });
  L2 = await deckLyr(page, 2);
  const sail = L2.flat.find((w) => w[0] === 'Sailing'), sight = L2.flat.find((w) => w[0] === 'sight');
  check('deck 2 now has every word timed: LRCLIB\'s words at the moments the AI heard them', L2.words && L2.lines[1] === 'Sailing slowly out of sight' && near(sail[1], 5.3, 0.01) && near(sight[1], 6.9, 0.01) && !sight[3], { sail, sight });
  check('the deck says where the words and times came from', /From LRCLIB, every word timed by the speech AI/.test(await text(page, 'lyrMsg2')), await text(page, 'lyrMsg2'));
  check('the bar says the words were timed', /1 song with every word timed/.test(await text(page, 'splitText')), await text(page, 'splitText'));
  check('the library row shows ♪ for a song with every word timed', await page.evaluate(() => [...document.querySelectorAll('.row')].some((r) => /Found Online/.test(r.textContent) && r.querySelector('.lbadge'))));
  const foundLrc2 = await fileText(page, 'Music/Online Artist - Found Online.lrc');
  check('the .lrc next to the song now has every word\'s time', /\[00:05\.30\]<00:05\.30>Sailing <00:05\.70>slowly/.test(foundLrc2 || ''), foundLrc2);
  check('the deck\'s ⏱ Time words button hides once every word is timed', await hidden(page, 'lyrWords2'));

  // ---- 7. a split song nobody has lyrics for: the AI's words become the lyrics
  await page.evaluate(() => { const app = window.__app; app.select(app.Lib.view.findIndex((x) => /Not Online/.test(x.path))); });
  await load(page, 1, /Not Online/);
  await page.click('#btnSplit');
  await page.waitForFunction(() => window.__app.Split.have.has('Nobody - Not Online.wav') && !window.__app.Split.running, null, { timeout: 120000 });
  const L4 = await deckLyr(page, 1);
  check('no lyrics anywhere: the speech AI writes them, a new line at each pause', L4.source === 'ai' && L4.words && L4.lines.length === 2 && L4.lines[0] === 'Thunder rolling over the bay.' && L4.lines[1] === 'Nobody knows my name', L4.lines);
  check('the deck says the speech AI heard them', /Heard by the speech AI/.test(await text(page, 'lyrMsg1')), await text(page, 'lyrMsg1'));

  // ---- 8. finding lyrics by hand: search LRCLIB, then paste; the AI's earlier listen times them without listening again
  await page.keyboard.press('KeyY');
  await page.click('#lpFind');
  check('Find lyrics opens with the title and artist filled in', (await page.inputValue('#lpQT')) === 'Not Online' && (await page.inputValue('#lpQA')) === 'Nobody');
  await page.fill('#lpQT', 'busy song'); await page.fill('#lpQA', '');
  await page.click('#lpSearch');
  await page.waitForFunction(() => /busy/.test(document.getElementById('lpFindMsg').textContent), null, { timeout: 5000 });
  check('LRCLIB busy (429): the search says so', /LRCLIB is busy/.test(await text(page, 'lpFindMsg')), await text(page, 'lpFindMsg'));
  await page.evaluate(() => { window.__app.Lyr.netUntil = 0; });
  await page.fill('#lpQT', 'pasted song');
  await page.click('#lpSearch');
  await page.waitForSelector('#lpResults .lpres');
  check('search results show title, artist, length and what kind of lyrics', /Pasted Song[\s\S]*Someone[\s\S]*0:12[\s\S]*no times/.test(await text(page, 'lpResults')), await text(page, 'lpResults'));
  await page.click('#lpPasteOpen');
  await page.fill('#lpPaste', 'Thunder rolling over the bay\nNobody knows my name tonight');
  await page.click('#lpPasteUse');
  await page.waitForFunction(() => /paste/.test(window.__app.deck1.lyr.source || ''), null, { timeout: 5000 });
  const L5 = await deckLyr(page, 1);
  check('pasted lyrics are timed at once from what the AI heard earlier (no new listen)', L5.source === 'paste+ai' && L5.words && L5.lines[1] === 'Nobody knows my name tonight' && near(L5.flat.find((w) => w[0] === 'knows')[1], 5.9, 0.01), L5);
  check('a word the AI didn\'t hear gets a time right after the line\'s last heard word', (() => { const t = L5.flat.find((w) => w[0] === 'tonight'); return t && t[1] >= 7.3 && t[1] < 8; })(), L5.flat.slice(-2));
  // fixing a whole line: double-click its time, type, Enter
  await page.dblclick('#lpLines .lpl[data-li="1"] .lpt');
  await page.waitForSelector('#lpLines input.lineedit');
  check('double-clicking a line\'s time opens the whole line for fixing', (await page.inputValue('#lpLines input.lineedit')) === 'Nobody knows my name tonight');
  await page.fill('#lpLines input.lineedit', 'Nobody knows my real name tonight');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__app.deck1.lyr.lines[1] && / real /.test(window.__app.deck1.lyr.lines[1].text) && /fixed by you/.test(document.getElementById('lyrMsg1').textContent), null, { timeout: 5000 });
  const L6 = await deckLyr(page, 1), w6 = (x) => L6.flat.find((w) => w[0] === x);
  check('a fixed line: kept words keep their times, the new word fits between its neighbours', near(w6('knows')[1], 5.9, 0.01) && near(w6('name')[1], 7.0, 0.01) && w6('real')[1] >= w6('my')[2] - 1e-6 && w6('real')[2] <= w6('name')[1] + 1e-6, L6.flat.slice(5));
  await page.keyboard.press('Escape');

  // ---- 9. switching online lookups off
  await page.keyboard.press('KeyY'); await page.click('#lpFind');
  await page.click('#lyrOnline');
  check('the online switch is saved', (await page.evaluate(() => window.__app.settings.lyricsOnline)) === false);
  await page.keyboard.press('Escape');
  await page.evaluate(async () => { const r = indexedDB.open('fudprn-dj'); await new Promise((ok) => { r.onsuccess = () => { const t = r.result.transaction('lyrics', 'readwrite'); t.objectStore('lyrics').clear(); t.oncomplete = ok; }; }); });
  lrclibCalls.length = 0;
  await load(page, 2, /Word Synced/);
  check('with online lookups off, nothing is sent to LRCLIB', lrclibCalls.length === 0, lrclibCalls);
  check('with the browser\'s copy gone, the lyrics come back from the .lrc file the app saved next to the song', (await deckLyr(page, 2)).source === 'app' && (await deckLyr(page, 2)).words && /an \.lrc file the app saved/.test(await text(page, 'lyrMsg2')), [await deckLyr(page, 2), await text(page, 'lyrMsg2')]);

  // ---- 10. lyrics stored inside a song file (an MP3's ID3 tag), read by the app's file reader
  const tagged = await page.evaluate(async () => {
    const enc = new TextEncoder(), body = [3, ...enc.encode('eng'), 0, ...enc.encode('Line inside the tag\nSecond tag line')];
    const frame = [...enc.encode('USLT'), 0, 0, 0, body.length, 0, 0, ...body], size = frame.length;
    const tag = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, (size >> 7) & 127, size & 127, ...frame, ...new Uint8Array(400)]);
    return window.__app.lyricsInFile(new File([tag], 'tagged.mp3'));
  });
  check('lyrics inside an MP3 tag are read', tagged && tagged.text === 'Line inside the tag\nSecond tag line', tagged);
  // ---- 11. the big view in a window of its own (to put on another screen)
  await page.keyboard.press('KeyY');
  await page.waitForFunction(() => !document.getElementById('lyrPanel').hidden, null, { timeout: 5000 });
  let [pop] = await Promise.all([page.waitForEvent('popup'), page.click('#lpPop')]);
  await pop.waitForSelector('#lpLines .lpl');
  check('⧉ Pop out moves the big view into a window of its own, named after the song', !(await page.evaluate(() => !!document.getElementById('lyrPanel'))) && (await pop.evaluate(() => document.querySelectorAll('#lpLines .lpl').length)) === 2 && /Not Online/.test(await pop.title()), await pop.title());
  check('the pop-out window has the app\'s look', await pop.evaluate(() => getComputedStyle(document.getElementById('lyrPanel')).backgroundColor === 'rgb(18, 21, 27)' && document.getElementById('lyrPanel').getBoundingClientRect().height > 300));
  await page.evaluate(() => window.__app.seek(window.__app.deck1, 6.0));
  let lit = true;
  try { await pop.waitForFunction(() => { const c = document.querySelector('#lpLines .lpl.cur'); return c && /^\S*Nobody/.test(c.textContent.replace(/^\d+:\d+/, '')); }, null, { timeout: 5000 }); } catch (e) { lit = false; }
  check('the current line lights up in the pop-out window as the deck plays', lit);
  const word = (w) => page.evaluate((x) => { const y = window.__app.deck1.lyr.flat.find((z) => z.w === x); return { k: y.k, t: y.t, end: y.end }; }, w);
  const thunder = await word('Thunder'), rolling = await word('rolling'), bay = await word('bay');
  await pop.click(`#lpLines .lw[data-k="${thunder.k}"]`);
  await page.waitForTimeout(150);
  check('clicking a word in the pop-out window jumps the deck there', near(await posOf(page, 1), thunder.t, 0.06), { pos: await posOf(page, 1), thunder });
  const ca = await center(pop, `#lpLines .lw[data-k="${rolling.k}"]`), cb = await center(pop, `#lpLines .lw[data-k="${bay.k}"]`);
  await pop.mouse.move(ca.x, ca.y); await pop.mouse.down(); await pop.mouse.move((ca.x + cb.x) / 2, ca.y, { steps: 4 }); await pop.mouse.move(cb.x, cb.y, { steps: 4 }); await pop.mouse.up();
  await page.waitForTimeout(200);
  const ploop = await page.evaluate(() => Object.assign({}, window.__app.deck1.loop));
  check('dragging across words in the pop-out window loops them', ploop.on && near(ploop.in, rolling.t - 0.01, 0.002) && near(ploop.out, bay.end, 0.002), { ploop, rolling, bay });
  check('messages show in the pop-out window too', /Looping “rolling over the bay”/.test(await pop.textContent('#lpMsg')), await pop.textContent('#lpMsg'));
  await pop.screenshot({ path: path.join(out, 'lyrics-popout.png') });
  await pop.click('#lpExit');
  await pop.keyboard.press('Space');
  check('keys pressed in the pop-out window work the decks (Space plays)', await page.evaluate(() => window.__app.deck1.playing));
  await pop.keyboard.press('Space');
  await pop.keyboard.press('Tab');
  check('Tab in the pop-out window switches it to deck 2', /Word Synced/.test(await pop.textContent('#lpTitle')) && (await page.evaluate(() => window.__app.kb().id)) === 2, await pop.textContent('#lpTitle'));
  await pop.keyboard.press('Tab');
  await page.click('#lyrBig1');
  check('the deck\'s Big view button uses the open window (no second one)', (await page.evaluate(() => !!window.__app.Lyr.popup)) && ctx.pages().length === 2);
  await pop.click('#lpPop');
  await page.waitForFunction(() => { const p = document.getElementById('lyrPanel'); return p && !p.hidden; }, null, { timeout: 5000 });
  check('⧈ Back in the app puts the view back inside the app and closes the window', pop.isClosed() && (await page.evaluate(() => !document.getElementById('lyrPanel').classList.contains('popped') && document.querySelectorAll('#lpLines .lpl').length === 2)));
  const geo = await page.evaluate(() => window.__app.settings.lyrPop);
  check('the window\'s size and place are kept for next time', geo && geo.w > 300 && geo.h > 300, geo);
  [pop] = await Promise.all([page.waitForEvent('popup'), page.click('#lpPop')]);
  await pop.waitForSelector('#lpLines .lpl');
  await pop.close({ runBeforeUnload: true }); // like closing the window with its ✕
  await page.waitForFunction(() => { const p = document.getElementById('lyrPanel'); return p && p.hidden; }, null, { timeout: 5000 });
  check('closing the pop-out window puts the view back in the app, closed', await page.evaluate(() => !window.__app.Lyr.popup));
  await page.keyboard.press('KeyY');
  check('Y then opens it inside the app again', await page.evaluate(() => !document.getElementById('lyrPanel').hidden && document.querySelectorAll('#lpLines .lpl').length === 2));
  await page.keyboard.press('Escape');
  check('no errors in the Chrome run (besides the busy answer the test asked for)', errs.filter((e) => !/status of 429/.test(e)).length === 0, errs);
  await page.screenshot({ path: path.join(out, 'lyrics-chrome.png') });
  await page.keyboard.press('KeyY'); await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, 'lyrics-big-view.png') });
  await ctx.close();

  // ======================================================================================= asking before the download
  console.log('-- asking before the speech AI download');
  ({ ctx, page, errs } = await open({ mock: { ask: true } }));
  await openFolder(page);
  await page.waitForFunction(() => window.__app.Lib.items.length === 5, null, { timeout: 15000 });
  await page.mouse.click(700, 140);
  await page.evaluate(() => { const app = window.__app; app.Split.okDownload = true; app.select(app.Lib.view.findIndex((x) => /Not Online/.test(x.path))); });
  await page.click('#btnSplit');
  await page.waitForFunction(() => window.__app.Split.have.has('Nobody - Not Online.wav') && !window.__app.Split.running, null, { timeout: 120000 });
  check('the first time, the app asks before the speech AI download (with the size), after saying the split is done', /Done: 1 song split/.test(await text(page, 'splitText')) && /speech AI \(Whisper .* by OpenAI\).*one-time \d+ MB download/.test(await text(page, 'splitText')) && !(await hidden(page, 'lyrGo')), await text(page, 'splitText'));
  check('nothing was timed before saying yes', !((await rec(page, `Nobody - Not Online.wav|${SONGS['Nobody - Not Online.wav'].length}`)) || {}).heard);
  await page.click('#lyrGo');
  await page.waitForFunction(() => !window.__app.Split.running && (window.__app.Lyr.info.get('Nobody - Not Online.wav') || {}).heard, null, { timeout: 60000 });
  check('after Download, the waiting song gets its words timed', /1 song with every word timed/.test(await text(page, 'splitText')), await text(page, 'splitText'));
  // a song split before, without word times: the deck's ⏱ Time words button
  await page.evaluate(() => { const app = window.__app; app.settings.timeWords = false; app.select(app.Lib.view.findIndex((x) => /Found Online/.test(x.path))); });
  await page.click('#btnSplit');
  await page.waitForFunction(() => window.__app.Split.have.has('Online Artist - Found Online.wav') && !window.__app.Split.running, null, { timeout: 120000 });
  await load(page, 2, /Found Online/);
  check('with Time words off, a split song keeps its LRCLIB lyrics, and ⏱ Time words shows on the deck', (await deckLyr(page, 2)).source === 'lrclib' && !(await hidden(page, 'lyrWords2')));
  await page.click('#lyrWords2');
  await page.waitForFunction(() => /lrclib\+ai/.test(window.__app.deck2.lyr.source || ''), null, { timeout: 60000 });
  check('⏱ Time words on the deck times every word', (await deckLyr(page, 2)).words);
  check('no errors', errs.length === 0, errs);
  await ctx.close();

  // ======================================================================================= Brave
  console.log('-- Brave: the basic folder picker');
  ({ ctx, page, errs } = await open({ brave: true }));
  await page.setInputFiles('#dirInput', songsDir);
  await page.waitForFunction(() => window.__app.Lib.items.length === 5, null, { timeout: 15000 });
  await page.mouse.click(700, 140);
  await load(page, 1, /Own File/);
  const B1 = await deckLyr(page, 1);
  check('Brave: the .lrc file next to the song is read from the picked folder', B1.state === 'ok' && B1.source === 'file' && B1.lines[3] === 'Here we go again tonight', B1);
  await load(page, 2, /Found Online/);
  check('Brave: LRCLIB lyrics show (kept inside the app: it can\'t save files)', (await deckLyr(page, 2)).source === 'lrclib' && !(await page.evaluate(() => Object.keys(window.__files).some((k) => /\.lrc$/.test(k)))));
  // a line too long for the strip slides along to keep the word being sung in view
  const longLine = '[00:01.00]' + Array.from({ length: 22 }, (_, k) => `<00:${String(1 + Math.floor(k * 0.3)).padStart(2, '0')}.${String(Math.round(((k * 0.3) % 1) * 100)).padStart(2, '0')}>word${k + 1}`).join(' ') + ' <00:08.00>';
  await page.keyboard.press('KeyY');
  await page.click('#lpFind'); await page.click('#lpPasteOpen');
  await page.fill('#lpPaste', longLine);
  await page.click('#lpPasteUse');
  await page.waitForFunction(() => window.__app.deck1.lyr.source === 'paste', null, { timeout: 5000 });
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__app.seek(window.__app.deck1, 7.35));
  await page.waitForTimeout(300);
  const slide = await page.evaluate(() => { const cur = document.querySelector('#lyrLines1 .ll.cur'), now = cur && cur.querySelector('.lw.now'); if (!now) return null; const a = cur.getBoundingClientRect(), b = now.getBoundingClientRect(); return { scroll: cur.scrollLeft, word: now.textContent, inView: b.left >= a.left - 1 && b.right <= a.right + 1, word_right: b.right, line_right: a.right }; });
  check('pasted LRC keeps its word times; a long line slides to keep the sung word in view', slide && slide.word === 'word22' && slide.scroll > 0 && slide.inView, slide);
  check('Brave: no errors', errs.length === 0, errs);
  await ctx.close();

  await browser.close();
  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
