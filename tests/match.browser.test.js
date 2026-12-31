// End-to-end test of the match score (step 7) in real headless Chrome: measuring songs as they load and with Analyze
// all (with Stop), the Key, Energy and Match columns, key tags, the Next song list, the pair card and Cue it, the blend
// on the waveforms, the countdown while mixing, and the mashup finder with Load both. The songs are made up for the
// test, with known tempos, keys, sections and vocals; two of them come with split parts in the Stems folder.
// Usage: node tests/match.browser.test.js index.html [output folder]
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');
const { FAKES, BRAVE } = require('./fakes');
const { synth, wav, aiff } = require('./synth');

const file = process.argv[2], out = path.resolve(process.argv[3] || 'test-output');
const url = 'file://' + path.resolve(file);
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};
const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;

// ---------- the test songs: 48 bars each (intro 8, main 16, break 8, peak 8, outro 8), 22.05 kHz mono
const SR = 22050, S = synth(SR), { MAJ, MIN } = S;
const root = path.join(out, 'match'), songsDir = path.join(root, 'Music');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(path.join(songsDir, 'Mixes'), { recursive: true });
const C = [[60, MAJ], [65, MAJ], [69, MIN], [67, MAJ]];
const SONGS = [
  { name: 'Alpha - Opener.wav', bpm: 128, prog: C, key: '8B' },
  { name: 'Bravo - Tagged.aiff', bpm: 128, prog: [[67, MAJ], [60, MAJ], [64, MIN], [62, MAJ]], key: '9B', tags: { TIT2: 'Tagged', TPE1: 'Bravo', TKEY: 'Em' } },
  { name: 'Charlie - Relative.wav', bpm: 126, prog: [[57, MIN], [62, MIN], [64, MAJ], [57, MIN]], key: '8A' },
  { name: 'Delta - Clash.wav', bpm: 128, prog: [[66, MAJ], [71, MAJ], [63, MIN], [61, MAJ]], key: '2B' },
  { name: 'Echo - Faster.wav', bpm: 112, prog: C, key: '8B' },
  { name: 'Foxtrot - Vocals.wav', bpm: 127, prog: C, key: '8B', vocal: [[8, 40]], split: true },
  { name: 'Golf - Beat.wav', bpm: 128, prog: [[60, MAJ], [67, MAJ], [69, MIN], [65, MAJ]], key: '8B', split: true },
  { name: 'Mixes/Mix 2026-12-30 1200.wav', bpm: 128, prog: C, key: '8B' }, // your own recording: left out
  { name: 'Hotel - Broken.mp3', broken: true } // not a real MP3
];
const SHAPE = {};
for (const s of SONGS) {
  if (s.broken) { const junk = Buffer.alloc(40000); for (let i = 0; i < junk.length; i++) junk[i] = (i * 7919) & 255; fs.writeFileSync(path.join(songsDir, s.name), junk); s.size = junk.length; continue; }
  const g = S.song(s);
  SHAPE[s.name] = { bar0: g.bar0, bars: g.bars };
  const bytes = s.tags ? aiff(g.mix, SR, s.tags) : wav(g.mix, SR);
  fs.writeFileSync(path.join(songsDir, s.name), bytes);
  s.size = bytes.length;
  if (s.split) { // parts as a split would leave them (WAV inside, which Chrome decodes all the same)
    const dir = path.join(songsDir, 'Stems', s.name.replace(/\.[^.]+$/, ''));
    fs.mkdirSync(dir, { recursive: true });
    for (const p of ['vocals', 'drums', 'bass', 'melody']) fs.writeFileSync(path.join(dir, p + '.flac'), wav(g.parts[p], SR));
    fs.writeFileSync(path.join(dir, 'parts.json'), JSON.stringify({ app: 'Füd Prn DJ', song: s.name, size: bytes.length, parts: ['vocals.flac', 'drums.flac', 'bass.flac', 'melody.flac'], vocalCleanup: 0 }));
  }
}
const allFiles = [];
(function list(d, pre) { for (const n of fs.readdirSync(d)) { const f = path.join(d, n); if (fs.statSync(f).isDirectory()) list(f, pre + n + '/'); else allFiles.push(pre + n); } })(songsDir, '');

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const f = p.startsWith('/songs/') ? path.join(songsDir, p.slice(7)) : null;
  if (!f || !f.startsWith(songsDir) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  const body = fs.readFileSync(f);
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length, 'Access-Control-Allow-Origin': '*' });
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
    const ctx = opts.ctx || await browser.newContext({ viewport: { width: 1500, height: 1000 } });
    if (!opts.ctx) { await ctx.addInitScript(FAKES); await ctx.addInitScript('window.__mtime = 1767100000000;'); if (opts.brave) await ctx.addInitScript(BRAVE); }
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await page.goto(url);
    await page.waitForTimeout(300);
    return { ctx, page, errs };
  }
  // A pretend music folder with the test songs, the split parts and a recording, opened the way Chrome would.
  const openFolder = (page) => page.evaluate(async ([b, names]) => {
    const dir = window.__fakeDir('Music');
    for (const n of names) {
      const bytes = new Uint8Array(await (await fetch(`${b}/songs/${n.split('/').map(encodeURIComponent).join('/')}`)).arrayBuffer());
      let d = dir;
      const segs = n.split('/');
      for (const s of segs.slice(0, -1)) d = await d.getDirectoryHandle(s, { create: true });
      const w = await (await d.getFileHandle(segs[segs.length - 1], { create: true })).createWritable(); await w.write(bytes); await w.close();
    }
    window.showDirectoryPicker = async () => dir;
    document.getElementById('btnFolder').click();
  }, [base, allFiles]);
  const ready = (page, n) => page.waitForFunction((k) => window.__app.Lib.items.length === k && /ready/.test(document.getElementById('libStatus').textContent), n, { timeout: 20000 });
  const start = async (page) => { await page.mouse.click(700, 120); await page.waitForFunction(() => window.__app.A.ctx && window.__app.A.ctx.state === 'running', null, { timeout: 5000 }); };
  const load = (page, n, re) => page.evaluate(([k, src]) => { const app = window.__app, it = app.Lib.items.find((x) => new RegExp(src).test(x.path)); return app.loadTrack(app['deck' + k], it, true).then(() => true); }, [n, re.source]);
  const item = (page, re) => page.evaluate((src) => { const it = window.__app.Lib.items.find((x) => new RegExp(src).test(x.path)); return it && { path: it.path, title: it.title, bpm: it.bpm, tagKey: it.tagKey, match: it.match }; }, re.source);
  const rows = (page) => page.evaluate(() => [...document.querySelectorAll('#list .row')].sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top)).map((r) => {
    const c = r.children;
    return { path: r.title, key: c[3].textContent, keyTip: c[3].title, unsure: c[3].classList.contains('unsure'), energy: c[4].textContent, match: c[6].textContent, matchTip: c[6].title };
  }));
  const text = (page, id) => page.evaluate((x) => document.getElementById(x).textContent.replace(/\s+/g, ' ').trim(), id);
  const hidden = (page, id) => page.evaluate((x) => document.getElementById(x).hidden, id);
  const toastText = (page) => text(page, 'toast');
  const dbTrack = (page, k) => page.evaluate((key) => new Promise((r) => { const q = indexedDB.open('fudprn-dj'); q.onsuccess = () => { const g = q.result.transaction('tracks').objectStore('tracks').get(key); g.onsuccess = () => r(g.result || null); }; }), k);
  const songKey = (name) => { const s = SONGS.find((x) => x.name === name); return `${s.name}|${s.size}|`; };
  const pairInfo = (page) => page.evaluate(() => { const app = window.__app; app.refreshScores(); const P = app.Mx.pair; return P && { A: P.A.id, B: P.B.id, score: P.m && P.m.score, plan: P.m && P.m.plan, tempo: P.m && P.m.tempo.text, key: P.m && P.m.key.text, vocals: P.m && P.m.vocals.text }; });
  const cue = (page) => page.evaluate(() => { const el = document.getElementById('mixCue'); return { hidden: el.hidden, text: el.textContent.replace(/\s+/g, ' ').trim(), cnt: !!el.querySelector('.cnt'), now: el.classList.contains('now') }; });

  // ======================================================================================= Chrome
  console.log('-- measuring songs: on the decks and with Analyze all');
  let { ctx, page, errs } = await open();
  check('page loaded without errors, header says step 7', errs.length === 0 && /step 7/.test(await page.textContent('h1')), errs);
  check('the library has Key, Energy and Match columns and an Analyze all button',
    (await page.evaluate(() => [...document.querySelectorAll('.thead span')].map((s) => s.textContent).join(','))) === 'Title,Artist,BPM,Key,Energy,Time,Match' && !(await hidden(page, 'btnAnaAll')));
  check('the Match panel: a pair card, and Next song and Mashups tabs', await page.evaluate(() => !!document.getElementById('pairCard') && [...document.querySelectorAll('#mxTabs button')].map((b) => b.textContent).join(',') === 'Next song,Mashups'));
  await openFolder(page);
  await ready(page, 9);
  let R = await rows(page);
  const bravoRow = R.find((r) => /Bravo/.test(r.path));
  check("a key in the song's tags shows before any analysis (Em = 9A)", bravoRow && bravoRow.key === '9A' && /E minor \(from the song's tags\)/.test(bravoRow.keyTip), bravoRow);
  check('nothing is measured yet: no keys (but tags), energies or scores', R.filter((r) => !/Bravo/.test(r.path)).every((r) => !r.key && !r.energy && !r.match), R);
  check('the song that isn\'t a real MP3 is listed', R.some((r) => /Broken/.test(r.path)));
  check('the panel says to load a song', /Load a song on a deck/.test(await text(page, 'mxNext')) && /Load songs on both decks/.test(await text(page, 'pairCard')));
  await start(page);
  await load(page, 1, /Alpha/);
  await page.waitForFunction(() => window.__app.deck1.track.match, null, { timeout: 20000 });
  let A1 = await item(page, /Alpha/);
  const sh = A1.match.shape;
  check('a song loaded on a deck is measured as it loads: 128 BPM, C major (8B), sure', near(A1.match.bpm, 128, 0.1) && A1.match.camelot === '8B' && A1.match.keyConf >= 0.15, { bpm: A1.match.bpm, key: A1.match.camelot, conf: A1.match.keyConf });
  check('its bars and sections: 48 bars from the first downbeat, an 8-bar intro, mixed out at bar 40 (the outro)', sh && sh.bars === 48 && near(sh.bar0, SHAPE['Alpha - Opener.wav'].bar0, 0.03) && sh.introBars === 8 && sh.outBar === 40, sh && { bars: sh.bars, bar0: sh.bar0, intro: sh.introBars, out: sh.outBar, sections: sh.sections.map((x) => x.kind + ' ' + x.a + '-' + x.b) });
  const recA = await page.evaluate((p) => window.__app.Lib.items.find((x) => x.path === p).handle.getFile().then((f) => `${p}|${f.size}|${f.lastModified}`), A1.path);
  const dbA = await dbTrack(page, recA);
  check('…and kept with the song in the app (with its BPM)', dbA && dbA.match && dbA.match.v === 2 && near(dbA.bpm, 128, 0.1), dbA && { bpm: dbA.bpm, v: dbA.match && dbA.match.v });
  await page.waitForFunction(() => { const r = [...document.querySelectorAll('#list .row')].find((x) => /Alpha/.test(x.title)); return r && r.children[3].textContent && /After deck 1/.test(document.getElementById('mxNext').textContent); }, null, { timeout: 5000 }).catch(() => {});
  R = await rows(page);
  check('the library shows its key and energy', R.find((r) => /Alpha/.test(r.path)).key === '8B' && /^\d+$/.test(R.find((r) => /Alpha/.test(r.path)).energy), R.find((r) => /Alpha/.test(r.path)));
  check('Next song: after deck 1, nothing else measured yet, so it says to press Analyze all', /After deck 1: Opener/.test(await text(page, 'mxNext')) && /Analyze all/.test(await text(page, 'mxNext')), await text(page, 'mxNext'));
  check('the pair card waits for a song on deck 2', /Load a song on deck 2 too/.test(await text(page, 'pairCard')), await text(page, 'pairCard'));

  // ---- Analyze all
  await page.click('#btnAnaAll');
  await page.waitForTimeout(60);
  check('Analyze all shows its progress, with Stop', !(await hidden(page, 'anaBar')) && /Analyzing \d of 7/.test(await text(page, 'anaText')) && (await text(page, 'btnAnaAll')) === 'Stop analyzing', await text(page, 'anaText'));
  await page.waitForFunction(() => !window.__app.Mx.ana, null, { timeout: 60000 });
  check('done: it says how many songs it measured (6: the deck had measured one already) and that one couldn\'t be read', /Analyzed 6 songs \(1 couldn't be read\)/.test(await toastText(page)) && (await hidden(page, 'anaBar')), await toastText(page));
  const M = {};
  for (const s of SONGS) M[s.name] = await item(page, new RegExp(s.name.replace(/[.()]/g, '\\$&')));
  check('every song is measured except the recording in Mixes (and the broken file)', SONGS.every((s) => (/^Mixes\//.test(s.name) || s.broken ? !M[s.name].match : M[s.name].match && M[s.name].match.v === 2)), SONGS.map((s) => [s.name, !!M[s.name].match]));
  check('the measured keys: Am = 8A, F♯ = 2B, G = 9B (Bravo\'s tag still says 9A), C = 8B', SONGS.filter((s) => !/^Mixes/.test(s.name) && !s.broken).every((s) => M[s.name].match.camelot === s.key), SONGS.map((s) => [s.name, M[s.name].match && M[s.name].match.camelot]));
  check('the measured tempos: 126, 112 and 127 BPM', near(M['Charlie - Relative.wav'].bpm, 126, 0.15) && near(M['Echo - Faster.wav'].bpm, 112, 0.15) && near(M['Foxtrot - Vocals.wav'].bpm, 127, 0.15), [M['Charlie - Relative.wav'].bpm, M['Echo - Faster.wav'].bpm, M['Foxtrot - Vocals.wav'].bpm]);
  check('split songs: where the vocals are, from the vocals part (Foxtrot sings in bars 9-40)', M['Foxtrot - Vocals.wav'].match.vocals === '0'.repeat(8) + '1'.repeat(32) + '0'.repeat(8), M['Foxtrot - Vocals.wav'].match.vocals);
  check('…and a split song with no vocals has none', M['Golf - Beat.wav'].match.vocals === '0'.repeat(48), M['Golf - Beat.wav'].match.vocals);
  check('songs that aren\'t split have no vocals map', !M['Charlie - Relative.wav'].match.vocals);
  const dbF = await page.evaluate((p) => window.__app.Lib.items.find((x) => x.path === p).handle.getFile().then((f) => `${p}|${f.size}|${f.lastModified}`), 'Foxtrot - Vocals.wav');
  check('the measurements are kept in the app', ((await dbTrack(page, dbF)) || {}).match && (await dbTrack(page, dbF)).match.vocals === M['Foxtrot - Vocals.wav'].match.vocals);

  // ---- the Match column and the Next song list, against deck 1's song
  await page.waitForTimeout(500);
  R = await rows(page);
  const score = (re) => +(R.find((r) => re.test(r.path)) || {}).match || null;
  const sc = { golf: score(/Golf/), fox: score(/Foxtrot/), charlie: score(/Charlie/), bravo: score(/Bravo/), delta: score(/Delta/), echo: score(/Echo/) };
  check('Match scores against deck 1\'s song: same key and tempo (Golf) best, then Foxtrot (1 BPM off), Charlie (relative key)', sc.golf >= 88 && sc.golf > sc.fox && sc.fox > sc.charlie && sc.charlie > sc.bravo, sc);
  check('…a clashing key (Delta) at 55 or under, a tempo out of reach (Echo, 112 vs 128 at ±10%) at 30 or under', sc.delta <= 55 && sc.echo <= 30, sc);
  check('…no score for the song on the deck, or for the recording', !R.find((r) => /Alpha/.test(r.path)).match && !R.find((r) => /Mixes/.test(r.path)).match);
  check('a score\'s tooltip says why', /after deck 1's song: .*same tempo.*same key \(8B\)/.test(R.find((r) => /Golf/.test(r.path)).matchTip), R.find((r) => /Golf/.test(r.path)).matchTip);
  check("Bravo is scored with its tag key (9A: close keys, 8B → 9A)", await page.evaluate(() => { const app = window.__app, m = [...app.Mx.scores].find(([it]) => /Bravo/.test(it.path)); return m && /close keys \(8B → 9A\)/.test(m[1].key.text); }));
  await page.click('.thead span[data-sort="match"]');
  R = await rows(page);
  check('sorting by Match puts the best first, unscored songs last', /Golf/.test(R[0].path) && /Foxtrot/.test(R[1].path) && !R[R.length - 1].match && !R[R.length - 2].match, R.map((r) => r.path + ' ' + r.match));
  await page.click('.thead span[data-sort="key"]');
  R = await rows(page);
  check('sorting by Key goes round the Camelot wheel: 2B first, 9A (Bravo) last', /Delta/.test(R[0].path) && /Bravo/.test(R.filter((r) => r.key).pop().path), R.map((r) => r.key));
  await page.click('.thead span[data-sort="title"]');
  const next = await page.evaluate(() => [...document.querySelectorAll('#mxNext .mxrow')].map((r) => ({ title: r.querySelector('b').textContent, score: +r.querySelector('.mscore').textContent, btn: r.querySelector('button').textContent })));
  check('Next song: the songs that fit best after deck 1\'s, best first, to load on deck 2', next.length === 6 && next[0].title === 'Beat' && next[1].title === 'Vocals' && next.every((x, i) => i === 0 || x.score <= next[i - 1].score) && next[0].btn === 'Load ▸ 2', next);
  await page.click('#mxNext .mxrow button');
  await page.waitForFunction(() => window.__app.deck2.track && /Golf/.test(window.__app.deck2.track.path) && window.__app.deck2.bpm, null, { timeout: 20000 });
  check('Load ▸ 2 loads it on deck 2', true);
  await page.waitForTimeout(500);

  // ---- the pair card
  let P = await pairInfo(page);
  const gsh = M['Golf - Beat.wav'].match.shape, barLen = sh.barLen;
  check('pair card: deck 1 → deck 2 with its score, same tempo, same key', P && P.A === 1 && P.B === 2 && P.score === sc.golf && /same tempo/.test(P.tempo) && /same key/.test(P.key), P);
  check('blend plan: 16 bars to start with; deck 1\'s outro is only 8, so deck 2 comes in 16 bars before the end (bar 33), the bass swapped after 8', P.plan && P.plan.aBar === 32 && P.plan.bars === 16 && near(P.plan.startA, sh.bar0 + 32 * barLen, 0.01) && near(P.plan.bassA - P.plan.startA, 8 * barLen, 0.01) && near(P.plan.startB, gsh.bar0, 0.01), P.plan);
  const card = await text(page, 'pairCard');
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  check('the card says it in words: when to start deck 2, when to swap the bass, how long', new RegExp(`start deck 2 from its first bar when deck 1 reaches ${mmss(P.plan.startA)} \\(bar 33 of 48\\)`).test(card) && /Swap the bass 8 bars in/.test(card) && /16 bars, about 30 seconds/.test(card), card);
  const lens = await page.evaluate(() => [...document.querySelectorAll('#pairCard .pclen button')].map((b) => b.textContent + (b.classList.contains('on') ? '*' : '')).join(' '));
  check('the blend length can be picked: 8, 16 (on to start with) or 32 bars', lens === '8 16* 32', lens);
  await page.click('#pairCard .pclen button[data-bars="8"]');
  const P8 = await pairInfo(page);
  await page.click('#pairCard .pclen button[data-bars="32"]');
  const P32 = await pairInfo(page);
  check('8 bars: deck 2 comes in at the outro (bar 41); 32 bars: 32 bars before the end (bar 17)', P8.plan.aBar === 40 && P8.plan.bars === 8 && P32.plan.aBar === 16 && P32.plan.bars === 32 && (await page.evaluate(() => window.__app.settings.blendBars)) === 32, [P8.plan.aBar, P8.plan.bars, P32.plan.aBar, P32.plan.bars]);
  await page.click('#pairCard .pclen button[data-bars="16"]');
  P = await pairInfo(page);
  check('…and back to 16', P.plan.aBar === 32 && P.plan.bars === 16 && JSON.parse(await page.evaluate(() => localStorage.getItem('fudprn.settings'))).blendBars === 16);
  check('vocals: "split both songs" (deck 1\'s isn\'t split)', /split both songs to check their vocals/.test(P.vocals), P.vocals);
  await page.click('#pcCue');
  const d2 = await page.evaluate(() => ({ cue: window.__app.deck2.cue, pos: window.__app.posNow(window.__app.deck2), sync: window.__app.deck2.sync }));
  check('Cue it: deck 2 waits on its first bar, synced to deck 1', near(d2.cue, P.plan.startB, 0.001) && near(d2.pos, P.plan.startB, 0.02) && d2.sync, d2);
  check('…and says when to start it', new RegExp(`Start it when deck 1 reaches ${mmss(P.plan.startA)}`).test(await toastText(page)), await toastText(page));

  // ---- the blend on the waveforms
  const marks = await page.evaluate(() => [window.__app.blendMarks(window.__app.deck1), window.__app.blendMarks(window.__app.deck2)].map((b) => b && b.marks.map((m) => [Math.round(m[0] * 100) / 100, m[1]])));
  check('waveform marks on deck 1: deck 2 in, bass swap, deck 1 out; on deck 2: start, bass swap, full', marks[0] && marks[0].map((m) => m[1]).join('|') === '▶ 2 IN|BASS ⇄|1 OUT' && marks[1] && marks[1].map((m) => m[1]).join('|') === '▶ START|BASS ⇄|FULL' && near(marks[0][0][0], P.plan.startA, 0.01), marks);
  await page.evaluate((t) => window.__app.seek(window.__app.deck1, t - 1), P.plan.startA);
  await page.waitForTimeout(250);
  const px = await page.evaluate(() => { // the "deck 2 in" line drawn 1 second right of the playhead: an eighth of the width
    const cv = document.getElementById('zoom1'), g = cv.getContext('2d'), x = Math.round(cv.width / 2 + cv.width / 8);
    let best = null;
    for (let dx = -4; dx <= 4; dx++) { const d = g.getImageData(x + dx, Math.round(cv.height * 0.3), 1, 1).data; if (d[2] > 200 && d[1] > 170 && d[0] < 140) best = Array.from(d); }
    return best;
  });
  check('the marks are drawn on the zoomed waveform', !!px, px);
  const ov = await page.evaluate((t) => { const cv = document.getElementById('over1'), g = cv.getContext('2d'), x = Math.round(t / window.__app.deck1.duration * cv.width); for (let dx = -2; dx <= 2; dx++) { const d = g.getImageData(x + dx, cv.height - 3, 1, 1).data; if (d[2] > 200 && d[1] > 170 && d[0] < 140) return true; } return false; }, P.plan.startA);
  check('…and on the overview', ov);

  // ---- the countdown while mixing
  check('no countdown while deck 1 is stopped', (await cue(page)).hidden);
  await page.evaluate((t) => { const app = window.__app; app.seek(app.deck1, t); }, P.plan.startA - 3 * barLen + 0.2);
  await page.evaluate(() => { const app = window.__app; app.deck2.mix.low = 0.5; document.getElementById('play1').click(); });
  await page.waitForTimeout(350);
  let c = await cue(page);
  check('playing deck 1: "Start deck 2 in 3 bars", and a list to get deck 2 ready that ticks off what\'s done', !c.hidden && /Start deck 2 in 3 bars/.test(c.text) && /get deck 2 ready: ✓ cued on its first bar ✓ SYNC ✗ LOW all the way down ○ listen in your headphones \(CUE\)/.test(c.text), c);
  const fill = await page.evaluate(() => parseFloat(document.getElementById('mixCue').style.getPropertyValue('--fill')));
  check('…and the bar fills up over the last 8 bars', fill > 50 && fill < 75, fill);
  await page.evaluate(() => { window.__app.deck2.mix.low = 0; window.__app.deck2.mix.pfl = true; });
  await page.waitForTimeout(150);
  check('LOW down and headphones on: "deck 2 is ready"', /deck 2 is ready: ✓ cued on its first bar ✓ SYNC ✓ LOW all the way down ✓ listen in your headphones/.test((await cue(page)).text), await cue(page));
  await page.evaluate(() => { window.__app.deck2.mix.pfl = false; });
  await page.waitForFunction(() => document.querySelector('#mixCue .cnt'), null, { timeout: 8000 });
  c = await cue(page);
  check('in the last bar it counts the beats: 4, 3, 2, 1', c.cnt && c.now && /^Start deck 2 [1-4]$/.test(c.text), c);
  await page.waitForFunction(() => /GO/.test(document.getElementById('mixCue').textContent), null, { timeout: 4000 });
  check('…then GO', /Start deck 2 GO/.test((await cue(page)).text), await cue(page));
  await page.evaluate(() => document.getElementById('play2').click());
  await page.waitForTimeout(300);
  c = await cue(page);
  check('deck 2 started: "Swap the bass in 8 bars", following deck 2\'s bars', /Swap the bass in [89] bars/.test(c.text) && /deck 1 LOW down, deck 2 LOW up/.test(c.text), c);
  await page.evaluate(() => window.__app.toggleSync(window.__app.deck2)); // (so the seeks below aren't lined up again)
  await page.evaluate((t) => window.__app.seek(window.__app.deck2, t + 0.5), P.plan.bassB);
  await page.waitForTimeout(250);
  check('at the bass swap: "Swap the bass now"', /Swap the bass now: deck 1 LOW down, deck 2 LOW up/.test((await cue(page)).text), await cue(page));
  await page.evaluate((t) => window.__app.seek(window.__app.deck2, t - 3 * 1.875 - 0.2), P.plan.endB);
  await page.waitForTimeout(250);
  check('after it: "Fade out deck 1 in 3 bars"', /Fade out deck 1 in [34] bars/.test((await cue(page)).text), await cue(page));
  await page.evaluate((t) => window.__app.seek(window.__app.deck2, t + 0.5), P.plan.endB);
  await page.waitForTimeout(250);
  check('at the end, with deck 1 still up: "Fade deck 1 out now"', /Fade deck 1 out now/.test((await cue(page)).text), await cue(page));
  await page.evaluate(() => { const d = window.__app.deck1; d.mix.fader = 0; });
  await page.waitForTimeout(250);
  check('deck 1 faded out: "Done. Deck 2 is your main song."', /Done\. Deck 2 is your main song\./.test((await cue(page)).text), await cue(page));
  // a part of the screen update that runs into a problem doesn't stop the rest, or REC
  await page.evaluate(() => { window.FUD_FRAME_FAIL = 'waveforms'; });
  const t0 = await page.evaluate(() => document.getElementById('elapsed2').textContent);
  await page.click('#btnRec');
  await page.waitForTimeout(1400);
  const st = await page.evaluate(() => ({ t: document.getElementById('elapsed2').textContent, rec: document.getElementById('recStatus').textContent, chip: document.getElementById('recChip').textContent, toast: document.getElementById('toast').textContent, cue: document.getElementById('mixCue').textContent }));
  check('a problem in one part of the screen is reported once, and the rest keeps going (times, countdown, REC)', /Part of the screen \(waveforms\) ran into a problem: a test problem/.test(st.toast) && st.t !== t0 && /Recording 0:01/.test(st.rec) && /REC 0:01/.test(st.chip) && /Done\./.test(st.cue), st);
  await page.click('#btnRec');
  await page.waitForFunction(() => /Saved/.test(document.getElementById('recStatus').textContent), null, { timeout: 8000 });
  check('…and the mix saves', /Saved 0:0[12] → Music\/Mixes\/Mix /.test(await text(page, 'recStatus')), await text(page, 'recStatus'));
  await page.evaluate(() => { window.FUD_FRAME_FAIL = null; });
  errs.splice(0, errs.length, ...errs.filter((e) => !/a test problem/.test(e))); // (the problem the test made)
  await page.evaluate(() => { const app = window.__app; document.getElementById('play1').click(); document.getElementById('play2').click(); app.deck1.mix.fader = 1; });
  await page.waitForTimeout(250);
  check('the countdown goes away when deck 1 stops', (await cue(page)).hidden);
  check('deck 2 is "now" while it plays alone: Next song follows it', await page.evaluate(async () => { const app = window.__app; document.getElementById('play2').click(); await new Promise((r) => setTimeout(r, 400)); const ok = app.Mx.ref === app.deck2 && /After deck 2: Beat/.test(document.getElementById('mxNext').textContent); document.getElementById('play2').click(); await new Promise((r) => setTimeout(r, 300)); return ok; }));

  // ---- the other way round, and the tempo range
  await page.evaluate(() => window.__app.setKbDeck(window.__app.deck1));
  await page.waitForTimeout(300);
  await page.click('#pcSwap');
  P = await pairInfo(page);
  check('⇄ turns the pair around: deck 2 → deck 1', P.A === 2 && P.B === 1 && /Deck 2 → Deck 1/.test(await text(page, 'pairCard')), P);
  await page.evaluate(() => window.__app.setKbDeck(window.__app.deck2));
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__app.setKbDeck(window.__app.deck1));
  await page.waitForTimeout(300);
  check('…until the deck that\'s "now" changes', (await pairInfo(page)).A === 1);
  const echoAt = (r) => page.evaluate(async (range) => { const app = window.__app; app.settings.tempoRange = range; await new Promise((x) => setTimeout(x, 450)); const m = [...app.Mx.scores].find(([it]) => /Echo/.test(it.path)); return m && m[1].score; }, r);
  const e10 = await echoAt(0.1), e16 = await echoAt(0.16);
  await echoAt(0.1);
  check('a wider tempo range brings a faster song in reach (Echo: ±10% → ±16%)', e10 <= 30 && e16 > 45, [e10, e16]);

  // ---- mashups
  await page.click('#mxTabs button[data-tab="mash"]');
  await page.waitForTimeout(150);
  const mash = await page.evaluate(() => [...document.querySelectorAll('#mxMashList .mxrow')].map((r) => ({ text: r.querySelector('.mxwho').textContent.replace(/\s+/g, ' ').trim(), score: +r.querySelector('.mscore').textContent, btn: r.querySelector('button').textContent })));
  check('Mashups: the best pairs are the vocals of Foxtrot (split, with vocals) over a beat in its key', mash.length >= 3 && /^Vocals of Vocals over the beat of (Beat|Opener)/.test(mash[0].text) && mash[0].score >= 90, mash.slice(0, 4));
  check('pairs of songs that aren\'t split say to split them first; split pairs can load', mash.some((m) => /Split (first|both)/.test(m.btn)) && mash.some((m) => m.btn === 'Load both' && /^Vocals of Vocals over the beat of Beat/.test(m.text)), mash.map((m) => m.btn + ': ' + m.text));
  check('no pair with a clashing key, or a tempo out of reach', !mash.some((m) => /Clash/.test(m.text) || /Faster/.test(m.text)), mash.map((m) => m.text));
  const i = mash.findIndex((m) => m.btn === 'Load both' && /^Vocals of Vocals over the beat of Beat/.test(m.text));
  await page.evaluate((k) => document.querySelectorAll('#mxMashList .mxrow button')[k].click(), i);
  await page.waitForFunction(() => { const app = window.__app; return /Foxtrot/.test((app.deck1.track || {}).path) && /Golf/.test((app.deck2.track || {}).path) && app.deck1.parts.ready && app.deck2.parts.ready; }, null, { timeout: 30000 });
  const mx = await page.evaluate(() => { const app = window.__app; return { on1: app.deck1.parts.on, on2: app.deck2.parts.on, sync1: app.deck1.sync, cue1: app.deck1.cue, cue2: app.deck2.cue }; });
  check('Load both: deck 1 plays only the vocals of Foxtrot, deck 2 everything but the vocals of Golf', JSON.stringify(mx.on1) === '[true,false,false,false]' && JSON.stringify(mx.on2) === '[false,true,true,true]', mx);
  check('…deck 1 follows deck 2\'s tempo, both cued so the vocals come in after the beat\'s intro', mx.sync1 && near(mx.cue1, M['Foxtrot - Vocals.wav'].match.shape.bar0, 0.02) && near(mx.cue2, gsh.bar0, 0.02), mx);
  check('…and says how to start them', /Press PLAY on both together/.test(await toastText(page)), await toastText(page));
  await page.selectOption('#mxMashFrom', '2');
  await page.waitForTimeout(150);
  const with2 = await page.evaluate(() => [...document.querySelectorAll('#mxMashList .mxrow .mxwho')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()));
  check('"with deck 2\'s song": every pair has deck 2\'s song (Beat) in it, Foxtrot\'s vocals first', with2.length >= 2 && with2.every((t) => /Beat/.test(t)) && /^Vocals of Vocals over the beat of Beat/.test(with2[0]), with2);
  check('no errors', errs.length === 0, errs);

  // ---- open the app again: the measurements are still there
  const again = await open({ ctx });
  await openFolder(again.page);
  await ready(again.page, 9);
  await again.page.waitForTimeout(300);
  R = await rows(again.page);
  check('opened again: keys and energies come back without measuring again', R.filter((r) => !/Mixes|Broken/.test(r.path)).every((r) => r.key && r.energy), R);
  await start(again.page);
  await again.page.click('#btnAnaAll');
  await again.page.waitForTimeout(200);
  check('Analyze all: "Every song is analyzed already." (a file it couldn\'t read isn\'t tried again)', /Every song is analyzed already/.test(await toastText(again.page)) && (await hidden(again.page, 'anaBar')), await toastText(again.page));
  const early = await again.page.evaluate(() => new Promise((res) => {
    const app = window.__app, it = app.Lib.items.find((x) => /Charlie/.test(x.path)), t0 = performance.now();
    app.loadTrack(app.deck1, it, true);
    const tick = () => { const d = app.deck1; if (d.track === it && !d.loading) return res({ bpm: d.bpm, an: !!d.an }); if (performance.now() - t0 > 10000) return res(null); requestAnimationFrame(tick); };
    tick();
  }));
  check('a measured song knows its BPM as soon as it loads, before its waveform is read', early && near(early.bpm, 126, 0.15) && !early.an, early);
  check('no errors after opening again', again.errs.length === 0, again.errs);
  await ctx.close();

  // ---- Stop, and carrying on later
  console.log('-- Stop, and the basic folder picker');
  ({ ctx, page, errs } = await open());
  await openFolder(page);
  await ready(page, 9);
  await start(page);
  await page.click('#btnAnaAll');
  await page.waitForTimeout(30);
  await page.click('#anaStop');
  check('Stop: the bar says it stops after the songs being measured', /Stopping/.test(await text(page, 'anaText')) || (await hidden(page, 'anaBar')));
  await page.waitForFunction(() => !window.__app.Mx.ana, null, { timeout: 30000 });
  const n1 = await page.evaluate(() => window.__app.Lib.items.filter((it) => it.match).length);
  check('stopped: only the songs already started were measured', n1 >= 1 && n1 <= 2 && /Stopped\. \d song/.test(await toastText(page)), [n1, await toastText(page)]);
  await page.click('#btnAnaAll');
  await page.waitForFunction(() => !window.__app.Mx.ana, null, { timeout: 60000 });
  check('Analyze all again carries on with the rest', /Analyzed \d songs/.test(await toastText(page)) && (await page.evaluate(() => window.__app.Lib.items.filter((it) => it.match).length)) === 7, await toastText(page));
  check('no errors', errs.length === 0, errs);
  await ctx.close();

  // ---- Brave: the basic folder picker (files, no folder handle)
  ({ ctx, page, errs } = await open({ brave: true }));
  await page.setInputFiles('#dirInput', songsDir);
  await page.waitForFunction(() => window.__app.Lib.items.length === 9, null, { timeout: 15000 });
  await start(page);
  await page.click('#btnAnaAll');
  await page.waitForFunction(() => !window.__app.Mx.ana, null, { timeout: 60000 });
  const b = await page.evaluate(() => window.__app.Lib.items.filter((it) => it.match).map((it) => it.match.camelot).sort().join(' '));
  check('Brave: Analyze all measures the picked files too', b === '2B 8A 8B 8B 8B 8B 9B', b);
  check('Brave: no errors', errs.length === 0, errs);
  await ctx.close();

  await browser.close();
  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
