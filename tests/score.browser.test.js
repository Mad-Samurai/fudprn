// End-to-end test of the DJ score (step 8) in real headless Chrome: what the score sees of the decks, the hints while
// mixing (Coach me, Problems only, Off), the report when a recording stops (saved next to the mix, and in Brave's
// download mode), the listening AI (asked before its one-time download, checked, kept; it listens to songs on the decks
// and with Analyze all) and a DJ's set from a WAV or MP3 file measured the same way as your mix, side by side in the
// report. The songs and the set are made up for the test; the listening AI is a tiny stand-in model (mock-yamnet.js)
// run by the real ONNX Runtime Web.
// Usage: node tests/score.browser.test.js index.html [output folder]
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const { FAKES, BRAVE } = require('./fakes');
const { synth, wav } = require('./synth');
const { mockYamnet } = require('./mock-yamnet');

const file = process.argv[2], out = path.resolve(process.argv[3] || 'test-output');
const shots = process.env.SHOTS ? path.resolve(process.env.SHOTS) : null; // (SHOTS=folder: screenshots along the way)
if (shots) fs.mkdirSync(shots, { recursive: true });
const shot = async (page, name, el) => { if (!shots) return; if (el) await page.locator(el).screenshot({ path: path.join(shots, name + '.png') }); else await page.screenshot({ path: path.join(shots, name + '.png') }); };
const url = 'file://' + path.resolve(file);
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};
const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;

