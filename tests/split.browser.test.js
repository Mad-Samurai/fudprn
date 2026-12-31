// End-to-end test of song splitting (step 5) in real headless Chrome: the library's Split buttons, the AI model download,
// the background worker with ONNX Runtime Web, the saved parts, and the parts on the decks with a simulated DDJ-FLX4.
// A tiny stand-in model (tests/mock-model.js) replaces the real 172 MB one; ONNX Runtime Web comes from node_modules,
// served by a small local web server in place of the internet.
// Usage: node tests/split.browser.test.js index.html [output folder]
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

// ---------- test songs: steady tones so loudness can be compared, written as 16-bit WAV
const songsDir = path.join(out, 'split', 'Music');
fs.mkdirSync(songsDir, { recursive: true });
function wav(secs, f1, f2) {
  const sr = 44100, n = Math.round(sr * secs), b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  let seed = 5;
  for (let i = 0; i < n; i++) {
    const t = i / sr, r = ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
    const l = 0.25 * Math.sin(2 * Math.PI * f1 * t) + 0.15 * Math.sin(2 * Math.PI * 55 * t) + 0.01 * r;
    const rr = 0.2 * Math.sin(2 * Math.PI * f2 * t + 1) + 0.15 * Math.sin(2 * Math.PI * 55 * t) + 0.01 * r;
    b.writeInt16LE(Math.round(l * 32767), 44 + i * 4); b.writeInt16LE(Math.round(rr * 32767), 46 + i * 4);
  }
  return b;
}
const SONGS = { 'Split Me.wav': wav(20, 220, 330), 'Second.wav': wav(60, 247, 370), 'Third.wav': wav(14, 196, 294) }; // Second is long, to cancel part way
for (const [n, b] of Object.entries(SONGS)) fs.writeFileSync(path.join(songsDir, n), b);
const modelFile = path.join(out, 'split', 'mock_htdemucs.onnx');
fs.writeFileSync(modelFile, mockModel());
const MOCK_SHA = require('crypto').createHash('sha256').update(mockModel()).digest('hex');
const junkFile = path.join(out, 'split', 'not_a_model.onnx');
fs.writeFileSync(junkFile, Buffer.alloc(5000, 7));

