// End-to-end test of acapellas in the match score, in real headless Chrome. An acapella (a song that is only a voice)
// isn't suggested to play after a song: it's suggested to go over the playing song's beat, like a mashup. Covers
// spotting acapellas (by name, and measured from split parts), the Next song list, the Match column, Load ▸ with the
// acapella ready where its singing starts, the pair card, the waveform marks, the countdown (with the beat's own
// vocals to take out), beats for an acapella, and the mashup finder.
// Usage: node tests/acapella.browser.test.js index.html [output folder]
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');
const { FAKES } = require('./fakes');
const { synth, wav } = require('./synth');

const file = process.argv[2], out = path.resolve(process.argv[3] || 'test-output');
const url = 'file://' + path.resolve(file);
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};
const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;

// ---------- the test songs: 48 bars each (intro 8, main 16, break 8, peak 8, outro 8), 22.05 kHz mono
const SR = 22050, S = synth(SR), { MAJ } = S;
const root = path.join(out, 'acapella'), songsDir = path.join(root, 'Music');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(songsDir, { recursive: true });
const C = [[60, MAJ], [65, MAJ], [69, 'min'], [67, MAJ]].map(([r, k]) => [r, k === 'min' ? [0, 3, 7] : k]);
const SONGS = [
  { name: 'Alpha - Opener.wav', bpm: 128, prog: C },                                             // a song with a beat, not split
  { name: 'Foxtrot - Vocals.wav', bpm: 128, prog: C, vocal: [[8, 40]], split: true },           // split, with vocals of its own
  { name: 'Golf - Beat.wav', bpm: 128, prog: C, split: true },                                   // split, no vocals
  { name: 'India (Acapella).wav', bpm: 128, prog: C, vocal: [[4, 44]], only: 'vocals' },        // an acapella by its name
  { name: 'Juliet - Words.wav', bpm: 128, prog: C, vocal: [[8, 40]], only: 'vocals', split: true }, // an acapella by its parts
  { name: 'Kilo - Acapella.wav', bpm: 128, prog: C, vocal: [[8, 24]] },                          // a song called "Acapella"
  { name: 'Lima - Mislabeled (Acapella).wav', bpm: 128, prog: C, vocal: [[8, 40]], split: true } // its parts say it's a song
];
for (const s of SONGS) {
  const g = S.song(s);
  s.g = g;
  const bytes = wav(g.mix, SR);
  fs.writeFileSync(path.join(songsDir, s.name), bytes);
  if (s.split) {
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
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  await ctx.addInitScript(FAKES);
  await ctx.addInitScript('window.__mtime = 1767100000000;');
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await page.goto(url);
  await page.waitForTimeout(300);

  await page.evaluate(async ([b, names]) => {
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
  await page.waitForFunction((k) => window.__app.Lib.items.length === k && /ready/.test(document.getElementById('libStatus').textContent), SONGS.length, { timeout: 20000 });
  await page.mouse.click(700, 120);
  await page.waitForFunction(() => window.__app.A.ctx && window.__app.A.ctx.state === 'running', null, { timeout: 5000 });

  const text = (id) => page.evaluate((x) => document.getElementById(x).textContent.replace(/\s+/g, ' ').trim(), id);
  const toastText = () => text('toast');
  const load = (n, re, opts) => page.evaluate(([k, src, o]) => { const app = window.__app, it = app.Lib.items.find((x) => new RegExp(src).test(x.path)); return app.loadTrack(app['deck' + k], it, true, o || undefined).then(() => true); }, [n, re.source, opts || null]);
  const cue = () => page.evaluate(() => { const el = document.getElementById('mixCue'); return { hidden: el.hidden, text: el.textContent.replace(/\s+/g, ' ').trim(), cnt: !!el.querySelector('.cnt') }; });
  const pairInfo = () => page.evaluate(() => { const app = window.__app; app.refreshScores(); const P = app.Mx.pair; return P && { A: P.A.id, B: P.B.id, over: P.over && { V: P.over.V && P.over.V.id, Bt: P.over.Bt && P.over.Bt.id, both: !!P.over.both }, score: P.m && P.m.score, plan: P.m && P.m.plan }; });
  const nextRows = () => page.evaluate(() => {
    const out = { main: [], acap: [], head: (document.querySelector('#mxNext .mxhead') || {}).textContent || '', sec: (document.querySelector('#mxNext .mxsec') || {}).textContent || '' };
    let into = 'main';
    for (const el of document.querySelectorAll('#mxNext > *')) {
      if (el.classList.contains('mxsec')) into = 'acap';
      if (!el.classList.contains('mxrow')) continue;
      const b = el.querySelector('button');
      out[into].push({ title: el.querySelector('b').textContent, score: +el.querySelector('.mscore').textContent.replace(/\D/g, ''), acap: el.querySelector('.mscore').classList.contains('acap'), kind: b.dataset.kind, btn: b.textContent });
    }
    return out;
  });

  // ---- measuring: which songs are acapellas
  check('page loaded without errors', errs.length === 0, errs);
  await page.click('#btnAnaAll');
  await page.waitForFunction(() => !window.__app.Mx.ana, null, { timeout: 90000 });
  const info = await page.evaluate(() => window.__app.Lib.items.map((it) => ({ path: it.path, acap: window.__app.acapOf(it), share: it.match && it.match.vocalShare, vocals: it.match && it.match.vocals, voiceAt: it.match && it.match.voiceAt, bpm: it.match && it.match.bpm, cam: it.match && it.match.camelot, v: it.match && it.match.v })));
  const I = (re) => info.find((x) => re.test(x.path)) || {};
  check('every song measured (version 2)', info.every((x) => x.v === 2), info.map((x) => [x.path, x.v]));
  check('acapellas: "India (Acapella)" by its name, and "Juliet - Words" by its split parts (nearly all voice)', I(/India/).acap && I(/Juliet/).acap && I(/Juliet/).share >= 0.85, [I(/India/), I(/Juliet/).share]);
  check('not acapellas: a song called "Acapella", and one named "(Acapella)" whose parts show a beat', !I(/Kilo/).acap && !I(/Lima/).acap && I(/Lima/).share < 0.5, [I(/Kilo/).acap, I(/Lima/).share]);
  check('the songs with a beat aren\'t acapellas', !I(/Alpha/).acap && !I(/Foxtrot/).acap && !I(/Golf/).acap);
  const ib = I(/India/), sing = SONGS.find((x) => /India/.test(x.name)).g, singAt = sing.bar0 + 4 * 4 * sing.beat; // (it sings from bar 5)
  check('the acapella that isn\'t split still knows where its singing is, from the song itself', typeof ib.vocals === 'string' && /^0{2,}1{36,}0*$/.test(ib.vocals), ib.vocals);
  check('…and when it starts, on the beat (bar 5)', near(ib.voiceAt, singAt, 0.06), [ib.voiceAt, singAt]);
  check('…and its tempo and key were measured: 128 BPM, 8B', near(ib.bpm, 128, 0.2) && ib.cam === '8B', [ib.bpm, ib.cam]);

  // ---- the Next song list after a song: acapellas go over it, not after it
  await load(1, /Alpha/);
  await page.waitForFunction(() => /After deck 1/.test(document.getElementById('mxNext').textContent) && document.querySelector('#mxNext .mxsec'), null, { timeout: 20000 });
  let N = await nextRows();
  check('Next song: the songs after deck 1\'s are all songs with a beat (no acapellas)', N.main.length === 4 && !N.main.some((r) => r.title === 'India (Acapella)' || r.title === 'Words') && N.main.every((r) => r.kind === 'next' && !r.acap), N.main);
  check('…a song called "Acapella" and a mislabeled one are listed as songs', N.main.some((r) => r.title === 'Acapella') && N.main.some((r) => /Mislabeled/.test(r.title)), N.main.map((r) => r.title));
  check('the acapellas have their own part: "Acapellas over this beat", with a 🎤 on their score', /Acapellas over this beat/.test(N.sec) && /on top of deck 1's song, not after it/.test(N.sec) && N.acap.length === 2 && N.acap.every((r) => r.acap && r.kind === 'over') && N.acap.some((r) => /India/.test(r.title)) && N.acap.some((r) => r.title === 'Words'), N);
  check('…scored as going over the beat (same key and tempo: 95 or more)', N.acap.every((r) => r.score >= 95), N.acap);
  const jump = await page.evaluate(async () => {
    const box = document.getElementById('mxNext'), b = box.querySelector('.mxhead button[data-jump]');
    if (!b) return null;
    const label = b.textContent; box.scrollTop = 0; b.click(); await new Promise((r) => setTimeout(r, 50));
    const sec = box.querySelector('.mxsec'), head = box.querySelector('.mxhead');
    return { label, top: box.scrollTop, want: sec.offsetTop - head.offsetHeight, max: box.scrollHeight - box.clientHeight };
  });
  check('the list\'s header has a "🎤 2 over it ↓" button that goes down to them', jump && jump.label === '🎤 2 over it ↓' && Math.abs(jump.top - Math.min(jump.want, jump.max)) <= 2, jump);
  if (process.env.SHOTS) await page.locator('#matchSec').screenshot({ path: path.join(root, 'next-with-acapellas.png') });
  const cell = await page.evaluate(() => { const r = [...document.querySelectorAll('#list .row')].find((x) => /India/.test(x.title)); const s = r && r.querySelector('.mcell'); return s && { cls: s.querySelector('.mscore').className, tip: s.title }; });
  check('the Match column marks an acapella\'s score, and says it goes over the beat', cell && /acap/.test(cell.cls) && /as an acapella over the beat of deck 1's song \(not after it\)/.test(cell.tip), cell);

  // ---- Load ▸ 2: the acapella waits where its singing starts, synced
  await page.evaluate(() => { const b = [...document.querySelectorAll('#mxNext .mxrow button[data-kind="over"]')].find((x) => /India/.test(x.dataset.load)); b.click(); });
  await page.waitForFunction(() => { const d = window.__app.deck2; return d.track && /India/.test(d.track.path) && !d.loading && d.sync; }, null, { timeout: 20000 });
  let P = await pairInfo();
  const ash = (await page.evaluate(() => window.__app.Lib.items.find((x) => /Alpha/.test(x.path)).match.shape));
  const d2 = await page.evaluate(() => ({ cue: window.__app.deck2.cue, pos: window.__app.posNow(window.__app.deck2), sync: window.__app.deck2.sync }));
  check('Load ▸ 2 on an acapella: on deck 2, cued where its singing starts, synced to deck 1', P.over && P.over.V === 2 && P.over.Bt === 1 && near(P.plan.startB, ib.voiceAt, 0.001) && near(d2.cue, singAt, 0.06) && near(d2.pos, d2.cue, 0.03) && d2.sync, [P, d2, singAt]);
  check('…and the toast says to start it on a phrase of deck 1', /ready where its singing starts, synced to deck 1\. Start it on a phrase of deck 1/.test(await toastText()), await toastText());
  const card = await text('pairCard');
  if (process.env.SHOTS) await page.locator('#matchSec').screenshot({ path: path.join(root, 'pair-acapella.png') });
  check('pair card: "Deck 2\'s acapella over deck 1\'s beat", with tempo, key and the beat\'s vocals', /Deck 2's acapella over deck 1's beat/.test(card) && /same tempo/.test(card) && /same key \(8B\)/.test(card) && /deck 1's song isn't split, so any vocals it has stay under the acapella/.test(card), card);
  check('…and when: on deck 1\'s first phrase after its intro (bar 9), every 8 bars, no bass to swap', P.plan.aBar === 8 && near(P.plan.startA, ash.bar0 + 8 * ash.barLen, 0.01) && /first one after its intro is at .* \(bar 9 of 48\), then every 8 bars/.test(card) && /no bass to swap/.test(card), card);
  check('…no ⇄ (the acapella always goes on top)', await page.evaluate(() => !document.getElementById('pcSwap')));
  const marks = await page.evaluate(() => [window.__app.blendMarks(window.__app.deck1), window.__app.blendMarks(window.__app.deck2)].map((b) => b && b.marks.map((m) => m[1]).join('|')));
  check('waveform marks: "▶ 2 IN" on deck 1\'s phrase, "▶ START" on the acapella', marks[0] === '▶ 2 IN' && marks[1] === '▶ START', marks);

  // ---- the countdown: bring the acapella in on a phrase
  check('no countdown while deck 1 is stopped', (await cue()).hidden);
  const bar = ash.barLen;
  await page.evaluate((t) => { const app = window.__app; app.seek(app.deck1, t); document.getElementById('play1').click(); }, P.plan.startA - 3 * bar + 0.2);
  await page.waitForTimeout(350);
  let c = await cue();
  check('playing deck 1: "Bring in deck 2 in 3 bars", and a list to get it ready', !c.hidden && /Bring in deck 2 in 3 bars/.test(c.text) && /deck 2 is ready: ✓ cued where its singing starts ✓ SYNC ○ listen in your headphones/.test(c.text), c);
  await page.waitForFunction(() => document.querySelector('#mixCue .cnt'), null, { timeout: 9000 });
  c = await cue();
  check('in the last bar it counts in: "Bring in deck 2" 4, 3, 2, 1', c.cnt && /^Bring in deck 2 [1-4]$/.test(c.text), c);
  await page.evaluate(() => document.getElementById('play2').click());
  await page.waitForTimeout(300);
  check('deck 2 in: "Acapella in." (both keep playing)', /Acapella in\. Ride deck 2's fader/.test((await cue()).text), await cue());
  await page.evaluate(() => document.getElementById('play2').click()); // (stop the acapella: the next phrase is counted)
  await page.evaluate((t) => { const app = window.__app; app.seek(app.deck2, t); }, P.plan.startB);
  await page.waitForTimeout(300);
  c = await cue();
  check('gone by: it counts to deck 1\'s next phrase instead', /Bring in deck 2 in [1-8] bars/.test(c.text) || /^Bring in deck 2 [1-4]$/.test(c.text), c);
  await page.evaluate(() => document.getElementById('play1').click());
  await page.waitForTimeout(150);

  // ---- over a beat with vocals of its own: take them out first
  await load(1, /Foxtrot/);
  await page.waitForFunction(() => { const d = window.__app.deck1; return d.track && /Foxtrot/.test(d.track.path) && d.parts.ready; }, null, { timeout: 30000 });
  P = await pairInfo();
  check('Foxtrot (split, with vocals) on deck 1: the card says to take its vocals out', P.over && P.over.Bt === 1 && /take deck 1's vocals out \(its VOCALS pad\) before the acapella comes in/.test(await text('pairCard')), await text('pairCard'));
  const fsh = await page.evaluate(() => window.__app.Lib.items.find((x) => /Foxtrot/.test(x.path)).match.shape);
  await page.evaluate((t) => { const app = window.__app; app.seek(app.deck2, app.Mx.pair.m.plan.startB); app.seek(app.deck1, t); document.getElementById('play1').click(); }, P.plan.startA - 3 * fsh.barLen + 0.2);
  await page.waitForTimeout(350);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(root, 'countdown-acapella.png') });
  check('…and the countdown\'s list has it: "✗ deck 1\'s vocals out"', /get deck 2 ready: ✓ cued where its singing starts ✓ SYNC ✗ deck 1's vocals out/.test((await cue()).text), await cue());
  await page.evaluate(() => window.__app.setParts(window.__app.deck1, [false, true, true, true]));
  await page.waitForTimeout(200);
  check('vocals out on deck 1: "✓ deck 1\'s vocals out"', /deck 2 is ready: ✓ cued where its singing starts ✓ SYNC ✓ deck 1's vocals out/.test((await cue()).text), await cue());
  await page.evaluate(() => document.getElementById('play1').click());

  // ---- an acapella on the deck: beats to go under it
  await load(1, /Juliet/);
  await page.waitForFunction(() => window.__app.deck1.track && /Juliet/.test(window.__app.deck1.track.path) && !window.__app.deck1.loading, null, { timeout: 20000 });
  P = await pairInfo();
  check('both decks have acapellas: the card says one needs a beat', P.over && P.over.both && /Both decks have acapellas/.test(await text('pairCard')), [P, await text('pairCard')]);
  await load(2, /Alpha/);
  await page.evaluate(() => window.__app.setKbDeck(window.__app.deck1));
  await page.waitForFunction(() => /Beats for deck 1's acapella/.test(document.getElementById('mxNext').textContent), null, { timeout: 10000 });
  N = await nextRows();
  check('Next song with an acapella on deck 1: "Beats for deck 1\'s acapella", songs with a beat only', /Beats for deck 1's acapella: Words/.test(N.head) && N.main.length >= 3 && N.main.every((r) => r.kind === 'beat' && !/India/.test(r.title)) && !N.sec, N);
  const golfRow = await page.evaluate(() => { const b = [...document.querySelectorAll('#mxNext .mxrow button[data-kind="beat"]')].find((x) => /Golf/.test(x.dataset.load)); return b && { tip: b.title, why: b.closest('.mxrow').querySelector('.why').textContent }; });
  check('…a split beat loads without its own vocals', golfRow && /without its vocals/.test(golfRow.tip) && /its own vocals come out/.test(golfRow.why), golfRow);
  await page.evaluate(() => { const b = [...document.querySelectorAll('#mxNext .mxrow button[data-kind="beat"]')].find((x) => /Golf/.test(x.dataset.load)); b.click(); });
  await page.waitForFunction(() => { const d = window.__app.deck2; return d.track && /Golf/.test(d.track.path) && d.parts.ready; }, null, { timeout: 30000 });
  check('Load ▸ 2 on a beat: everything but its vocals', await page.evaluate(() => JSON.stringify(window.__app.deck2.parts.on) === '[false,true,true,true]'));
  P = await pairInfo();
  check('the pair card turns it round: deck 1\'s acapella over deck 2\'s beat', P.over && P.over.V === 1 && P.over.Bt === 2 && /Deck 1's acapella over deck 2's beat/.test(await text('pairCard')) && /deck 2's song has no vocals of its own/.test(await text('pairCard')), [P, await text('pairCard')]);

  // ---- the mashup finder: acapellas over beats only
  await page.click('#mxTabs button[data-tab="mash"]');
  await page.waitForTimeout(200);
  const mash = await page.evaluate(() => [...document.querySelectorAll('#mxMashList .mxrow')].map((r) => ({ text: r.querySelector('.mxwho').textContent.replace(/\s+/g, ' ').trim(), btn: r.querySelector('button').textContent, acap: r.querySelector('.mscore').classList.contains('acap') })));
  check('Mashups: acapellas never as the beat, and never two together', mash.length >= 3 && !mash.some((m) => /over the beat of (India|Words)/.test(m.text)) && !mash.some((m) => /India.*Words|Words.*India/.test(m.text)), mash.map((m) => m.text));
  const im = mash.find((m) => /^Acapella India \(Acapella\) over the beat of Beat/.test(m.text));
  check('an acapella over a split beat: "Acapella … over the beat of …", ready to load (no splitting the acapella)', im && im.acap && im.btn === 'Load both', im || mash.slice(0, 6));
  check('no errors', errs.length === 0, errs);

  await browser.close();
  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
