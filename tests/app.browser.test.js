// End-to-end test of the app (index.html) in real headless Chrome with a simulated DDJ-FLX4 and generated test songs.
// Usage: node tests/app.browser.test.js index.html <test songs folder> [screenshot folder]
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const file = process.argv[2], music = process.argv[3], shots = process.argv[4] || 'test-output'; // screenshots stay out of the project folder
fs.mkdirSync(shots, { recursive: true });
const url = 'file://' + path.resolve(file);
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};
const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;

const FAKES = () => {
  const input = { id: 'in1', name: 'DDJ-FLX4', onmidimessage: null };
  const output = { id: 'out1', name: 'DDJ-FLX4', sent: [], send(d) { this.sent.push(Array.from(d)); } };
  const make = (sysex) => ({ inputs: new Map([['in1', input]]), outputs: new Map([['out1', output]]), onstatechange: null, sysexEnabled: !!sysex });
  window.__fake = { input, output, ts: 1000, fire(...b) { this.ts += 5; input.onmidimessage({ data: new Uint8Array(b), timeStamp: this.ts }); } };
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: async (o) => make(o && o.sysex), configurable: true });
  // A pretend file system: files written through the save picker or a folder handle land in window.__files.
  window.__files = {};
  const makeWriter = (path) => {
    let data = new Uint8Array(0), at = 0;
    const put = (bytes, pos) => {
      const need = pos + bytes.length;
      if (need > data.length) { const n = new Uint8Array(Math.max(need, data.length * 2)); n.set(data); data = n; }
      data.set(bytes, pos);
      window.__files[path] = { bytes: data, size: Math.max((window.__files[path] && window.__files[path].size) || 0, need), closed: false };
    };
    const toBytes = (d) => (d instanceof ArrayBuffer ? new Uint8Array(d) : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new TextEncoder().encode(String(d)));
    return {
      async write(d) {
        if (d && d.type === 'write') { put(toBytes(d.data), d.position != null ? d.position : at); if (d.position == null) at += toBytes(d.data).length; return; }
        const b = toBytes(d); put(b, at); at += b.length;
      },
      async close() { window.__files[path].closed = true; },
      async abort() { delete window.__files[path]; }
    };
  };
  const fileHandle = (path, name) => ({ kind: 'file', name, createWritable: async () => makeWriter(path), getFile: async () => { const f = window.__files[path]; return new File([f.bytes.slice(0, f.size)], name); } });
  window.__pickerCalls = 0;
  window.showSaveFilePicker = async (o) => {
    window.__pickerCalls++;
    if (window.__pickerRefuseOnce) { window.__pickerRefuseOnce = false; throw new DOMException('Must be handling a user gesture to show a file picker.', 'SecurityError'); }
    if (navigator.userActivation && !navigator.userActivation.isActive) throw new DOMException('Must be handling a user gesture to show a file picker.', 'SecurityError');
    return fileHandle('picked/' + o.suggestedName, o.suggestedName);
  };
  window.__fakeDir = (name, opt) => {
    const files = new Map(), dirs = new Map(), deny = !!(opt && opt.deny);
    const dir = {
      kind: 'directory', name,
      queryPermission: async () => (deny ? 'prompt' : 'granted'), requestPermission: async () => (deny ? 'denied' : 'granted'),
      async getDirectoryHandle(n, o) { if (!dirs.has(n)) { if (!(o && o.create)) throw new DOMException('no such folder', 'NotFoundError'); dirs.set(n, window.__fakeDir(name + '/' + n)); } return dirs.get(n); },
      async getFileHandle(n, o) { if (!files.has(n)) { if (!(o && o.create)) throw new DOMException('no such file', 'NotFoundError'); files.set(n, fileHandle(name + '/' + n, n)); } return files.get(n); },
      async *entries() { for (const [n, h] of files) yield [n, h]; for (const [n, h] of dirs) yield [n, h]; }
    };
    return dir;
  };
};