// ---------- the songs (48 bars: intro 8, main 16, break 8, peak 8, outro 8) and a DJ's set made of three of them
const SR = 22050, S = synth(SR), { MAJ, MIN } = S;
const root = path.join(out, 'score'), songsDir = path.join(root, 'Music');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(path.join(songsDir, 'Mixes'), { recursive: true });
const SONGS = [
  { name: 'Alpha - One.wav', bpm: 124, prog: [[60, MAJ], [65, MAJ], [69, MIN], [67, MAJ]] },
  { name: 'Bravo - Two.wav', bpm: 124, prog: [[67, MAJ], [60, MAJ], [64, MIN], [62, MAJ]] },
  { name: 'Charlie - Faster.wav', bpm: 127, prog: [[62, MAJ], [67, MAJ], [71, MIN], [69, MAJ]] },
  { name: 'Delta - Voice (Acapella).wav', bpm: 124, prog: [[60, MAJ], [65, MAJ], [69, MIN], [67, MAJ]], vocal: [[4, 44]], only: 'vocals' }
];
const G = {};
for (const s of SONGS) { const g = S.song(s); G[s.name] = g; const bytes = wav(g.mix, SR); fs.writeFileSync(path.join(songsDir, s.name), bytes); s.size = bytes.length; }
// The set: One, then Two mixed in on One's beat (equal power over 16 s), then Faster mixed in at its own tempo.
const setDir = path.join(root, 'sets'); fs.mkdirSync(setDir, { recursive: true });
{
  const parts = [G['Alpha - One.wav'], G['Bravo - Two.wav'], G['Charlie - Faster.wav']], XF = 16;
  const beat = 60 / 124, s2 = Math.round((parts[0].mix.length / SR - 30) / beat) * beat, s3 = s2 + parts[1].mix.length / SR - 30 + 0.77;
  const starts = [0, s2, s3], total = Math.ceil((s3 + parts[2].mix.length / SR) * SR), mix = new Float32Array(total);
  for (let k = 0; k < 3; k++) {
    const a = Math.round(starts[k] * SR), y = parts[k].mix, next = k < 2 ? Math.round(starts[k + 1] * SR) : Infinity;
    for (let i = 0; i < y.length && a + i < total; i++) {
      let g = k > 0 && i < XF * SR ? Math.sin(Math.PI / 2 * i / (XF * SR)) : 1;
      if (a + i >= next) { const q = (a + i - next) / (XF * SR); g *= q >= 1 ? 0 : Math.cos(Math.PI / 2 * q); }
      mix[a + i] += 0.8 * g * y[i];
    }
  }
  fs.writeFileSync(path.join(setDir, 'DJ Example - Set.wav'), wav(mix, SR));
  try { execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(setDir, 'DJ Example - Set.wav'), '-codec:a', 'libmp3lame', '-b:a', '128k', path.join(setDir, 'DJ Example - Set.mp3')]); } catch (e) { /* no MP3 encoder: that part is skipped */ }
}
const MODEL = mockYamnet(), MODEL_SHA = crypto.createHash('sha256').update(MODEL).digest('hex');
const ortDist = path.dirname(require.resolve('onnxruntime-web'));
const allFiles = [];
(function list(d, pre) { for (const n of fs.readdirSync(d)) { const f = path.join(d, n); if (fs.statSync(f).isDirectory()) list(f, pre + n + '/'); else allFiles.push(pre + n); } })(songsDir, '');
let modelFetches = 0;
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let body = null, type = 'application/octet-stream';
  if (p === '/model/yamnet.onnx') { modelFetches++; body = MODEL; }
  else if (p.startsWith('/ort/')) { const f = path.join(ortDist, p.slice(5)); if (f.startsWith(ortDist) && fs.existsSync(f)) { body = fs.readFileSync(f); type = f.endsWith('.js') || f.endsWith('.mjs') ? 'text/javascript' : f.endsWith('.wasm') ? 'application/wasm' : type; } }
  else if (p.startsWith('/songs/')) { const f = path.join(songsDir, p.slice(7)); if (f.startsWith(songsDir) && fs.existsSync(f)) body = fs.readFileSync(f); }
  if (!body) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length, 'Access-Control-Allow-Origin': '*' });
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
    const ctx = opts.ctx || await browser.newContext({ viewport: { width: 1500, height: 1000 }, acceptDownloads: true });
    if (!opts.ctx) {
      await ctx.addInitScript(FAKES); await ctx.addInitScript('window.__mtime = 1767100000000;');
      if (opts.brave) await ctx.addInitScript(BRAVE);
      await ctx.addInitScript(`window.FUD_ORT_BASE = '${base}/ort/'; window.FUD_YAMNET_URL = '${base}/model/yamnet.onnx'; window.FUD_YAMNET_SHA256 = '${opts.sha || MODEL_SHA}'; window.FUD_MP3_CHUNK = 262144;`);
    }
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await page.goto(url);
    await page.waitForTimeout(300);
    return { ctx, page, errs };
  }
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
  const measured = (page, n) => page.waitForFunction((k) => { const d = window.__app['deck' + k]; return d.track && d.track.match && d.bpm; }, n, { timeout: 30000 });
  const app = (page, fn, arg) => page.evaluate(fn, arg);
  const text = (page, id) => page.evaluate((x) => document.getElementById(x).textContent.replace(/\s+/g, ' ').trim(), id);
  const hidden = (page, id) => page.evaluate((x) => document.getElementById(x).hidden, id);
  const hint = (page) => page.evaluate(() => { const b = document.getElementById('mixHint'); return { hidden: b.hidden, kind: b.className.replace('mixhint', '').trim(), text: document.getElementById('mixHintText').textContent }; });
  const waitHint = (page, re, ms = 15000) => page.waitForFunction((src) => { const b = document.getElementById('mixHint'); return !b.hidden && new RegExp(src).test(document.getElementById('mixHintText').textContent); }, re.source, { timeout: ms }).then(() => true).catch(() => false);
  const dismiss = (page) => page.evaluate(() => { const b = document.getElementById('aiOk'); if (!b.hidden) b.click(); });
  const mixer = (page, k, key, v) => page.evaluate(([n, kk, val]) => window.__app.setMix(window.__app['deck' + n], kk, val), [k, key, v]);
  const kv = (page, k) => page.evaluate((key) => new Promise((r) => { const q = indexedDB.open('fudprn-dj'); q.onsuccess = () => { const g = q.result.transaction('kv').objectStore('kv').get(key); g.onsuccess = () => r(g.result || null); }; }), k);
  const dbTrack = (page, p) => page.evaluate((pp) => window.__app.Lib.items.find((x) => x.path === pp).handle.getFile().then((f) => new Promise((r) => { const q = indexedDB.open('fudprn-dj'); q.onsuccess = () => { const g = q.result.transaction('tracks').objectStore('tracks').get(`${pp}|${f.size}|${f.lastModified}`); g.onsuccess = () => r(g.result || null); }; })), p);

  // ======================================================================================= the score box and the decks
  console.log('-- what the score sees, and the hints');
  let { ctx, page, errs } = await open();
  check('page loaded without errors, header says step 8', errs.length === 0 && /step 8 · DJ score/.test(await page.textContent('h1')), errs);
  check('a DJ score box under the mixer: hints (Coach me by default), the listening AI (off), Last report (none yet), Compare',
    (await page.evaluate(() => document.getElementById('hintMode').value)) === 'coach' && !(await page.evaluate(() => document.getElementById('listenAI').checked))
    && (await page.evaluate(() => document.getElementById('btnReport').disabled)) && /Press ● REC and mix/.test(await text(page, 'scoreLast')) && /Compare/.test(await text(page, 'btnCompare')) && /Compare with a DJ's set/.test(await page.getAttribute('#btnCompare', 'title')));
  check('the hint bar is under the waveforms, hidden until there is something to say', (await page.evaluate(() => document.getElementById('mixHint').parentElement.id)) === 'waves' && (await hidden(page, 'mixHint')));
  await openFolder(page);
  await ready(page, SONGS.length);
  await start(page);
  await load(page, 1, /Alpha/); await load(page, 2, /Charlie/);
  await measured(page, 1); await measured(page, 2);
  await mixer(page, 1, 'fader', 0.5); await mixer(page, 1, 'low', 0.3); await page.evaluate(() => window.__app.setXfade(0.75));
  let smp = await app(page, () => { const s = window.__app.scoreSample(); return s && { t: s.t, d: s.d.map((x) => ({ path: x.path, on: x.on, bpm: x.bpm, gain: x.gain, low: x.low, parts: x.parts, rate: x.rate, song: !!x.song, shape: !!(x.song && x.song.shape) })) }; });
  check('the sample: each deck\'s song, tempo and measured shape', smp && smp.d[0].path === 'Alpha - One.wav' && near(smp.d[0].bpm, 124, 0.2) && smp.d[1].path === 'Charlie - Faster.wav' && near(smp.d[1].bpm, 127, 0.2) && smp.d.every((x) => x.song && x.shape), smp);
  check('the sample: gain to the main mix from the fader (0.5² = 0.25) and the crossfader (cos law: 0.707 at 3/4 to the right)', near(smp.d[0].gain, 0.25 * Math.cos(Math.PI / 4), 0.002) && near(smp.d[1].gain, 1, 1e-6), smp.d.map((x) => x.gain));
  check('the sample: the LOW knob, and no parts for songs that aren\'t split, not playing yet', smp.d[0].low === 0.3 && smp.d[0].parts === null && !smp.d[0].on && !smp.d[1].on, smp.d[0]);
  await mixer(page, 1, 'fader', 1); await mixer(page, 1, 'low', 0.5); await page.evaluate(() => window.__app.setXfade(0.5));

  // ---- coach: the first hint says what the coach is; then a blend at two tempos
  await mixer(page, 2, 'low', 0);
  await app(page, () => window.__app.play(window.__app.deck1));
  check('coach: the first time a song plays, a word on what the coach does', await waitHint(page, /Coach is on/, 4000), await hint(page));
  await page.waitForTimeout(2500);
  await app(page, () => window.__app.play(window.__app.deck2));
  check('a blend at two tempos (124 and 127 BPM): "press SYNC on deck 2"', await waitHint(page, /Tempos 2\.\d% apart: press SYNC on deck 2/, 5000), await hint(page));
  await shot(page, 'hint_problem', '#waves');
  check('…shown as a problem', (await hint(page)).kind === 'problem');
  check('the live tracker saw the blend start: deck 2 into deck 1', await app(page, () => { const b = window.__app.Sc.live.blend; return !!b && b.inDeck === 2 && b.outDeck === 1 && b.kind === 'blend'; }));
  await app(page, () => window.__app.toggleSync(window.__app.deck2));
  check('after SYNC: "Beats locked in" (praise)', await waitHint(page, /Beats locked in/, 12000), await hint(page));
  await shot(page, 'hint_praise', '#waves');
  check('…shown as praise', (await hint(page)).kind === 'praise');
  await mixer(page, 1, 'fader', 0);
  check('deck 1 out: the blend\'s score in a word, with what to work on', await waitHint(page, /^Blend: \d+\/100, (clean|smooth|getting there|rough)\./, 6000), await hint(page));
  const live = await app(page, () => { const b = window.__app.Sc.live.blends.slice(-1)[0]; return b && { outcome: b.outcome, drift: b.drift, offs: b.offs.length, sync: b.sync, dur: b.dur }; });
  check('…the blend was measured: it drifted before SYNC, and ended when deck 1 left', live && live.outcome === 'done' && live.drift > 0 && live.offs > 20 && live.sync, live);
  await app(page, () => { window.__app.pause(window.__app.deck1); window.__app.pause(window.__app.deck2); });
  await mixer(page, 1, 'fader', 1);

  // ---- Problems only, Off
  await page.selectOption('#hintMode', 'problems');
  check('Hints: Problems only is kept', (await app(page, () => window.__app.settings.hints)) === 'problems' && (await app(page, () => JSON.parse(localStorage.getItem('fudprn.settings')).hints)) === 'problems');
  await app(page, () => { const a = window.__app; a.seek(a.deck1, 10); a.seek(a.deck2, 10); a.screenTempo(a.deck2, 0.5); a.play(a.deck1); a.play(a.deck2); }); // (SYNC off, its tempo back to 0%: 2.4% apart)
  check('problems only: the tempo problem still shows', await waitHint(page, /Tempos 2\.\d% apart/, 5000), await hint(page));
  await app(page, () => window.__app.toggleSync(window.__app.deck2));
  await page.waitForTimeout(6000);
  check('problems only: no praise for the locked beats', !/locked/.test((await hint(page)).text) || (await hint(page)).hidden, await hint(page));
  await page.selectOption('#hintMode', 'off');
  check('Hints off: the hint bar goes away', await hidden(page, 'mixHint'));
  await app(page, () => window.__app.screenTempo(window.__app.deck2, 0.5));
  await page.waitForTimeout(1500);
  check('Hints off: nothing shows, even with the tempos apart', await hidden(page, 'mixHint'), await hint(page));
  await app(page, () => { window.__app.pause(window.__app.deck1); window.__app.pause(window.__app.deck2); });
  await page.selectOption('#hintMode', 'coach');

  // ======================================================================================= recording: the report
  console.log('-- the report when a recording stops');
  await load(page, 2, /Bravo/); await measured(page, 2);
  await app(page, () => { const a = window.__app; a.seek(a.deck1, 0); a.seek(a.deck2, 0); a.setMix(a.deck2, 'low', 0); a.setMix(a.deck1, 'low', 0.5); a.setMix(a.deck1, 'fader', 1); a.setMix(a.deck2, 'fader', 1); });
  await page.click('#btnRec');
  await page.waitForFunction(() => window.__app.Rec.on && window.__app.Sc.rec, null, { timeout: 5000 });
  check('REC: the DJ score follows the recording', await app(page, () => !!window.__app.Sc.rec));
  await app(page, () => window.__app.play(window.__app.deck1));
  await page.waitForTimeout(2000);
  await app(page, () => { const a = window.__app; a.toggleSync(a.deck2); a.play(a.deck2); });
  await page.waitForTimeout(6000);
  await app(page, () => { const a = window.__app; a.setMix(a.deck1, 'low', 0); a.setMix(a.deck2, 'low', 0.5); });
  await page.waitForTimeout(5000);
  await mixer(page, 1, 'fader', 0);
  await page.waitForTimeout(3500);
  await page.click('#btnRec');
  await page.waitForFunction(() => !window.__app.Rec.on && !window.__app.Rec.stopping && window.__app.Sc.last && !window.__app.Sc.rec && /DJ score/.test(document.getElementById('toast').textContent), null, { timeout: 10000 }).catch(() => {});
  const rep = await app(page, () => window.__app.Sc.last);
  check('a short recording: where it was saved and its score, in one message; the score in the box (the report doesn\'t pop up)', /^Saved your mix \(0:\d\d\): Music\/Mixes\/Mix [^.]+\.wav\. Its DJ score: \d+\/100\. Press Last report/.test(await text(page, 'toast')) && (await hidden(page, 'scoreView')) && /Last mix: \d+/.test(await text(page, 'scoreLast')), [await text(page, 'toast'), await text(page, 'scoreLast')]);
  check('the report: one blend (One → Two), two songs, a score for each part', rep && rep.blends.length === 1 && rep.blends[0].from === 'One' && rep.blends[0].to === 'Two' && rep.plays.length === 2 && [rep.total, rep.transition, rep.phrasing, rep.flow].every((v) => typeof v === 'number'), rep && { blends: rep.blends.length, plays: rep.plays.map((p) => p.title), total: rep.total, t: rep.transition, p: rep.phrasing, f: rep.flow });
  check('…a clean bass swap and beats locked with SYNC', rep && rep.blends[0].good.includes('Clean bass swap') && rep.blends[0].metrics.sync && rep.blends[0].metrics.offset <= 12, rep && rep.blends[0]);
  check('…the neighbour keys (8B → 9B) count for the song choice', rep && rep.blends[0].metrics.key === 'neighbour keys (8B → 9B)' && rep.blends[0].flow >= 80, rep && [rep.blends[0].metrics.key, rep.blends[0].flow]);
  const files = await app(page, () => Object.keys(window.__files).filter((p) => p.startsWith('Music/Mixes/')));
  const htmlPath = files.find((p) => p.endsWith(' - DJ score.html'));
  check('the report is saved next to the mix: Mixes/<mix> - DJ score.html', !!htmlPath && files.includes(htmlPath.replace(' - DJ score.html', '.wav')), files);
  const saved = htmlPath && await app(page, (p) => new TextDecoder().decode(window.__files[p].bytes.subarray(0, window.__files[p].size)), htmlPath);
  const data = saved && JSON.parse(saved.match(/<script type="application\/json" id="fudprn-score">([\s\S]*?)<\/script>/)[1]);
  check('…a page with the scores, the set list and the blend, and its numbers inside (for later)', saved && /<title>DJ score: Mix /.test(saved) && /One/.test(saved) && /Two/.test(saved) && /Blend by blend/.test(saved) && data && data.total === rep.total && data.blends.length === 1, data && data.total);
  check('…a song title can\'t break out of the page', saved && !/<\/script>[\s\S]*<\/script>/.test(saved.replace(/<script type="application\/json"[\s\S]*?<\/script>/, '')));
  await shot(page, 'scorebox', '#scoreBox');
  await page.click('#btnReport');
  await page.waitForTimeout(400);
  await shot(page, 'report');
  if (shots) { const f = page.frames().find((x) => x !== page.mainFrame()); fs.writeFileSync(path.join(shots, 'report.html'), await page.evaluate(() => document.getElementById('svFrame').srcdoc)); }
  check('Last report opens it over the app', !(await hidden(page, 'scoreView')) && /^DJ score: \d+/.test(await text(page, 'svTitle')) && /DJ score · Mix /.test(await page.evaluate(() => document.getElementById('svFrame').srcdoc)) && /Saved: Music\/Mixes\//.test(await text(page, 'svWhere')), await text(page, 'svTitle'));
  await page.keyboard.press('Escape');
  check('Escape closes it', await hidden(page, 'scoreView'));
  check('the last report is kept in the app', ((await kv(page, 'score:last')) || {}).total === rep.total);
  // ======================================================================================= the listening AI
  console.log('-- the listening AI');
  await page.click('#listenAI');
  await page.waitForFunction(() => !document.getElementById('aiBar').hidden, null, { timeout: 5000 }).catch(() => {});
  check('turning it on asks first: a one-time 7.5 MB download from Hugging Face', !(await hidden(page, 'aiBar')) && /one-time 7\.5 MB download from Hugging Face/.test(await text(page, 'aiText')) && !(await hidden(page, 'aiGo')) && !(await hidden(page, 'aiNo')) && modelFetches === 0, await text(page, 'aiText'));
  check('…and isn\'t on until you say yes', !(await app(page, () => window.__app.settings.listenAI)));
  await page.click('#aiNo');
  check('Not now: off again, nothing downloaded', !(await page.evaluate(() => document.getElementById('listenAI').checked)) && (await hidden(page, 'aiBar')) && modelFetches === 0);
  await page.click('#listenAI');
  await page.click('#aiGo');
  await page.waitForFunction(() => /listening AI is ready/.test(document.getElementById('aiText').textContent) || document.getElementById('aiBar').classList.contains('err'), null, { timeout: 30000 });
  check('Download: the model is fetched once, checked, and the AI is ready', /listening AI is ready/.test(await text(page, 'aiText')) && modelFetches === 1 && (await app(page, () => window.__app.settings.listenAI)), [await text(page, 'aiText'), modelFetches]);
  check('…kept in the browser', await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('fudprn-dj'); q.onsuccess = () => { const g = q.result.transaction('models').objectStore('models').get('yamnet'); g.onsuccess = () => r(!!(g.result && g.result.blob && g.result.verified)); }; })));
  await page.waitForFunction(() => window.__app.decks.every((d) => d.track && window.__app.hasAI(d.track)), null, { timeout: 30000 }).catch(() => {});
  const ai1 = await app(page, () => { const it = window.__app.deck1.track; return it.ai && { v: it.ai.v, vibe: it.ai.vibe.length, voice: it.ai.voice.length, patches: it.ai.patches, hop: it.ai.hop, top: it.ai.top.map((x) => x[0]), dur: window.__app.deck1.duration }; });
  check('the songs on the decks are listened to: a vibe (139 numbers) and a voice score a second', ai1 && ai1.v === 1 && ai1.vibe === 139 && ai1.voice === ai1.patches && near(ai1.patches, ai1.dur / 0.96, 2) && near(ai1.hop, 0.96, 1e-9) && ai1.top.includes(132), ai1);
  check('…kept with the song', ((await dbTrack(page, 'Alpha - One.wav')) || {}).ai && (await dbTrack(page, 'Alpha - One.wav')).ai.v === 1);
  const sg = await app(page, () => { const s = window.__app.scoreSong(window.__app.deck1.track); return s && { vibe: !!s.vibe, aiVoice: s.aiVoice, bars: s.shape.bars }; });
  check('the DJ score\'s song gets the vibe, and where the AI hears a voice (a character a bar)', sg && sg.vibe && typeof sg.aiVoice === 'string' && sg.aiVoice.length === sg.bars, sg);
  const vs = await app(page, () => window.__app.SCR.vibeSim(window.__app.deck1.track.ai.vibe, window.__app.deck2.track.ai.vibe));
  check('…two songs\' vibes compare (0 to 1)', typeof vs === 'number' && vs > 0 && vs <= 1.001, vs);
  await page.click('#btnAnaAll');
  await page.waitForFunction(() => !window.__app.Mx.ana, null, { timeout: 60000 });
  const allAI = await app(page, () => window.__app.Lib.items.filter((x) => !/^Mixes\//.test(x.path)).map((x) => [x.path, window.__app.hasAI(x)]));
  check('Analyze all listens to the other songs too', allAI.every(([, h]) => h), allAI);
  await dismiss(page);

  // ======================================================================================= a DJ's set to compare with
  console.log('-- comparing with a DJ\'s set');
  await page.setInputFiles('#setInput', path.join(setDir, 'DJ Example - Set.wav'));
  await page.waitForFunction(() => /^Measured “DJ Example - Set”[\s\S]*(side by side|compared with it)|Couldn't measure/.test(document.getElementById('aiText').textContent) && !window.__app.Sc.set, null, { timeout: 180000 });
  const ref = await app(page, () => window.__app.Sc.ref);
  check('a set from a WAV file: measured from its sound (about 3 songs in it)', /^Measured “DJ Example - Set”: about \d+ songs in [\d.]+ minutes\./.test(await text(page, 'aiText')) && ref && ref.songs >= 2 && ref.songs <= 4 && ref.ai === true, [await text(page, 'aiText'), ref && ref.songs]);
  check('…and your last mix with it: the message says the report puts them side by side', /Your last mix is measured the same way too: its report puts the two side by side/.test(await text(page, 'aiText')), await text(page, 'aiText'));
  check('…its stats: the music\'s length (the quiet intro and outro left out), tempo step, keys (8B → 9B → 10B all fit), vibe (the listening AI is on)', ref && near(ref.minutes, 3.3, 0.4) && ref.stats.tempoStep != null && ref.stats.keyMatch >= 50 && ref.stats.vibe != null, ref && Object.assign({ minutes: ref.minutes }, ref.stats));
  check('…kept, and named in the box', ((await kv(page, 'score:ref')) || {}).name === 'DJ Example - Set' && /Comparing with DJ Example - Set/.test(await text(page, 'cmpWith')) && !(await hidden(page, 'btnCmpOff')));
  await page.waitForFunction(() => window.__app.Sc.last && window.__app.Sc.last.cmp && window.__app.Sc.last.cmp.rows, null, { timeout: 30000 }).catch(() => {});
  const cmp = await app(page, () => window.__app.Sc.last.cmp);
  check('your last mix is measured the same way, for the side-by-side', cmp && cmp.rows && cmp.rows.length >= 8 && cmp.name === 'DJ Example - Set' && cmp.rows.every((r) => 'you' in r && 'them' in r), cmp && cmp.rows && cmp.rows.length);
  const repHtml = await app(page, () => window.__app.reportHTML(window.__app.Sc.last));
  check('…the report has "You and DJ Example - Set"', /You and DJ Example - Set/.test(repHtml) && /Songs every 10 minutes/.test(repHtml) && /Beat clarity in blends/.test(repHtml));
  if (shots) { fs.writeFileSync(path.join(shots, 'report_cmp.html'), repHtml); await shot(page, 'scorebox_cmp', '#scoreBox'); }
  if (fs.existsSync(path.join(setDir, 'DJ Example - Set.mp3'))) {
    await dismiss(page);
    await page.setInputFiles('#setInput', path.join(setDir, 'DJ Example - Set.mp3'));
    await page.waitForFunction(() => /^Measured “DJ Example - Set”[\s\S]*(side by side|compared with it)|Couldn't measure/.test(document.getElementById('aiText').textContent) && !window.__app.Sc.set, null, { timeout: 180000 });
    const ref3 = await app(page, () => window.__app.Sc.ref);
    check('a set from an MP3 file, decoded a piece at a time: the same songs found', /Measured/.test(await text(page, 'aiText')) && ref3 && Math.abs(ref3.songs - ref.songs) <= 1 && near(ref3.minutes, ref.minutes, 0.15), [await text(page, 'aiText'), ref3 && ref3.songs, ref3 && ref3.minutes]);
  } else console.log('  (no MP3 encoder here: the MP3 set is skipped)');
  await page.click('#btnCmpOff');
  check('Stop comparing: forgotten', !(await app(page, () => window.__app.Sc.ref)) && !(await kv(page, 'score:ref')) && !(await text(page, 'cmpWith')));
  // a long mix: the report opens by itself
  await app(page, () => { const a = window.__app; a.pause(a.deck2); a.scoreRecStart(); a.seek(a.deck1, 30); a.setMix(a.deck1, 'fader', 1); a.play(a.deck1); });
  await page.waitForTimeout(9000);
  await app(page, () => window.__app.scoreRecStop({ name: 'Mix test long.wav', where: 'Music/Mixes/Mix test long.wav', mode: 'file', secs: 75, failed: null }));
  check('a recording of a minute or more: the report opens by itself', !(await hidden(page, 'scoreView')) && /Mix test long/.test(await page.evaluate(() => document.getElementById('svFrame').srcdoc)));
  check('…a mix with no blend says so instead of a score', /There was no blend to score/.test(await page.evaluate(() => document.getElementById('svFrame').srcdoc)) && (await app(page, () => window.__app.Sc.last.total)) === null);
  await page.click('#svClose');
  await app(page, () => window.__app.pause(window.__app.deck1));

  check('no page errors so far', errs.length === 0, errs);
  await ctx.close();

  // ======================================================================================= a damaged download; Brave
  console.log('-- a damaged download, and Brave');
  ({ ctx, page, errs } = await open({ sha: '0'.repeat(64) }));
  await page.click('#listenAI');
  await page.click('#aiGo');
  await page.waitForFunction(() => document.getElementById('aiBar').classList.contains('err'), null, { timeout: 20000 }).catch(() => {});
  check('a damaged download isn\'t used: it says so, with Try again', /came out damaged, so it was not used/.test(await text(page, 'aiText')) && !(await hidden(page, 'aiRetry')) && !(await page.evaluate(() => document.getElementById('listenAI').checked)), await text(page, 'aiText'));
  await ctx.close();
  ({ ctx, page, errs } = await open({ brave: true }));
  await page.setInputFiles('#dirInput', songsDir); // (Brave: no folder picker; the folder comes in as files)
  await ready(page, SONGS.length);
  await start(page);
  await load(page, 1, /Alpha/); await load(page, 2, /Bravo/);
  await measured(page, 1); await measured(page, 2);
  await page.click('#btnRec');
  await page.waitForFunction(() => window.__app.Rec.on && window.__app.Rec.mode === 'download', null, { timeout: 5000 });
  await app(page, () => { const a = window.__app; a.setMix(a.deck2, 'low', 0); a.play(a.deck1); });
  await page.waitForTimeout(1500);
  await app(page, () => { const a = window.__app; a.toggleSync(a.deck2); a.play(a.deck2); });
  await page.waitForTimeout(5000);
  await mixer(page, 1, 'fader', 0);
  await page.waitForTimeout(2500);
  const names = [];
  page.on('download', (d) => names.push(d.suggestedFilename()));
  await page.click('#btnRec');
  await page.waitForFunction(() => window.__app.Sc.last && !window.__app.Rec.stopping, null, { timeout: 10000 });
  await page.waitForTimeout(1500);
  check('Brave: the mix and its report both download', names.some((n) => /\.wav$/.test(n)) && names.some((n) => / - DJ score\.html$/.test(n)), names);
  check('Brave: the report says where it went', (await app(page, () => window.__app.Sc.last.saved)) === 'your Downloads folder');
  check('Brave: no page errors', errs.length === 0, errs);
  await ctx.close();

  await browser.close();
  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