// ---------- a local stand-in for jsDelivr (ONNX Runtime Web) and Hugging Face (the model), with CORS like the real ones
const ortDist = path.dirname(require.resolve('onnxruntime-web')); // its dist folder
const served = [];
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  served.push(u);
  const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.wav': 'audio/wav' };
  let f = null;
  if (u.startsWith('/ort/')) f = path.join(ortDist, path.basename(u));
  else if (u === '/model/htdemucs_embedded.onnx') f = modelFile;
  else if (u.startsWith('/songs/')) f = path.join(songsDir, path.basename(u));
  if (!f || !fs.existsSync(f)) { res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); res.end('not found'); return; }
  const body = fs.readFileSync(f);
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Content-Length': body.length, 'Access-Control-Allow-Origin': '*' });
  res.end(body);
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const launch = (extra) => chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required', '--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-component-update'].concat(extra || [])
  });
  const browser = await launch();
  async function open(opts) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addInitScript(FAKES);
    if (opts.brave) await ctx.addInitScript(BRAVE);
    await ctx.addInitScript(`window.FUD_ORT_BASE = '${base}/ort/'; window.FUD_MODEL_URL = '${base}${opts.model || '/model/htdemucs_embedded.onnx'}'; window.FUD_MODEL_SHA256 = '${opts.sha || MOCK_SHA}';`);
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await page.goto(url);
    await page.waitForTimeout(500);
    return { ctx, page, errs };
  }
  // Fills a pretend music folder with the test songs and opens it the way Chrome would (a folder picker with handles).
  // With withMix, a recorded mix sits in Music/Mixes, where the app's REC button saves.
  const openFolder = (page, withMix) => page.evaluate(async ([b, withMix]) => {
    const dir = window.__fakeDir('Music');
    for (const n of ['Split Me.wav', 'Second.wav', 'Third.wav']) {
      const bytes = new Uint8Array(await (await fetch(`${b}/songs/${encodeURIComponent(n)}`)).arrayBuffer());
      const w = await (await dir.getFileHandle(n, { create: true })).createWritable(); await w.write(bytes); await w.close();
    }
    if (withMix) {
      const bytes = new Uint8Array(await (await fetch(`${b}/songs/Third.wav`)).arrayBuffer());
      const mixes = await dir.getDirectoryHandle('Mixes', { create: true });
      const w = await (await mixes.getFileHandle('Mix 2026-12-30 2100.wav', { create: true })).createWritable(); await w.write(bytes); await w.close();
    }
    window.__musicDir = dir;
    window.showDirectoryPicker = async () => dir;
    document.getElementById('btnFolder').click();
  }, [base, !!withMix]);
  const lib = (page) => page.evaluate(() => window.__app.Lib.items.map((i) => i.path).sort());
  const selectSong = (page, re) => page.evaluate((src) => { const r = new RegExp(src); const i = window.__app.Lib.view.findIndex((x) => r.test(x.path)); window.__app.select(i); return i; }, re.source);
  const fire = (page, ...b) => page.evaluate((bytes) => window.__fake.fire(...bytes), b);
  const has = (page, p) => page.evaluate((x) => window.__app.Split.have.has(x), p);
  const text = (page, id) => page.evaluate((x) => document.getElementById(x).textContent, id);
  const hidden = (page, id) => page.evaluate((x) => document.getElementById(x).hidden, id);
  // a record from the app's IndexedDB store (Blobs come back as their size)
  const idb = (page, store, key) => page.evaluate(([st, k]) => new Promise((r) => {
    const q = indexedDB.open('fudprn-dj');
    q.onsuccess = () => { const g = q.result.transaction(st).objectStore(st).get(k); g.onsuccess = () => { const v = g.result; r(v ? Object.assign({}, v, { blob: undefined, files: undefined, size: v.blob ? v.blob.size : v.size }) : null); }; };
  }), [store, key]);
  const lastLed = (page, st, note) => page.evaluate(([s, n]) => { const m = window.__fake.output.sent.filter((x) => x[0] === s && x[1] === n); return m.length ? m[m.length - 1][2] : null; }, [st, note]);
  // Decodes a song and its saved parts at 44.1 kHz and compares each part with its expected share of the song.
  // (the parts are read from the pretend music folder, Music/Stems/<song>/). The stand-in model makes vocals = the song and
  // melody = half of it; Clean vocals (on unless switched off) moves half of those vocals into the melody.
  const CLEANED = { vocals: 0.5, drums: 0.5, bass: 0.5, melody: 1 }, RAW = { vocals: 1, drums: 0.5, bass: 0.5, melody: 0.5 };
  const compareParts = (page, song, want = CLEANED) => page.evaluate(async ({ song, b, want }) => {
    const dec = async (bytes) => new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes);
    const orig = await dec(await (await fetch(`${b}/songs/${encodeURIComponent(song + '.wav')}`)).arrayBuffer());
    const res = {};
    for (const part of Object.keys(want)) {
      const f = window.__files[`Music/Stems/${song}/${part}.flac`];
      if (!f) { res[part] = null; continue; }
      const buf = await dec(f.bytes.slice(0, f.size).buffer);
      let e = 0, s2 = 0, o2 = 0;
      for (let c = 0; c < 2; c++) {
        const x = orig.getChannelData(c), y = buf.getChannelData(c);
        for (let i = 4096; i < x.length - 4096; i++) { e = Math.max(e, Math.abs(y[i] - want[part] * x[i])); s2 += y[i] * y[i]; o2 += x[i] * x[i]; }
      }
      res[part] = { len: buf.length, songLen: orig.length, sr: buf.sampleRate, maxErr: +e.toFixed(5), level: +Math.sqrt(s2 / o2).toFixed(4), want: want[part] };
    }
    return res;
  }, { song, b: base, want });

  // ======================================================================================= Chrome: folder with file saving
  console.log('-- Chrome, music folder the app can save into');
  let { ctx, page, errs } = await open({});
  check('page loaded without errors', errs.length === 0, errs);
  check('header says step 8', /step 8/.test(await page.textContent('h1')), await page.textContent('h1'));
  check('both decks have a PARTS row, switched off until a song is split', await page.evaluate(() => [1, 2].every((n) => document.getElementById(`part${n}_0`).disabled && document.getElementById(`pAll${n}`).disabled)));
  await openFolder(page, true);
  await page.waitForFunction(() => window.__app.Lib.items.length === 4, null, { timeout: 15000 });
  await page.mouse.click(700, 140);
  await page.waitForFunction(() => window.__app.A.ctx && window.__app.A.ctx.state === 'running', null, { timeout: 5000 });

  // ---- first split: the app offers the one-time download first
  await selectSong(page, /Split Me/);
  await page.click('#btnSplit');
  await page.waitForFunction(() => !document.getElementById('splitBar').hidden, null, { timeout: 5000 });
  check('first Split asks before the one-time 172 MB download', /172 MB/.test(await text(page, 'splitText')) && !(await hidden(page, 'splitGo')) && !(await hidden(page, 'splitFile')), await text(page, 'splitText'));
  check('nothing downloaded before saying yes', !served.some((u) => u.startsWith('/model/')));
  const seen = { chip: false, pct: false, bar: '', led: [] };
  const watch = setInterval(async () => {
    try {
      const v = await page.evaluate(() => ({ chip: !document.getElementById('splitChip').hidden, bar: document.getElementById('splitText').textContent, badge: [...document.querySelectorAll('.row .pbadge')].map((b) => b.textContent).join(' ') }));
      if (v.chip) seen.chip = true;
      if (/✂ \d+%/.test(v.badge)) seen.pct = true;
      if (/Splitting “Split Me”/.test(v.bar)) seen.bar = v.bar;
    } catch (e) { /* page busy */ }
  }, 150);
  const t0 = Date.now();
  await page.click('#splitGo');
  await page.waitForFunction(() => window.__app.Split.have.has('Split Me.wav'), null, { timeout: 180000 });
  await page.waitForFunction(() => !window.__app.Split.running, null, { timeout: 60000 }); // (then it looks at timing the words)
  clearInterval(watch);
  console.log(`  info first split (download, start-up and a 20 s song) took ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  check('split shows progress: header chip, row percentage and the split bar', seen.chip && seen.pct && /Splitting “Split Me”.*%/.test(seen.bar), seen);
  check('says it splits on the processor when there is no graphics card', /processor/.test(seen.bar) && (await page.evaluate(() => window.__app.Split.backend)) === 'cpu', seen.bar);
  check('model downloaded once, ONNX Runtime Web loaded from its site', served.filter((u) => u === '/model/htdemucs_embedded.onnx').length === 1 && served.includes('/ort/ort.min.js') && served.some((u) => /ort-wasm.*\.wasm$/.test(u)), served);
  check('the model is kept in the browser for next time', await idb(page, 'models', 'htdemucs').then((m) => m && m.size === mockModel().length), await idb(page, 'models', 'htdemucs'));
  const stemFiles = await page.evaluate(() => Object.keys(window.__files).filter((k) => k.startsWith('Music/Stems/')).sort());
  check('four FLAC parts and parts.json saved in Music/Stems/Split Me/', JSON.stringify(stemFiles) === JSON.stringify(['bass', 'drums', 'melody', 'parts.json', 'vocals'].map((x) => `Music/Stems/Split Me/${x}${x.includes('.') ? '' : '.flac'}`).sort()), stemFiles);
  const info = await page.evaluate(() => { const f = window.__files['Music/Stems/Split Me/parts.json']; return JSON.parse(new TextDecoder().decode(f.bytes.slice(0, f.size))); });
  check('parts.json names the song, its size and the model, and that the vocals were cleaned', info.song === 'Split Me.wav' && info.size === SONGS['Split Me.wav'].length && /HTDemucs/.test(info.model) && info.parts.length === 4 && info.vocalCleanup === 2, info);
  check('the split bar says where the parts went', /Done: 1 song split/.test(await text(page, 'splitText')) && /“Music” folder, under Stems/.test(await text(page, 'splitText')), await text(page, 'splitText'));
  check('then asks before the speech AI download that times the words (step 6), with Not now', /speech AI.*one-time \d+ MB download/.test(await text(page, 'splitText')) && !(await hidden(page, 'lyrGo')) && /Not now/.test(await text(page, 'splitClose')), await text(page, 'splitText'));
  await page.click('#splitClose');
  check('library row shows the song has parts', await page.evaluate(() => [...document.querySelectorAll('.row')].some((r) => /Split Me/.test(r.textContent) && /✂ parts/.test(r.textContent))));
  const cmp = await compareParts(page, 'Split Me');
  console.log('  info parts vs song', JSON.stringify(cmp));
  check('each part is the full length at 44.1 kHz', Object.values(cmp).every((r) => r && r.len === r.songLen && r.sr === 44100), cmp);
  check('each part has its expected share of the song (stand-in model, vocals cleaned: vocals 0.5, melody 1, drums and bass 0.5)', Object.values(cmp).every((r) => r.maxErr < 4e-3 && near(r.level, r.want, 0.01)), cmp);

  // ---- rescanning leaves the Stems folder out of the library
  await page.click('#btnRescan');
  await page.waitForTimeout(800);
  check('Rescan: split parts are not listed as songs', JSON.stringify(await lib(page)) === JSON.stringify(['Mixes/Mix 2026-12-30 2100.wav', 'Second.wav', 'Split Me.wav', 'Third.wav']), await lib(page));
  check('Rescan: the song still shows it has parts', await has(page, 'Split Me.wav'));

  // ---- parts on deck 1
  await selectSong(page, /Split Me/);
  await fire(page, 0x96, 0x46, 0x7F); await fire(page, 0x96, 0x46, 0x00);
  await page.waitForFunction(() => window.__app.deck1.parts && window.__app.deck1.parts.ready, null, { timeout: 20000 });
  check('deck 1: parts open with the song, all on', await page.evaluate(() => JSON.stringify(window.__app.deck1.parts.on) === '[true,true,true,true]'));
  check('deck 1: part buttons switch on, ✂ Split hidden', await page.evaluate(() => !document.getElementById('part1_0').disabled && document.getElementById('part1_0').classList.contains('on') && document.getElementById('pSplit1').hidden && document.getElementById('pAll1').classList.contains('on')));
  await page.waitForTimeout(500);
  check('deck 1 KEYBOARD pad lights: parts 1-4 on, ALL (pad 8) on', (await lastLed(page, 0x97, 0x40)) === 0x7F && (await lastLed(page, 0x97, 0x43)) === 0x7F && (await lastLed(page, 0x97, 0x47)) === 0x7F && (await lastLed(page, 0x97, 0x44)) === 0);
  const on1 = () => page.evaluate(() => JSON.stringify(window.__app.deck1.parts.on));
  await fire(page, 0x97, 0x40, 0x7F); await fire(page, 0x97, 0x40, 0x00);
  check('KEYBOARD pad 1 switches the vocals off', (await on1()) === '[false,true,true,true]', await on1());
  await page.waitForTimeout(100);
  check('pad lights follow: vocals off, INSTRUMENTAL (pad 6) lit', (await lastLed(page, 0x97, 0x40)) === 0 && (await lastLed(page, 0x97, 0x45)) === 0x7F && (await lastLed(page, 0x98, 0x40)) === 0);
  check('screen follows: Vocals off, Instrumental lit', await page.evaluate(() => !document.getElementById('part1_0').classList.contains('on') && document.getElementById('pInst1').classList.contains('on')));
  await fire(page, 0x90, 0x3F, 0x7F); await fire(page, 0x98, 0x41, 0x7F); await fire(page, 0x98, 0x41, 0x00); await fire(page, 0x90, 0x3F, 0x00);
  check('SHIFT + pad 2 plays only the drums', (await on1()) === '[false,true,false,false]', await on1());
  check('…and says how to add a part instead', /Only the drums \(SHIFT \+ pad\)\. To add or take away a part, tap its pad without SHIFT/.test(await text(page, 'toast')), await text(page, 'toast'));
  // SHIFT still held from SHIFT + HOT CUE (which switched the pads to KEYBOARD): the pads add and take away parts
  await fire(page, 0x90, 0x3F, 0x7F); await fire(page, 0x90, 0x69, 0x7F); await fire(page, 0x90, 0x69, 0x00);
  await fire(page, 0x98, 0x40, 0x7F); await fire(page, 0x98, 0x40, 0x00);
  check('SHIFT still held from SHIFT + HOT CUE: pad 1 adds the vocals to the drums', (await on1()) === '[true,true,false,false]', await on1());
  await fire(page, 0x90, 0x3F, 0x00);
  // the SHIFT button decides, not the way the pad comes in: a "shifted" pad with SHIFT let go adds its part
  await fire(page, 0x98, 0x42, 0x7F); await fire(page, 0x98, 0x42, 0x00);
  check('with SHIFT let go, pad 3 adds the bass, whichever way the controller sends it', (await on1()) === '[true,true,true,false]', await on1());
  await fire(page, 0x97, 0x41, 0x7F); await fire(page, 0x97, 0x41, 0x00);
  check('pad 2 takes the drums away again', (await on1()) === '[true,false,true,false]', await on1());
  await fire(page, 0x97, 0x46, 0x7F);
  check('pad 7: drums and bass', (await on1()) === '[false,true,true,false]', await on1());
  await fire(page, 0x97, 0x44, 0x7F);
  check('pad 5: acapella (vocals only)', (await on1()) === '[true,false,false,false]', await on1());
  await fire(page, 0x97, 0x47, 0x7F);
  check('pad 8: the whole song again', (await on1()) === '[true,true,true,true]', await on1());
  await page.click('#pInst1');
  check('Instrumental button', (await on1()) === '[false,true,true,true]', await on1());
  await page.click('#part1_2', { modifiers: ['Shift'] });
  check('Shift-click Bass: only the bass', (await on1()) === '[false,false,true,false]', await on1());
  await page.click('#pAll1');

  // ---- what you hear: measure the deck player's output while switching parts (stand-in parts: vocals = song, others = half)
  const lv = await page.evaluate(async () => {
    const app = window.__app, d = app.deck1, an = app.A.ctx.createAnalyser();
    an.fftSize = 32768; d.node.connect(an);
    const buf = new Float32Array(an.fftSize);
    const rms = async () => { await new Promise((r) => setTimeout(r, 900)); an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; return Math.sqrt(s / buf.length); };
    document.getElementById('play1').click();
    const all = await rms();
    app.setParts(d, app.PRESETS.instrumental); const inst = await rms();
    app.setParts(d, [false, true, false, false]); const drums = await rms();
    app.setParts(d, app.PRESETS.acapella); const voc = await rms();
    app.setParts(d, [false, false, false, false]); const none = await rms();
    app.setParts(d, app.PRESETS.all); const back = await rms();
    document.getElementById('play1').click();
    d.node.disconnect(an);
    return { all, inst: inst / all, drums: drums / all, voc: voc / all, none: none / all, back: back / all };
  });
  console.log('  info deck 1 loudness with parts', JSON.stringify(lv));
  check('playing: instrumental = drums + bass + melody (2 x the song with the stand-in parts)', lv.all > 0.05 && near(lv.inst, 2, 0.1), lv);
  check('playing: drums only = 0.5 x, vocals only = 0.5 x, nothing = silence, all = the song', near(lv.drums, 0.5, 0.04) && near(lv.voc, 0.5, 0.04) && lv.none < 0.01 && near(lv.back, 1, 0.05), lv);

  // ---- the player's maths, rendered offline: parts mix sample-exact, changes fade without clicks, key lock works with parts
  const off = await page.evaluate(async () => {
    const app = window.__app, sr = 48000, n = sr * 2;
    const L = new Float32Array(n), R = new Float32Array(n), P = [];
    for (let i = 0; i < n; i++) { L[i] = 0.3 * Math.sin(2 * Math.PI * 300 * i / sr); R[i] = 0.3 * Math.sin(2 * Math.PI * 450 * i / sr); }
    const amps = [0.1, 0.2, 0.3, 0.4], freqs = [500, 700, 900, 1100];
    for (let k = 0; k < 4; k++) for (let c = 0; c < 2; c++) { const q = new Int16Array(n); for (let i = 0; i < n; i++) q[i] = Math.round(32768 * amps[k] * Math.sin(2 * Math.PI * (freqs[k] + c * 50) * i / sr)); P.push(q); }
    const run = async (opts, secs, after) => {
      const c = new OfflineAudioContext(2, Math.round(sr * secs), sr);
      await c.audioWorklet.addModule(app.srcURL('src-worklet'));
      const node = new AudioWorkletNode(c, 'deck-player', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: Object.assign({ L, R, P: P.map((a) => a.slice()), play: true, rate: 1 }, opts) });
      node.connect(c.destination);
      if (after) after(c, node);
      const b = await c.startRendering();
      return [b.getChannelData(0), b.getChannelData(1)];
    };
    // the player has an 8 Hz DC blocker, so compare after it has settled, against the same filter applied to the expected sum
    const dcb = (x) => { const a = Math.exp(-2 * Math.PI * 8 / sr), y = new Float32Array(x.length); let px = 0, py = 0; for (let i = 0; i < x.length; i++) { py = x[i] - px + a * py; px = x[i]; y[i] = py; } return y; };
    const expect = (on, c) => { const e = new Float32Array(Math.round(sr * 0.5)); for (let i = 0; i < e.length; i++) { let v = 0; for (let k = 0; k < 4; k++) if (on[k]) v += P[2 * k + c][i] / 32768; e[i] = v; } return dcb(e); };
    const errOf = (y, e) => { let m = 0; for (let i = Math.round(0.25 * sr); i < e.length; i++) m = Math.max(m, Math.abs(y[i] - e[i])); return m; };
    const mixes = {};
    for (const on of [[true, false, true, false], [false, true, true, true], [false, false, false, true]]) {
      const [yl, yr] = await run({ on }, 0.5);
      mixes[on.map(Number).join('')] = Math.max(errOf(yl, expect(on, 0)), errOf(yr, expect(on, 1)));
    }
    const [allL] = await run({ on: [true, true, true, true] }, 0.5);
    const song = dcb(L.subarray(0, Math.round(sr * 0.5)));
    const allErr = errOf(allL, song);
    // switch the vocals off half way: no click, and the new mix within 60 ms
    const [sw] = await run({ on: [true, true, true, true] }, 1.0, (c, node) => c.suspend(0.5).then(() => { node.port.postMessage({ type: 'partOn', on: [false, true, true, true] }); c.resume(); }));
    let step = 0; for (let i = Math.round(0.45 * sr); i < Math.round(0.7 * sr); i++) step = Math.max(step, Math.abs(sw[i] - sw[i - 1]));
    // the steepest the two sounds get by themselves; a click would jump far past it
    let nat = 0; for (let i = 1; i < sr; i++) { let a = 0, b = 0; for (let k = 1; k < 4; k++) { a += P[2 * k][i] / 32768; b += P[2 * k][i - 1] / 32768; } nat = Math.max(nat, Math.abs(a - b), Math.abs(L[i] - L[i - 1])); }
    const exp2 = new Float32Array(sr); for (let i = 0; i < sr; i++) { let v = 0; for (let k = 1; k < 4; k++) v += P[2 * k][i] / 32768; exp2[i] = v; }
    const e2 = dcb(exp2); let late = 0; for (let i = Math.round(0.56 * sr); i < sr; i++) late = Math.max(late, Math.abs(sw[i] - e2[i]));
    // key lock at +10% with only the drums: still the drums' 700 Hz tone, at the drums' level
    const [kl] = await run({ on: [false, true, false, false], rate: 1.1, keylock: true }, 1.0);
    let z = 0, s2 = 0; for (let i = Math.round(0.3 * sr); i < sr; i++) { if (kl[i - 1] <= 0 && kl[i] > 0) z++; s2 += kl[i] * kl[i]; }
    let nan = false; for (const y of [sw, kl]) for (let i = 0; i < y.length; i++) if (!isFinite(y[i])) nan = true;
    return { mixes, allErr, step, nat, late, klHz: z / 0.7, klRms: Math.sqrt(s2 / (0.7 * sr)), nan };
  });
  console.log('  info player maths', JSON.stringify(off));
  check('player: any mix of parts is exactly those parts added up', Object.values(off.mixes).every((e) => e < 1e-4), off.mixes);
  check('player: all parts on plays the original song', off.allErr < 1e-5, off.allErr);
  check('player: switching a part off fades in about 20 ms (no click), then plays the new mix', off.step < off.nat * 1.15 + 0.005 && off.late < 1e-3, { step: off.step, nat: off.nat, late: off.late });
  check('player: key lock keeps the pitch with parts (700 Hz drums at +10%)', near(off.klHz, 700, 12) && near(off.klRms, 0.2 / Math.SQRT2, 0.03) && !off.nan, { hz: off.klHz, rms: off.klRms });

  // ---- deck 2: a song that isn't split yet
  await selectSong(page, /Second/);
  await fire(page, 0x96, 0x47, 0x7F); await fire(page, 0x96, 0x47, 0x00);
  await page.waitForFunction(() => window.__app.deck2.track && /Second/.test(window.__app.deck2.track.path) && !window.__app.deck2.parts.loading, null, { timeout: 15000 });
  check('deck 2: not split yet, so its ✂ Split button shows', await page.evaluate(() => !document.getElementById('pSplit2').hidden && document.getElementById('part2_0').disabled && /Not split yet/.test(document.getElementById('pNote2').textContent)));
  await fire(page, 0x99, 0x40, 0x7F);
  check('deck 2: a KEYBOARD pad explains how to split the song', /isn't split yet.*✂ Split on deck 2/.test(await text(page, 'toast')), await text(page, 'toast'));

  // ---- Split all, then Cancel part way
  page.evaluate(() => { window.__fake.output.sent.length = 0; });
  await page.click('#btnSplitAll');
  check('Split all queues the two songs that are not split, leaving out recorded mixes', /2 songs waiting/.test(await text(page, 'toast')) && !(await page.evaluate(() => window.__app.Split.queue.some((it) => /Mixes/.test(it.path)))), await text(page, 'toast'));
  await page.waitForFunction(() => { const s = window.__app.Split.status.get('Second.wav'); return s && s.st === 'splitting' && s.done >= 1; }, null, { timeout: 60000 });
  check('deck 2 shows its song splitting, with a percentage', /Splitting… \d+%/.test(await text(page, 'pNote2')), await text(page, 'pNote2'));
  await page.waitForTimeout(900);
  const blinks = await page.evaluate(() => window.__fake.output.sent.filter((m) => m[0] === 0x99 && m[1] === 0x40).map((m) => m[2]));
  check('deck 2 KEYBOARD pads 1-4 blink while its song splits', blinks.includes(0x7F) && blinks.includes(0), blinks);
  await page.click('#splitCancel');
  await page.waitForFunction(() => !window.__app.Split.running, null, { timeout: 30000 });
  check('Cancel stops splitting and empties the queue', (await page.evaluate(() => window.__app.Split.queue.length)) === 0 && !(await has(page, 'Third.wav')) && /stopped/.test(await text(page, 'splitText')), await text(page, 'splitText'));
  check('nothing half-finished is saved for a cancelled song', !(await page.evaluate(() => Object.keys(window.__files).some((k) => /Stems\/(Second|Third)\//.test(k)))));
  check('deck 2 is back to "not split yet"', await page.evaluate(() => !document.getElementById('pSplit2').hidden && /Not split yet/.test(document.getElementById('pNote2').textContent)));

  // ---- the deck's own ✂ Split button, and the parts arrive on the deck that has the song
  await page.click('#pSplit2');
  await page.waitForFunction(() => window.__app.deck2.parts.ready, null, { timeout: 90000 });
  check('✂ Split on deck 2: the parts switch on by themselves when done', await page.evaluate(() => !document.getElementById('part2_1').disabled && document.getElementById('pSplit2').hidden));
  check('no second model download (it was kept)', served.filter((u) => u === '/model/htdemucs_embedded.onnx').length === 1);
  check('no errors in the Chrome run', errs.length === 0, errs);
  await page.screenshot({ path: path.join(out, 'split-chrome.png') });
  await ctx.close();

  // ======================================================================================= Brave: no file saving
  console.log('-- Brave, file saving switched off: parts kept inside the app');
  ({ ctx, page, errs } = await open({ brave: true }));
  await page.setInputFiles('#dirInput', songsDir);
  await page.waitForFunction(() => window.__app.Lib.items.length === 3, null, { timeout: 15000 });
  await page.mouse.click(700, 140);
  await selectSong(page, /Split Me/);
  await page.click('#btnSplit');
  await page.waitForFunction(() => !document.getElementById('splitBar').hidden, null, { timeout: 5000 });
  await page.click('#splitGo');
  const bravePath = (await lib(page)).find((p) => /Split Me/.test(p));
  await page.waitForFunction((p) => window.__app.Split.have.has(p), bravePath, { timeout: 120000 });
  await page.waitForFunction(() => !window.__app.Split.running, null, { timeout: 60000 });
  check('Brave: split works and says the parts are kept inside the app', /kept inside the app/.test(await text(page, 'splitText')), await text(page, 'splitText'));
  const keys = await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('fudprn-dj'); q.onsuccess = () => { const g = q.result.transaction('parts').objectStore('parts').getAllKeys(); g.onsuccess = () => r(g.result); }; }));
  check('Brave: parts stored under the song and its size', keys.length === 1 && keys[0] === `${bravePath}|${SONGS['Split Me.wav'].length}`, keys);
  check('Brave: the kept parts say the vocals were cleaned', ((await idb(page, 'parts', keys[0])) || {}).vocalCleanup === 2, await idb(page, 'parts', keys[0]));
  check('Brave: no files written', (await page.evaluate(() => Object.keys(window.__files).length)) === 0);
  await page.reload();
  await page.waitForTimeout(500);
  await page.setInputFiles('#dirInput', songsDir);
  await page.waitForFunction((p) => window.__app.Lib.items.length === 3 && window.__app.Split.have.has(p), bravePath, { timeout: 15000 });
  check('Brave, after a reload: the library still knows the song is split', true);
  await page.mouse.click(700, 140);
  await page.waitForFunction(() => window.__app.A.ctx && window.__app.A.ctx.state === 'running', null, { timeout: 5000 });
  await selectSong(page, /Split Me/);
  await fire(page, 0x96, 0x46, 0x7F);
  await page.waitForFunction(() => window.__app.deck1.parts && window.__app.deck1.parts.ready, null, { timeout: 20000 });
  check('Brave: the kept parts open on the deck', await page.evaluate(() => !document.getElementById('part1_0').disabled));
  const brCmp = await page.evaluate(async (p) => {
    const it = window.__app.Lib.items.find((i) => i.path === p), files = await window.__app.findParts(it, it.file.size);
    return files ? Object.keys(files).sort() : null;
  }, bravePath);
  check('Brave: all four parts are there', JSON.stringify(brCmp) === '["bass","drums","melody","vocals"]', brCmp);
  check('no errors in the Brave run', errs.length === 0, errs);
  await ctx.close();

  // ======================================================================================= Clean vocals off, then on
  console.log('-- Split with Clean vocals off, then clean the vocals later (no AI)');
  ({ ctx, page, errs } = await open({}));
  await openFolder(page);
  await page.waitForFunction(() => window.__app.Lib.items.length === 3, null, { timeout: 15000 });
  await page.mouse.click(700, 140);
  await page.waitForFunction(() => window.__app.A.ctx && window.__app.A.ctx.state === 'running', null, { timeout: 5000 });
  check('Clean vocals is on to start with', await page.evaluate(() => document.getElementById('cleanVocals').checked && window.__app.settings.cleanVocals === true));
  await page.click('#cleanVocals');
  check('switching it off is remembered', await page.evaluate(() => !window.__app.settings.cleanVocals && JSON.parse(localStorage.getItem('fudprn.settings')).cleanVocals === false));
  await selectSong(page, /Third/);
  await page.click('#btnSplit');
  await page.waitForFunction(() => !document.getElementById('splitGo').hidden, null, { timeout: 5000 });
  await page.click('#splitGo');
  await page.waitForFunction(() => window.__app.Split.have.has('Third.wav') && !window.__app.Split.running, null, { timeout: 120000 });
  const rawInfo = await page.evaluate(() => { const f = window.__files['Music/Stems/Third/parts.json']; return JSON.parse(new TextDecoder().decode(f.bytes.slice(0, f.size))); });
  const rawCmp = await compareParts(page, 'Third', RAW);
  check('off: the vocals stay as the AI made them (vocals 1, melody 0.5)', rawInfo.vocalCleanup === 0 && Object.values(rawCmp).every((r) => r.maxErr < 3e-3 && near(r.level, r.want, 0.01)), { rawInfo, rawCmp });
  check('off: the song shows plain ✂ parts', /✂ parts/.test(await page.evaluate(() => [...document.querySelectorAll('.row')].find((r) => /Third/.test(r.textContent)).textContent)));
  await fire(page, 0x96, 0x46, 0x7F); await fire(page, 0x96, 0x46, 0x00);
  await page.waitForFunction(() => window.__app.deck1.parts && window.__app.deck1.parts.ready, null, { timeout: 20000 });
  await page.click('#cleanVocals');
  check('on again: it says the earlier split can be cleaned', /1 song was split before/.test(await text(page, 'toast')), await text(page, 'toast'));
  check('on again: the library marks the song ✂ raw vocals', /✂ raw vocals/.test(await page.evaluate(() => [...document.querySelectorAll('.row')].find((r) => /Third/.test(r.textContent)).textContent)));
  check('on again: deck 1 offers Clean vocals', await page.evaluate(() => !document.getElementById('pClean1').hidden && /not cleaned/.test(document.getElementById('pNote1').textContent)));
  const modelGets = served.filter((u) => u === '/model/htdemucs_embedded.onnx').length;
  await page.evaluate(() => window.__app.stopSplitter()); // cleaning must not need the AI model
  let sawCleaning = false;
  const w3 = setInterval(async () => { try { if (/Cleaning the vocals/.test(await page.evaluate(() => document.getElementById('splitText').textContent + document.getElementById('pNote1').textContent))) sawCleaning = true; } catch (e) { /* busy */ } }, 100);
  await page.click('#pClean1');
  await page.waitForFunction(() => window.__app.Split.clean.has('Third.wav') && !window.__app.Split.running, null, { timeout: 60000 });
  clearInterval(w3);
  check('Clean vocals on the deck cleans the song, without the AI model', !(await page.evaluate(() => window.__app.Split.ready)) && served.filter((u) => u === '/model/htdemucs_embedded.onnx').length === modelGets, { ready: await page.evaluate(() => !!window.__app.Split.ready) });
  check('it shows progress while cleaning', sawCleaning);
  const cleanInfo = await page.evaluate(() => { const f = window.__files['Music/Stems/Third/parts.json']; return JSON.parse(new TextDecoder().decode(f.bytes.slice(0, f.size))); });
  const cleanCmp = await compareParts(page, 'Third', CLEANED);
  check('the saved parts now have cleaner vocals (vocals 0.5, melody 1) and parts.json says so', cleanInfo.vocalCleanup === 2 && !!cleanInfo.cleaned && cleanInfo.song === 'Third.wav' && Object.values(cleanCmp).every((r) => r.maxErr < 4e-3 && near(r.level, r.want, 0.01)), { cleanInfo, cleanCmp });
  check('the deck picks up the cleaned parts, and the button goes away', await page.evaluate(() => window.__app.deck1.parts.ready && document.getElementById('pClean1').hidden && document.getElementById('pNote1').textContent === ''));
  check('the bar says it was cleaned', /1 song with cleaner vocals/.test(await text(page, 'splitText')), await text(page, 'splitText'));
  await page.evaluate(() => { window.__app.Split.have.clear(); window.__app.Split.clean.clear(); });
  await page.click('#btnRescan');
  await page.waitForFunction(() => window.__app.Split.have.has('Third.wav'), null, { timeout: 15000 });
  check('a rescan reads from parts.json that the vocals are cleaned', await page.evaluate(() => window.__app.Split.clean.has('Third.wav') && !window.__app.needsClean(window.__app.Lib.items.find((i) => i.path === 'Third.wav'))));
  check('no errors in the Clean vocals run', errs.length === 0, errs);
  await ctx.close();

  // ======================================================================================= a damaged download
  console.log('-- A download that does not match the model\'s SHA-256');
  ({ ctx, page, errs } = await open({ sha: '0'.repeat(64) }));
  await openFolder(page);
  await page.waitForFunction(() => window.__app.Lib.items.length === 3, null, { timeout: 15000 });
  await selectSong(page, /Third/);
  await page.click('#btnSplit');
  await page.waitForFunction(() => !document.getElementById('splitGo').hidden, null, { timeout: 5000 });
  await page.click('#splitGo');
  await page.waitForFunction(() => /came out damaged/.test(document.getElementById('splitText').textContent), null, { timeout: 30000 });
  check('a damaged download is refused and not kept', (await idb(page, 'models', 'htdemucs')) === null && !(await has(page, 'Third.wav')), await text(page, 'splitText'));
  check('no errors in the damaged-download run', errs.length === 0, errs);
  await ctx.close();

  // ======================================================================================= no internet for the model
  console.log('-- The model download fails, then the model file is chosen by hand');
  ({ ctx, page, errs } = await open({ model: '/model/missing.onnx' }));
  await openFolder(page);
  await page.waitForFunction(() => window.__app.Lib.items.length === 3, null, { timeout: 15000 });
  await selectSong(page, /Third/);
  await page.click('#btnSplit');
  await page.waitForFunction(() => !document.getElementById('splitGo').hidden, null, { timeout: 5000 });
  await page.click('#splitGo');
  await page.waitForFunction(() => /Couldn't download/.test(document.getElementById('splitText').textContent), null, { timeout: 30000 });
  check('a failed download says so, and offers Try again and Choose the model file', !(await hidden(page, 'splitRetry')) && !(await hidden(page, 'splitFile')) && /error 404/.test(await text(page, 'splitText')), await text(page, 'splitText'));
  check('the song is not left waiting', (await page.evaluate(() => window.__app.Split.status.size)) === 0);
  await page.setInputFiles('#modelInput', junkFile);
  await page.waitForFunction(() => /didn't work/.test(document.getElementById('splitText').textContent), null, { timeout: 60000 });
  check('a file that is not the model is refused, and not kept', (await idb(page, 'models', 'htdemucs')) === null && !(await hidden(page, 'splitFile')), await text(page, 'splitText'));
  await page.setInputFiles('#modelInput', modelFile);
  await page.waitForFunction(() => window.__app.Split.have.has('Third.wav'), null, { timeout: 120000 });
  check('choosing the model file by hand splits the song', await page.evaluate(() => !!window.__files['Music/Stems/Third/vocals.flac']));
  check('no errors in the no-internet run', errs.filter((e) => !/404|Failed to load resource/.test(e)).length === 0, errs);
  await ctx.close();
  await browser.close();

  // ======================================================================================= a graphics card (software WebGPU)
  console.log('-- With a graphics card (Chrome\'s software WebGPU)');
  const gpuBrowser = await launch(['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader']);
  {
    const c2 = await gpuBrowser.newContext({ viewport: { width: 1366, height: 900 } });
    await c2.addInitScript(FAKES);
    await c2.addInitScript(`window.FUD_ORT_BASE = '${base}/ort/'; window.FUD_MODEL_URL = '${base}/model/htdemucs_embedded.onnx';`);
    const p2 = await c2.newPage();
    const e2 = [];
    p2.on('pageerror', (e) => e2.push(String(e)));
    await p2.goto(url);
    await p2.waitForTimeout(500);
    const gpuOk = await p2.evaluate(async () => !!(navigator.gpu && await navigator.gpu.requestAdapter()));
    if (!gpuOk) console.log('  info no software WebGPU in this Chrome: skipping the graphics-card run');
    else {
      await openFolder(p2);
      await p2.waitForFunction(() => window.__app.Lib.items.length === 3, null, { timeout: 15000 });
      await selectSong(p2, /Split Me/);
      await p2.click('#btnSplit');
      await p2.waitForFunction(() => !document.getElementById('splitGo').hidden, null, { timeout: 5000 });
      let bar = '';
      const w2 = setInterval(async () => { try { const t = await p2.evaluate(() => document.getElementById('splitText').textContent); if (/Splitting “/.test(t)) bar = t; } catch (e) { /* busy */ } }, 200);
      await p2.click('#splitGo');
      await p2.waitForFunction(() => window.__app.Split.have.has('Split Me.wav'), null, { timeout: 240000 });
      clearInterval(w2);
      check('graphics card: splits on it, and says so', (await p2.evaluate(() => window.__app.Split.backend)) === 'gpu' && /graphics card/.test(bar), bar);
      const g = await compareParts(p2, 'Split Me');
      check('graphics card: the parts come out the same', Object.values(g).every((r) => r && r.maxErr < 4e-3 && near(r.level, r.want, 0.01) && r.len === r.songLen), g);
      check('no errors in the graphics-card run', e2.length === 0, e2);
    }
    await c2.close();
  }
  await gpuBrowser.close();
  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