// Brave keeps the File System Access feature (the folder and save pickers) off unless you turn it on.
const BRAVE = () => {
  for (const k of ['showSaveFilePicker', 'showOpenFilePicker', 'showDirectoryPicker']) {
    try { delete window[k]; } catch (e) { /* ignore */ }
    if (window[k]) Object.defineProperty(window, k, { value: undefined, configurable: true, writable: true });
  }
  Object.defineProperty(Navigator.prototype, 'brave', { configurable: true, get: () => ({ isBrave: async () => true }) });
};
const parseWav = (buf) => {
  const tag = (o) => buf.toString('ascii', o, o + 4);
  const w = { size: buf.length, riff: tag(0), riffSize: buf.readUInt32LE(4), wave: tag(8), fmt: tag(12), pcm: buf.readUInt16LE(20), ch: buf.readUInt16LE(22), sr: buf.readUInt32LE(24), bits: buf.readUInt16LE(34), data: tag(36), dataSize: buf.readUInt32LE(40) };
  const n = Math.floor((buf.length - 44) / 2);
  let sum = 0;
  for (let i = 0; i < n; i++) { const v = buf.readInt16LE(44 + i * 2) / 32768; sum += v * v; }
  w.rms = Math.sqrt(sum / Math.max(1, n)); w.secs = w.dataSize / (w.sr * 4);
  return w;
};

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-component-update']
  });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await ctx.addInitScript(FAKES);
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  const fire = (...b) => page.evaluate((bytes) => window.__fake.fire(...bytes), b);
  const st = (n = 1) => page.evaluate((k) => { const d = window.__app.decks[k - 1]; return { pos: window.__app.posNow(d), playing: d.playing, cue: d.cue, hot: d.hot.slice(), loop: Object.assign({}, d.loop), loopBeats: d.loopBeats, bpm: d.bpm, firstBeat: d.firstBeat, rate: d.rate, title: d.track && d.track.title, pfl: d.mix.pfl, low: d.mix.low, hi: d.mix.hi, cfx: d.mix.cfx, fader: d.mix.fader, sync: d.sync, keylock: d.keylock, keylocked: d.keylocked, phaseAdj: d.phaseAdj }; }, n);
  const sleep = (ms) => page.waitForTimeout(ms);
  const sent = () => page.evaluate(() => window.__fake.output.sent);
  const clearSent = () => page.evaluate(() => { window.__fake.output.sent.length = 0; });
  const selectSong = (re) => page.evaluate((src) => { const r = new RegExp(src); const i = window.__app.Lib.view.findIndex((x) => r.test(x.path)); window.__app.select(i); return i; }, re.source);
  const hi14 = (v) => { const x = Math.round(v * 16383); return [x >> 7, x & 127]; };
  const slider = async (ch, msb, v) => { const [a, b] = hi14(v); await fire(0xB0 + ch, msb, a); await fire(0xB0 + ch, msb + 0x20, b); };
  const tempoTo = async (ch, pct) => slider(ch, 0x00, 1 - (0.5 + pct / 0.2)); // ±10% range: bottom of the slider = faster

  await page.goto(url);
  await sleep(600);
  check('page loaded without errors', errs.length === 0, errs);
  check('controller connected', /Controller: DDJ-FLX4/.test(await page.textContent('#midiChip')), await page.textContent('#midiChip'));
  let s0 = await sent();
  check('DJ-software keepalive is being sent', s0.filter((m) => m[0] === 0xF0).length >= 2);
  check('sampler pad lights on for both decks', s0.some((m) => m[0] === 0x97 && m[1] === 0x30 && m[2] === 0x7F) && s0.some((m) => m[0] === 0x99 && m[1] === 0x30 && m[2] === 0x7F));
  check('both decks are on screen', !!(await page.$('#play1')) && !!(await page.$('#play2')) && !!(await page.$('#zoom2')));
  check('key lock is on by default', (await page.getAttribute('#key1', 'class')).includes('on') && (await page.getAttribute('#key2', 'class')).includes('on'));

  // ---------- library
  await page.setInputFiles('#dirInput', music);
  await page.waitForFunction(() => window.__app.Lib.items.length >= 6 && /ready/.test(document.getElementById('libStatus').textContent), null, { timeout: 20000 });
  const lib = await page.evaluate(() => window.__app.Lib.items.map((i) => ({ path: i.path, title: i.title, artist: i.artist, bpm: i.bpm })));
  console.log('  info library', JSON.stringify(lib));
  const by = (re) => lib.find((i) => re.test(i.path));
  check('finds all 6 test songs, subfolders included', lib.length === 6, lib.length);
  check('MP3 tags read', by(/trap_test/) && by(/trap_test/).title === 'Trap Test' && by(/trap_test/).artist === 'Füd Prn' && by(/trap_test/).bpm === 140, by(/trap_test/));
  check('FLAC tags read', by(/flac_test/) && by(/flac_test/).title === 'Flac Title' && by(/flac_test/).bpm === 98, by(/flac_test/));
  check('AIFF tags read from its ID3 chunk at the end of the file', by(/AIFF Groove/) && by(/AIFF Groove/).title === 'AIFF Groove' && by(/AIFF Groove/).artist === 'Füd Prn' && by(/AIFF Groove/).bpm === 126, by(/AIFF Groove/));
  check('file name parsed into artist and title', by(/Name Parse/) && by(/Name Parse/).artist === 'DJ Test' && by(/Name Parse/).title === 'Name Parse');

  // ---------- deck 1
  await page.mouse.click(700, 140);
  await page.waitForFunction(() => window.__app.A.ctx && window.__app.A.ctx.state === 'running' && window.__app.A.merger && window.__app.A.recNode, null, { timeout: 5000 });
  check('audio running after a click', true);
  const sr = await page.evaluate(() => window.__app.A.ctx.sampleRate);
  await selectSong(/Test Groove/);
  await fire(0x96, 0x46, 0x7F); await fire(0x96, 0x46, 0x00);
  await page.waitForFunction(() => window.__app.deck1.bpm, null, { timeout: 15000 });
  let s = await st(1);
  check('deck 1: BPM 124 and first beat at 0.25 s', s.bpm === 124 && near(s.firstBeat, 0.25, 0.008), s);
  check('deck 1: cue point on the first beat', near(s.cue, s.firstBeat, 0.002) && near(s.pos, s.firstBeat, 0.01), s);
  check('deck 1: jog ring "track loaded" light', (await sent()).some((m) => m[0] === 0x9F && m[1] === 0 && m[2] === 0x7F));
  await sleep(300);
  const inked = (id) => page.evaluate((cid) => {
    const c = document.getElementById(cid), g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height).data;
    let lit = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 200) lit++;
    return lit / (c.width * c.height);
  }, id);
  check('deck 1: zoomed waveform drawn', (await inked('zoom1')) > 0.03);

  await fire(0x90, 0x0B, 0x7F); await fire(0x90, 0x0B, 0x00);
  let a = await st(1); await sleep(1000); let b = await st(1);
  check('deck 1: PLAY runs at 1 s per second', b.playing && near(b.pos - a.pos, 1.0, 0.15), b.pos - a.pos);
  await tempoTo(0, 0.10);
  a = await st(1); await sleep(1000); b = await st(1);
  check('deck 1: tempo slider to the bottom = +10%', near(b.rate, 1.1, 0.001) && near(b.pos - a.pos, 1.1, 0.15), { rate: b.rate, moved: b.pos - a.pos });
  check('deck 1: screen shows +10.00% and 136.4 BPM', (await page.textContent('#tempoVal1')).includes('+10.00%') && (await page.textContent('#bpm1')) === '136.4', [await page.textContent('#tempoVal1'), await page.textContent('#bpm1')]);
  check('deck 1: key lock engaged in the player at +10%', b.keylocked === true, b.keylocked);
  await tempoTo(0, 0);
  s = await st(1);
  check('deck 1: tempo back to 0%', near(s.rate, 1, 0.0002), s.rate);

  await fire(0x90, 0x0C, 0x7F); await fire(0x90, 0x0C, 0x00); await sleep(100); s = await st(1);
  check('deck 1: CUE while playing returns to the cue point and pauses', !s.playing && near(s.pos, s.cue, 0.02), s);
  await fire(0x90, 0x0C, 0x7F); await sleep(500); s = await st(1);
  check('deck 1: holding CUE previews', s.playing && s.pos > s.cue + 0.3, s);
  await fire(0x90, 0x0C, 0x00); await sleep(100); s = await st(1);
  check('deck 1: releasing CUE returns', !s.playing && near(s.pos, s.cue, 0.02), s);

  await fire(0x90, 0x0B, 0x7F); await sleep(700);
  await fire(0x97, 0x00, 0x7F); await fire(0x97, 0x00, 0x00);
  s = await st(1);
  const hot1 = s.hot[0];
  check('deck 1: pad 1 sets hot cue 1', typeof hot1 === 'number' && hot1 > s.cue + 0.4, s.hot);
  await sleep(800);
  await fire(0x97, 0x00, 0x7F); await fire(0x97, 0x00, 0x00); await sleep(50); s = await st(1);
  check('deck 1: pad 1 again jumps back to it', s.playing && near(s.pos, hot1, 0.12), { pos: s.pos, hot1 });
  await fire(0x98, 0x00, 0x7F); await fire(0x98, 0x00, 0x00); s = await st(1);
  check('deck 1: SHIFT + pad 1 deletes it', s.hot[0] === null, s.hot);

  await fire(0x90, 0x10, 0x7F); await sleep(600); await fire(0x90, 0x11, 0x7F); s = await st(1);
  const L1 = s.loop;
  check('deck 1: LOOP IN / LOOP OUT', L1.on && L1.out - L1.in > 0.4 && L1.out - L1.in < 0.8, L1);
  await sleep(1500); s = await st(1);
  check('deck 1: stays inside the loop', s.pos >= L1.in - 0.05 && s.pos <= L1.out + 0.05, { pos: s.pos, loop: L1 });
  await fire(0x90, 0x4D, 0x7F); s = await st(1);
  check('deck 1: RELOOP/EXIT leaves the loop', !s.loop.on, s.loop);
  await fire(0x97, 0x64, 0x7F); s = await st(1);
  check('deck 1: BEAT LOOP pad 5 = 4 beats on the grid', s.loop.on && s.loopBeats === 4 && near(s.loop.out - s.loop.in, 4 * 60 / 124, 0.002), s.loop);
  await fire(0x97, 0x64, 0x7F);
  a = await st(1); await fire(0x97, 0x25, 0x7F); await sleep(30); b = await st(1);
  check('deck 1: BEAT JUMP pad 6 = +4 beats', near(b.pos - a.pos, 4 * 60 / 124, 0.1), b.pos - a.pos);
  await fire(0x90, 0x0B, 0x7F); await sleep(50);
  a = await st(1);
  await fire(0x90, 0x36, 0x7F);
  for (let k = 0; k < 40; k++) await fire(0xB0, 0x22, 0x44);
  await sleep(250); await fire(0x90, 0x36, 0x00); b = await st(1);
  check('deck 1: scratching moves the record ~0.4 s', near(b.pos - a.pos, 0.4, 0.06) && !b.playing, b.pos - a.pos);
  await fire(0x90, 0x54, 0x7F); s = await st(1);
  check('deck 1: headphone CUE on', s.pfl === true);
  await fire(0x90, 0x54, 0x7F);
  await slider(0, 0x0F, 0); s = await st(1);
  check('deck 1: EQ LOW to zero = kill', s.low === 0 && (await page.textContent('#lowV1')) === 'kill', s.low);
  await slider(0, 0x0F, 0.5);

  // ---------- deck 2 (AIFF) and the mixer
  await selectSong(/AIFF Groove/);
  await fire(0x96, 0x47, 0x7F); await fire(0x96, 0x47, 0x00);
  await page.waitForFunction(() => window.__app.deck2.bpm, null, { timeout: 15000 });
  s = await st(2);
  check('deck 2: AIFF loads, BPM 126 and first beat at 0.15 s', s.title === 'AIFF Groove' && s.bpm === 126 && near(s.firstBeat, 0.15, 0.01), s);
  check('deck 1 untouched by deck 2 loading', (await st(1)).title === 'Test Groove 124');
  check('library marks the song on deck 2', await page.evaluate(() => [...document.querySelectorAll('#list .row')].some((r) => /AIFF Groove/.test(r.textContent) && r.querySelector('.badge') && r.querySelector('.badge').textContent === '2')));
  check('deck 2: zoomed waveform drawn', (await inked('zoom2')) > 0.03);
  await clearSent();
  await fire(0x91, 0x0B, 0x7F); await sleep(600); s = await st(2);
  check('deck 2: PLAY from the right deck', s.playing && s.pos > s.firstBeat + 0.3, s);
  check('deck 1 still paused', !(await st(1)).playing);
  await clearSent(); await sleep(900);
  let sn = await sent();
  const playLed = await page.evaluate(() => window.__app.M.leds.get(0x91 * 256 + 0x0B));
  check('deck 2: play light stays on (no blinking) while playing', playLed === 0x7F && !sn.some((m) => m[0] === 0x91 && m[1] === 0x0B && m[2] === 0), { playLed });
  check('deck 2: its level meter lights move', sn.some((m) => m[0] === 0xB1 && m[1] === 0x02 && m[2] > 20), sn.filter((m) => m[0] === 0xB1).slice(-3));
  await fire(0x99, 0x02, 0x7F); await fire(0x99, 0x02, 0x00);
  check('deck 2: pad 3 sets a hot cue on deck 2 only', typeof (await st(2)).hot[2] === 'number' && (await st(1)).hot[2] === null);
  await slider(1, 0x07, 0); await slider(1, 0x13, 0.5);
  await page.evaluate(() => { window.__fake.fire(0xB6, 0x18, 0x10); window.__fake.fire(0xB6, 0x38, 0x00); });
  s = await st(2);
  check('deck 2: its EQ, fader and CFX knob work', s.hi === 0 && near(s.fader, 0.5, 0.001) && s.cfx < 0.2 && (await st(1)).hi === 0.5, s);
  await slider(1, 0x07, 0.5); await slider(1, 0x13, 1);
  await page.evaluate(() => { window.__fake.fire(0xB6, 0x18, 0x40); window.__fake.fire(0xB6, 0x38, 0x00); });
  await slider(6, 0x1F, 0); await sleep(120);
  let g = await page.evaluate(() => window.__app.decks.map((d) => d.ch.xfade.gain.value));
  check('crossfader left: deck 2 silent, deck 1 full', near(g[0], 1, 0.02) && g[1] < 0.02, g);
  await slider(6, 0x1F, 1); await sleep(120);
  g = await page.evaluate(() => window.__app.decks.map((d) => d.ch.xfade.gain.value));
  check('crossfader right: deck 1 silent, deck 2 full', g[0] < 0.02 && near(g[1], 1, 0.02), g);
  await slider(6, 0x1F, 0.5);

  // ---------- sync
  await fire(0x91, 0x0B, 0x7F); await sleep(50);
  await fire(0x91, 0x0C, 0x7F); await fire(0x91, 0x0C, 0x00); // back to the cue point
  await fire(0x90, 0x0B, 0x7F); await sleep(400);              // deck 1 playing at 124
  await fire(0x91, 0x58, 0x7F); await fire(0x91, 0x58, 0x00);   // SYNC on deck 2
  s = await st(2);
  check('SYNC: deck 2 follows 124 BPM', s.sync && near(s.rate, 124 / 126, 1e-4) && (await page.textContent('#bpm2')) === '124.0', { rate: s.rate, bpm: await page.textContent('#bpm2') });
  check('SYNC: sync light on', (await sent()).some((m) => m[0] === 0x91 && m[1] === 0x58 && m[2] === 0x7F));
  await fire(0x91, 0x0B, 0x7F); await sleep(2000);
  let e = await page.evaluate(() => window.__app.phaseError(window.__app.deck2));
  check('SYNC: beats lined up after pressing play (within 1% of a beat)', Math.abs(e) < 0.01, e);
  await tempoTo(0, 0.06); await sleep(1500);
  s = await st(2);
  e = await page.evaluate(() => window.__app.phaseError(window.__app.deck2));
  check('SYNC: deck 2 follows when deck 1 speeds up to +6%', near(s.rate, 124 * 1.06 / 126, 0.001) && Math.abs(e) < 0.02, { rate: s.rate, e });
  check('SYNC: deck 2 shows 131.4 BPM', (await page.textContent('#bpm2')) === '131.4', await page.textContent('#bpm2'));
  await tempoTo(1, 0.03); s = await st(2);
  check('SYNC: deck 2 ignores its own slider while synced', near(s.rate, 124 * 1.06 / 126, 0.001), s.rate);
  await fire(0x90, 0x0B, 0x7F); await sleep(50); // pause deck 1 and load another song on it while deck 2 keeps playing synced
  await selectSong(/Name Parse/);
  const r0 = (await st(2)).rate;
  await fire(0x96, 0x46, 0x7F);
  await page.waitForFunction(() => window.__app.deck1.track && window.__app.deck1.track.title === 'Name Parse', null, { timeout: 15000 });
  const rLoading = (await st(2)).rate;
  await page.waitForFunction(() => window.__app.deck1.bpm, null, { timeout: 15000 });
  s = await st(2);
  check('SYNC: deck 2 keeps its tempo while deck 1 loads a new song', near(rLoading, r0, 1e-6), { r0, rLoading });
  check('SYNC: then follows the new song (98 BPM at +6% = 103.9 BPM)', s.sync && near(s.rate * 126, 98 * 1.06, 0.5), s.rate * 126);
  await selectSong(/Test Groove/);
  await fire(0x96, 0x46, 0x7F);
  await page.waitForFunction(() => window.__app.deck1.track && window.__app.deck1.track.title === 'Test Groove 124' && window.__app.deck1.bpm, null, { timeout: 15000 });
  await fire(0x90, 0x0B, 0x7F); await sleep(300);
  await fire(0x91, 0x58, 0x7F); await fire(0x91, 0x58, 0x00); // SYNC off
  const held = (await st(2)).rate;
  check('SYNC off keeps the tempo', !(await st(2)).sync && near(held, 124 * 1.06 / 126, 0.001), held);
  await tempoTo(1, 0.01); s = await st(2);
  check('slider below the held tempo does not take over yet', near(s.rate, held, 1e-6), s.rate);
  await tempoTo(1, 0.05); s = await st(2);
  check('slider passing the held tempo takes over (+5%)', near(s.rate, 1.05, 0.001), s.rate);

  // ---------- key lock: on-screen and keyboard toggles, then offline pitch and timing checks
  await page.click('#key2'); s = await st(2);
  check('KEY button turns key lock off', !s.keylock && !(await page.getAttribute('#key2', 'class')).includes('on'));
  await page.click('#key2');
  await page.click('#num1');
  await page.keyboard.press('KeyK'); s = await st(1);
  check('K key toggles key lock on the keyboard deck', !s.keylock);
  await page.keyboard.press('KeyK');
  await page.keyboard.press('Tab');
  check('Tab moves the keyboard to deck 2', await page.evaluate(() => window.__app.kb().id === 2));
  await page.keyboard.press('Tab');

  const kl = await page.evaluate(async () => {
    const app = window.__app, sr = 48000;
    const mk = async (secs) => { const c = new OfflineAudioContext(2, Math.round(sr * secs), sr); await c.audioWorklet.addModule(app.srcURL('src-worklet')); return c; };
    const sine = (n, f, amp) => { const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = amp * Math.sin(2 * Math.PI * f * i / sr); return x; };
    const freq = (y, from, to) => { let z = 0; for (let i = Math.round(from * sr) + 1; i < to * sr; i++) if (y[i - 1] <= 0 && y[i] > 0) z++; return z / (to - from); };
    const run = async (L, opts, secs, after) => {
      const c = await mk(secs);
      const node = new AudioWorkletNode(c, 'deck-player', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: Object.assign({ L, R: L.slice() }, opts) });
      let last = null; node.port.onmessage = (ev) => { last = ev.data; };
      node.connect(c.destination);
      if (after) after(c, node);
      const out = (await c.startRendering()).getChannelData(0);
      await new Promise((r) => setTimeout(r, 50));
      return { out, last };
    };
    const tone = sine(sr * 4, 440, 0.3);
    const klOn = await run(tone, { rate: 1.1, play: true, keylock: true }, 1.0);
    const klOff = await run(tone, { rate: 1.1, play: true, keylock: false }, 1.0);
    const slow = await run(tone, { rate: 0.9, play: true, keylock: true }, 1.0);
    const win = Math.round(0.02 * sr), rms = [];
    for (let k = Math.round(0.1 * sr); k + win < 0.9 * sr; k += win) { let q = 0; for (let i = k; i < k + win; i++) q += klOn.out[i] * klOn.out[i]; rms.push(Math.sqrt(q / win)); }
    // a click every 0.5 s of song, played 25% faster with key lock for 3 s (3.75 s of song = 8 clicks): they should come every 0.4 s
    const clicks = new Float32Array(sr * 6);
    for (let k = 0; k < 12; k++) { const i0 = Math.round(k * 0.5 * sr) + 2000; for (let j = 0; j < 48; j++) clicks[i0 + j] = 0.9 * Math.exp(-j / 8); }
    const ck = await run(clicks, { rate: 1.25, play: true, keylock: true }, 3.0);
    const hits = []; let lastHit = -1e9;
    for (let i = 0; i < ck.out.length; i++) if (Math.abs(ck.out[i]) > 0.3) { if (i - lastHit > 0.1 * sr) hits.push(i); lastHit = i; }
    const gaps = hits.slice(1).map((h, k) => (h - hits[k]) / sr);
    // a jump while playing is crossfaded: no sample-to-sample step much bigger than the tone's own
    const jumpRun = await run(tone, { rate: 1, play: true, keylock: false }, 1.0, (c, node) => {
      c.suspend(0.5).then(() => { node.port.postMessage({ type: 'seek', pos: Math.round(1.5 * sr + sr / 880) }); c.resume(); });
    });
    let maxStep = 0; for (let i = 1; i < jumpRun.out.length; i++) maxStep = Math.max(maxStep, Math.abs(jumpRun.out[i] - jumpRun.out[i - 1]));
    let nan = false; for (const y of [klOn.out, slow.out, ck.out]) for (let i = 0; i < y.length; i++) if (!isFinite(y[i])) nan = true;
    return { fOn: freq(klOn.out, 0.2, 0.9), fOff: freq(klOff.out, 0.2, 0.9), fSlow: freq(slow.out, 0.2, 0.9), rmsMin: Math.min(...rms), rmsMax: Math.max(...rms),
      posAfter1s: klOn.last && klOn.last.pos / sr, hits: hits.length, gaps, maxStep, nan };
  });
  console.log('  info key lock', JSON.stringify({ fOn: kl.fOn, fOff: kl.fOff, fSlow: kl.fSlow, rms: [kl.rmsMin, kl.rmsMax], pos: kl.posAfter1s, hits: kl.hits, gaps: kl.gaps.map((x) => +x.toFixed(4)), maxStep: kl.maxStep }));
  check('key lock: +10% tempo keeps the pitch (440 Hz stays 440 Hz)', near(kl.fOn, 440, 4.4), kl.fOn);
  check('without key lock: +10% tempo raises the pitch to 484 Hz', near(kl.fOff, 484, 3), kl.fOff);
  check('key lock: −10% tempo keeps the pitch too', near(kl.fSlow, 440, 4.4), kl.fSlow);
  check('key lock: steady level, no wobble (within 2 dB)', kl.rmsMax / kl.rmsMin < 1.26, [kl.rmsMin, kl.rmsMax]);
  check('key lock: song position still moves at the new tempo', near(kl.posAfter1s, 1.1, 0.02), kl.posAfter1s);
  check('key lock: clicks every 0.4 s at +25%, none doubled or lost', kl.hits === 8 && kl.gaps.every((x) => near(x, 0.4, 0.015)), { hits: kl.hits, gaps: kl.gaps });
  check('jumps are crossfaded (no click)', kl.maxStep < 0.06, kl.maxStep);
  check('key lock output is clean (no NaN)', !kl.nan);

  // ---------- recording the mix
  await fire(0x90, 0x0B, 0x7F); await sleep(50);
  if (!(await st(1)).playing) { await fire(0x90, 0x0B, 0x7F); }
  check('messages float at the bottom of the window, so they show wherever you have scrolled', await page.evaluate(() => getComputedStyle(document.getElementById('toast')).position === 'fixed'));
  await page.click('#btnRec'); await sleep(200);
  check('REC starts recording', (await page.textContent('#btnRec')).includes('STOP') && /Recording/.test(await page.textContent('#recStatus')), await page.textContent('#recStatus'));
  check('a red REC light with the time shows in the header', await page.isVisible('#recChip') && /● REC \d+:\d\d/.test(await page.textContent('#recChip')), await page.textContent('#recChip'));
  await sleep(1500);
  if (shots) { await page.locator('#btnRec').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(shots, 'rec_on.png') }); }
  check('status shows the time, size and where it is saving', /Recording \d+:\d\d · \d+\.\d MB → Mix /.test(await page.textContent('#recStatus')) && /finished when you press STOP/.test(await page.textContent('#recStatus')), await page.textContent('#recStatus'));
  await page.click('#btnRec');
  await page.waitForFunction(() => window.__app.Rec.last, null, { timeout: 5000 });
  const wav = await page.evaluate(() => {
    const k = Object.keys(window.__files).find((p) => p.startsWith('picked/'));
    const f = window.__files[k], b = f.bytes.slice(0, f.size), v = new DataView(b.buffer);
    const str = (o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
    let q = 0; const n = (f.size - 44) / 2; for (let i = 0; i < n; i++) { const x = v.getInt16(44 + i * 2, true) / 32768; q += x * x; }
    return { name: k, closed: f.closed, size: f.size, riff: str(0), wave: str(8), fmt: str(12), data: str(36), riffSize: v.getUint32(4, true), pcm: v.getUint16(20, true), ch: v.getUint16(22, true), sr: v.getUint32(24, true), bits: v.getUint16(34, true), dataSize: v.getUint32(40, true), rms: Math.sqrt(q / Math.max(1, n)) };
  });
  console.log('  info recording', JSON.stringify(wav));
  check('recording is a valid 16-bit stereo WAV at the sound card rate', wav.closed && wav.riff === 'RIFF' && wav.wave === 'WAVE' && wav.fmt === 'fmt ' && wav.data === 'data' && wav.pcm === 1 && wav.ch === 2 && wav.bits === 16 && wav.sr === sr, wav);
  check('recording header sizes match the file', wav.dataSize === wav.size - 44 && wav.riffSize === wav.size - 8, wav);
  check('recording is about 1.7 s long', near(wav.dataSize / (sr * 4), 1.7, 0.35), wav.dataSize / (sr * 4));
  check('recording has the music in it', wav.rms > 0.01, wav.rms);
  check('status shows the saved file', /Saved/.test(await page.textContent('#recStatus')));
  // Recording into the music folder: Mixes/<name>.wav, a second take in the same minute gets its own name
  await page.evaluate(() => { window.__app.Lib.dir = window.__fakeDir('Music'); window.__app.Rec.last = null; });
  for (let k = 0; k < 2; k++) {
    await page.evaluate(() => { window.__app.Rec.last = null; });
    await page.click('#btnRec'); await sleep(400); await page.click('#btnRec');
    await page.waitForFunction(() => window.__app.Rec.last, null, { timeout: 5000 });
  }
  const mixes = await page.evaluate(() => Object.keys(window.__files).filter((p) => p.startsWith('Music/Mixes/')));
  check('recordings land in the Mixes folder with their own names', mixes.length === 2 && mixes.some((p) => / \(2\)\.wav$/.test(p)), mixes);
  check('a new mix shows up in the library', await page.evaluate(() => window.__app.Lib.items.some((i) => /^Mixes\/Mix .*\.wav$/.test(i.path))));
  check('the header light goes away after STOP', !(await page.isVisible('#recChip')));
  const picked = () => page.evaluate(() => window.__pickerCalls); // times the save box opened (same-minute names reuse a file)
  const stopAndWait = async () => { await page.click('#btnRec'); await page.waitForFunction(() => window.__app.Rec.last, null, { timeout: 5000 }); };
  // Chrome refuses to let the app save into the music folder, and its prompt used up the click:
  // say so next to REC; the next press opens the save box
  await page.evaluate(() => {
    window.__app.Lib.dir = window.__fakeDir('Locked', { deny: true }); window.__app.Rec.last = null; window.__app.Rec.pickNext = false; window.__pickerCalls = 0;
    Object.defineProperty(navigator, 'userActivation', { value: { isActive: false, hasBeenActive: true }, configurable: true });
  });
  await page.click('#btnRec'); await sleep(250);
  check('refused folder permission is explained next to REC (and nothing records)', !(await page.evaluate(() => window.__app.Rec.on)) && /Press REC again/.test(await page.textContent('#recStatus')) && /err/.test(await page.getAttribute('#recStatus', 'class')), await page.textContent('#recStatus'));
  if (shots) await page.screenshot({ path: path.join(shots, 'rec_refused.png') });
  check('the save box is not tried once the click is used up (Chrome would refuse it)', (await page.evaluate(() => window.__pickerCalls)) === 0);
  await page.evaluate(() => { delete navigator.userActivation; });
  let pickedBefore = await picked();
  await page.click('#btnRec'); await sleep(400);
  check('the next REC opens the save box and records', await page.evaluate(() => window.__app.Rec.on) && (await picked()) === pickedBefore + 1);
  await stopAndWait();
  // Chrome refuses without using up the click: the save box opens in the same press
  await page.evaluate(() => { window.__app.Rec.last = null; window.__app.Rec.pickNext = false; });
  pickedBefore = await picked();
  await page.click('#btnRec'); await sleep(400);
  check('a refusal that leaves the click usable goes straight to the save box and records', await page.evaluate(() => window.__app.Rec.on) && (await picked()) === pickedBefore + 1);
  await stopAndWait();
  // The save box itself refuses this click: explain, and the next press works
  await page.evaluate(() => { window.__app.Rec.last = null; window.__pickerRefuseOnce = true; });
  await page.click('#btnRec'); await sleep(250);
  check('a refused save box is explained (and nothing records)', !(await page.evaluate(() => window.__app.Rec.on)) && /Press REC once more/.test(await page.textContent('#recStatus')), await page.textContent('#recStatus'));
  await page.click('#btnRec'); await sleep(400);
  check('the press after that records', await page.evaluate(() => window.__app.Rec.on));
  await stopAndWait();
  // The recorder stops getting sound: the app notices within a few seconds and rebuilds it
  await page.evaluate(() => { const A = window.__app.A; A.masterLim.disconnect(A.recNode); window.__app.Rec.last = null; });
  await page.click('#btnRec'); await sleep(4500);
  const stuck = await page.evaluate(() => ({ on: window.__app.Rec.on, bytes: window.__app.Rec.bytes, rebuilt: window.__app.Rec.rebuilt }));
  check('a stuck recorder is noticed and rebuilt, and sound flows again', stuck.on && stuck.rebuilt && stuck.bytes > 0, stuck);
  await stopAndWait();

  // ---------- AIFF-C float file at 48 kHz on deck 1
  await fire(0x90, 0x0B, 0x7F); await sleep(50);
  if ((await st(1)).playing) await fire(0x90, 0x0B, 0x7F);
  await selectSong(/float_test/);
  await fire(0x96, 0x46, 0x7F);
  await page.waitForFunction(() => window.__app.deck1.track && /float_test/.test(window.__app.deck1.track.path) && window.__app.deck1.bpm, null, { timeout: 20000 });
  s = await st(1);
  check('AIFF-C (32-bit float, 48 kHz) loads and is analysed as 124 BPM', s.bpm === 124 && near(s.firstBeat, 0.25, 0.012), s);

  check('no page errors so far', errs.length === 0, errs);
  await page.screenshot({ path: path.join(shots, 'step3_1366.png'), fullPage: true });
  for (const w of [1920, 1024, 800]) {
    await page.setViewportSize({ width: w, height: 1000 });
    await sleep(300);
    check(`no sideways scrolling at ${w}px`, !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)));
    await page.screenshot({ path: path.join(shots, `step3_${w}.png`), fullPage: true });
  }
  check('no page errors overall', errs.length === 0, errs);
  check('no folder-saving tip in Chrome', !(await page.isVisible('#fsTip')));

  // ---------- Brave with its default settings: REC keeps the mix in the browser and downloads it at STOP
  const bctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  await bctx.addInitScript(FAKES);
  await bctx.addInitScript(BRAVE);
  const bp = await bctx.newPage();
  const berrs = [];
  bp.on('pageerror', (e) => berrs.push(String(e)));
  bp.on('console', (m) => { if (m.type() === 'error') berrs.push('console: ' + m.text()); });
  await bp.goto(url); await bp.waitForTimeout(600);
  check('Brave: no folder or save pickers, like Brave out of the box', await bp.evaluate(() => !window.showSaveFilePicker && !window.showDirectoryPicker && !!navigator.brave));
  const tipText = await bp.textContent('#fsTip');
  check('Brave: a tip says the feature is off and how to turn it on', (await bp.isVisible('#fsTip')) && /brave:\/\/flags/.test(tipText) && /File System Access/.test(tipText) && /Enabled/.test(tipText) && (await bp.isVisible('#fsTipCopy')), tipText);
  if (shots) await bp.screenshot({ path: path.join(shots, 'brave_tip.png') });
  check('Brave: the REC hint says the mix downloads', /downloads when you press STOP/.test(await bp.textContent('#recStatus')), await bp.textContent('#recStatus'));
  await bp.mouse.click(700, 300);
  await bp.waitForFunction(() => window.__app.A.ctx && window.__app.A.ctx.state === 'running' && window.__app.A.recNode, null, { timeout: 5000 });
  await bp.evaluate(() => { const A = window.__app.A, o = A.ctx.createOscillator(), g = A.ctx.createGain(); g.gain.value = 0.3; o.connect(g); g.connect(A.masterLim); o.start(); });
  await bp.click('#btnRec'); await bp.waitForTimeout(1500);
  const bst = await bp.textContent('#recStatus');
  check('Brave: REC records', await bp.evaluate(() => window.__app.Rec.on && window.__app.Rec.mode === 'download') && /Recording \d+:\d\d · \d+\.\d MB/.test(bst) && /downloads as a WAV file when you press STOP/.test(bst), bst);
  check('Brave: the red REC light shows', await bp.isVisible('#recChip'));
  if (shots) { await bp.locator('#btnRec').scrollIntoViewIfNeeded(); await bp.screenshot({ path: path.join(shots, 'brave_rec_on.png') }); }
  const [dl] = await Promise.all([bp.waitForEvent('download', { timeout: 10000 }), bp.click('#btnRec')]);
  const bwav = parseWav(fs.readFileSync(await dl.path()));
  console.log('  info brave download', JSON.stringify(Object.assign({ name: dl.suggestedFilename() }, bwav)));
  check('Brave: STOP downloads the mix as "Mix <date> <time>.wav"', /^Mix \d{4}-\d\d-\d\d \d{4}( \(\d+\))?\.wav$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  check('Brave: the download is a valid 16-bit stereo WAV with matching sizes', bwav.riff === 'RIFF' && bwav.wave === 'WAVE' && bwav.data === 'data' && bwav.pcm === 1 && bwav.ch === 2 && bwav.bits === 16 && bwav.riffSize === bwav.size - 8 && bwav.dataSize === bwav.size - 44, bwav);
  check('Brave: it holds the 1.5 s that played', bwav.secs > 1.2 && bwav.secs < 2.6 && bwav.rms > 0.05, bwav);
  await bp.waitForFunction(() => /Download again/.test(document.getElementById('recStatus').textContent), null, { timeout: 5000 });
  check('Brave: the mix shows up in the library', await bp.evaluate(() => window.__app.Lib.items.some((i) => /^Mixes\/Mix .*\.wav$/.test(i.path) && i.file && i.file.size > 44)));
  const [dl2] = await Promise.all([bp.waitForEvent('download', { timeout: 10000 }), bp.click('#recAgain')]);
  check('Brave: "Download again" downloads the same file', fs.statSync(await dl2.path()).size === bwav.size);
  await bp.click('#btnRec'); await bp.waitForTimeout(600);
  const [dl3] = await Promise.all([bp.waitForEvent('download', { timeout: 10000 }), bp.click('#btnRec')]);
  check('Brave: a second mix in the same minute gets its own name', dl3.suggestedFilename() !== dl.suggestedFilename() && / \(2\)\.wav$/.test(dl3.suggestedFilename()), dl3.suggestedFilename());
  // A long mix: 3 x 4 MiB fed straight to the recorder fills three hand-over pieces; the order must hold
  const PIECE = 2 * 1024 * 1024; // samples in 4 MiB of 16-bit audio
  await bp.evaluate(() => { const A = window.__app.A; A.masterLim.disconnect(A.recNode); });
  await bp.click('#btnRec'); await bp.waitForTimeout(200);
  await bp.evaluate(() => { for (let k = 0; k < 3; k++) window.__app.onRecData(new Float32Array(2 * 1024 * 1024).fill(0.1 + 0.2 * k)); });
  const packed = await bp.evaluate(() => window.__app.Rec.blobs.length);
  const [dl4] = await Promise.all([bp.waitForEvent('download', { timeout: 15000 }), bp.click('#btnRec')]);
  const big = fs.readFileSync(await dl4.path());
  const at = (i) => big.readInt16LE(44 + i * 2);
  const want = (k) => Math.trunc((0.1 + 0.2 * k) * 32767);
  check('Brave: a long mix is handed to the browser in 4 MB pieces', packed === 3, packed);
  check('Brave: a long mix downloads whole and in order', big.length === 44 + 6 * PIECE && big.readUInt32LE(40) === 6 * PIECE && [0, 1, 2].every((k) => at(k * PIECE) === want(k) && at(k * PIECE + PIECE - 1) === want(k)), { size: big.length, first: [0, 1, 2].map((k) => at(k * PIECE)) });
  await bp.evaluate(() => { const A = window.__app.A; A.masterLim.connect(A.recNode); });
  await bp.click('#fsTipHide'); await bp.reload(); await bp.waitForTimeout(500);
  check('Brave: a hidden tip stays hidden', !(await bp.isVisible('#fsTip')));
  check('Brave: no page errors', berrs.length === 0, berrs);
  await bctx.close();
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
