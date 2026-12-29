// End-to-end test of dj_app.html in real headless Chrome with a simulated DDJ-FLX4 and generated test songs.
const path = require('path');
const { chromium } = require('playwright');

const file = process.argv[2], music = process.argv[3], shots = process.argv[4] || '.';
const url = 'file://' + path.resolve(file);
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};
const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;

const FAKE_MIDI = () => {
  const input = { id: 'in1', name: 'DDJ-FLX4', onmidimessage: null };
  const output = { id: 'out1', name: 'DDJ-FLX4', sent: [], send(d) { this.sent.push(Array.from(d)); } };
  const make = (sysex) => ({ inputs: new Map([['in1', input]]), outputs: new Map([['out1', output]]), onstatechange: null, sysexEnabled: !!sysex });
  window.__fake = { input, output, ts: 1000, fire(...b) { this.ts += 5; input.onmidimessage({ data: new Uint8Array(b), timeStamp: this.ts }); } };
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: async (o) => make(o && o.sysex), configurable: true });
};

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-component-update']
  });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await ctx.addInitScript(FAKE_MIDI);
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  const fire = (...b) => page.evaluate((bytes) => window.__fake.fire(...bytes), b);
  const st = () => page.evaluate(() => { const d = window.__app.deck1; return { pos: window.__app.posNow(d), playing: d.playing, cue: d.cue, hot: d.hot.slice(), loop: Object.assign({}, d.loop), loopBeats: d.loopBeats, bpm: d.bpm, firstBeat: d.firstBeat, rate: d.rate, title: d.track && d.track.title, pfl: d.mix.pfl, low: d.mix.low }; });
  const sleep = (ms) => page.waitForTimeout(ms);

  await page.goto(url);
  await sleep(600);
  check('page loaded without errors', errs.length === 0, errs);
  check('controller connected', /Controller: DDJ-FLX4/.test(await page.textContent('#midiChip')), await page.textContent('#midiChip'));
  const sent0 = await page.evaluate(() => window.__fake.output.sent);
  check('DJ-software keepalive is being sent', sent0.filter((m) => m[0] === 0xF0).length >= 2, sent0.filter((m) => m[0] === 0xF0).length);
  check('sampler pad lights switched on', sent0.some((m) => m[0] === 0x99 && m[1] === 0x30 && m[2] === 0x7F));

  // Library from the basic folder picker
  await page.setInputFiles('#dirInput', music);
  await page.waitForFunction(() => window.__app.Lib.items.length >= 4 && /ready/.test(document.getElementById('libStatus').textContent), null, { timeout: 15000 });
  const lib = await page.evaluate(() => window.__app.Lib.items.map((i) => ({ path: i.path, title: i.title, artist: i.artist, bpm: i.bpm })));
  console.log('  info library', JSON.stringify(lib));
  const by = (re) => lib.find((i) => re.test(i.path));
  check('finds songs in subfolders too (4 songs)', lib.length === 4, lib.length);
  check('MP3 tags read (title, artist, BPM)', by(/trap_test/) && by(/trap_test/).title === 'Trap Test' && by(/trap_test/).artist === 'Füd Prn' && by(/trap_test/).bpm === 140, by(/trap_test/));
  check('FLAC tags read', by(/flac_test/) && by(/flac_test/).title === 'Flac Title' && by(/flac_test/).artist === 'Flac Artist' && by(/flac_test/).bpm === 98, by(/flac_test/));
  check('file name parsed into artist and title', by(/Name Parse/) && by(/Name Parse/).artist === 'DJ Test' && by(/Name Parse/).title === 'Name Parse', by(/Name Parse/));
  check('list shows rows', (await page.$$('#list .row')).length === 4);

  // Start audio with a click, then load the 124 BPM song with the FLX4's LOAD button
  await page.mouse.click(700, 120);
  await page.waitForFunction(() => window.__app.A.ctx && window.__app.A.ctx.state === 'running' && window.__app.A.merger, null, { timeout: 5000 });
  check('audio running after a click', true);
  await page.evaluate(() => { const i = window.__app.Lib.view.findIndex((x) => /Test Groove/.test(x.path)); window.__app.select(i); });
  await fire(0x96, 0x46, 0x7F); await fire(0x96, 0x46, 0x00);
  await page.waitForFunction(() => window.__app.deck1.bpm, null, { timeout: 15000 });
  let s = await st();
  console.log('  info loaded', JSON.stringify({ title: s.title, bpm: s.bpm, firstBeat: s.firstBeat, cue: s.cue, pos: s.pos }));
  check('BPM detected as 124', s.bpm === 124, s.bpm);
  check('first beat found at 0.25 s (±8 ms)', near(s.firstBeat, 0.25, 0.008), s.firstBeat);
  check('cue point set to the first beat', near(s.cue, s.firstBeat, 0.002) && near(s.pos, s.firstBeat, 0.01), s);
  const sentLoad = await page.evaluate(() => window.__fake.output.sent);
  check('jog ring "track loaded" light sent', sentLoad.some((m) => m[0] === 0x9F && m[1] === 0 && m[2] === 0x7F));
  await sleep(300);
  const inked = await page.evaluate(() => {
    const c = document.getElementById('zoom1'), g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height).data;
    let lit = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 200) lit++;
    return lit / (c.width * c.height);
  });
  check('zoomed waveform drawn', inked > 0.03, inked);

  // Play and tempo
  await fire(0x90, 0x0B, 0x7F); await fire(0x90, 0x0B, 0x00);
  let a = await st(); await sleep(1000); let b = await st();
  check('PLAY starts the deck and time moves ~1 s per second', b.playing && near(b.pos - a.pos, 1.0, 0.15), b.pos - a.pos);
  await fire(0xB0, 0x00, 0x00); await fire(0xB0, 0x20, 0x00); // tempo slider all the way down = +10%
  a = await st(); await sleep(1000); b = await st();
  check('tempo slider down = +10% faster', near(b.rate, 1.1, 0.001) && near(b.pos - a.pos, 1.1, 0.15), { rate: b.rate, moved: b.pos - a.pos });
  check('screen shows +10.00% and 136.4 BPM', (await page.textContent('#tempoVal1')).includes('+10.00%') && (await page.textContent('#bpm1')) === '136.4', [await page.textContent('#tempoVal1'), await page.textContent('#bpm1')]);
  await fire(0xB0, 0x00, 0x40); await fire(0xB0, 0x20, 0x00); // back to the middle
  s = await st();
  check('tempo back near 0%', near(s.rate, 1, 0.0002), s.rate);

  // CUE while playing jumps back and stops
  await fire(0x90, 0x0C, 0x7F); await fire(0x90, 0x0C, 0x00);
  await sleep(100);
  s = await st();
  check('CUE while playing returns to the cue point and pauses', !s.playing && near(s.pos, s.cue, 0.02), s);
  // CUE held at the cue point previews, release returns
  await fire(0x90, 0x0C, 0x7F); await sleep(500); s = await st();
  check('holding CUE at the cue point plays', s.playing && s.pos > s.cue + 0.3, s);
  await fire(0x90, 0x0C, 0x00); await sleep(100); s = await st();
  check('releasing CUE returns to the cue point', !s.playing && near(s.pos, s.cue, 0.02), s);

  // Hot cues
  await fire(0x90, 0x0B, 0x7F); await sleep(700);
  await fire(0x97, 0x00, 0x7F); await fire(0x97, 0x00, 0x00);
  s = await st();
  const hot1 = s.hot[0];
  check('pad 1 sets hot cue 1 while playing', typeof hot1 === 'number' && hot1 > s.cue + 0.4, s.hot);
  await sleep(800);
  await fire(0x97, 0x00, 0x7F); await fire(0x97, 0x00, 0x00);
  await sleep(50); s = await st();
  check('pad 1 again jumps back to hot cue 1 and keeps playing', s.playing && near(s.pos, hot1, 0.12), { pos: s.pos, hot1 });
  const ledsHot = await page.evaluate(() => window.__fake.output.sent);
  check('hot cue pad light switched on', ledsHot.some((m) => m[0] === 0x97 && m[1] === 0 && m[2] === 0x7F));
  await fire(0x98, 0x00, 0x7F); await fire(0x98, 0x00, 0x00);
  s = await st();
  check('SHIFT + pad 1 deletes hot cue 1', s.hot[0] === null, s.hot);

  // Manual loop
  await fire(0x90, 0x10, 0x7F); await fire(0x90, 0x10, 0x00);
  await sleep(600);
  await fire(0x90, 0x11, 0x7F); await fire(0x90, 0x11, 0x00);
  s = await st();
  const L1 = s.loop;
  check('LOOP IN then LOOP OUT makes a loop', L1.on && L1.out - L1.in > 0.4 && L1.out - L1.in < 0.8, L1);
  await sleep(1500); s = await st();
  check('playback stays inside the loop', s.pos >= L1.in - 0.05 && s.pos <= L1.out + 0.05, { pos: s.pos, loop: L1 });
  await fire(0x90, 0x53, 0x7F); s = await st();
  check('CUE/LOOP CALL ▶ doubles the loop', near(s.loop.out - s.loop.in, 2 * (L1.out - L1.in), 0.001), s.loop);
  await fire(0x90, 0x4D, 0x7F); await fire(0x90, 0x4D, 0x00); s = await st();
  check('RELOOP/EXIT leaves the loop', !s.loop.on, s.loop);

  // Beat loop and beat jump pads
  await fire(0x97, 0x64, 0x7F); await fire(0x97, 0x64, 0x00); s = await st();
  check('BEAT LOOP pad 5 makes a 4-beat loop on the grid', s.loop.on && s.loopBeats === 4 && near(s.loop.out - s.loop.in, 4 * 60 / 124, 0.002) && (() => { const x = (s.loop.in - s.firstBeat) / (60 / 124); return Math.abs(x - Math.round(x)) < 0.002; })(), s.loop);
  await fire(0x97, 0x64, 0x7F); await fire(0x97, 0x64, 0x00); s = await st();
  check('same pad again turns the loop off', !s.loop.on, s.loop);
  a = await st();
  await fire(0x97, 0x25, 0x7F); await fire(0x97, 0x25, 0x00);
  await sleep(30); b = await st();
  check('BEAT JUMP pad 6 jumps forward 4 beats', near(b.pos - a.pos, 4 * 60 / 124, 0.1), b.pos - a.pos);

  // Jog: pitch bend, then scratching while touched
  await fire(0x90, 0x0B, 0x7F); await sleep(50); s = await st();
  check('PLAY again pauses', !s.playing, s);
  a = await st();
  await fire(0x90, 0x36, 0x7F);
  for (let k = 0; k < 40; k++) await fire(0xB0, 0x22, 0x44); // 40 messages x +4 ticks = 160 ticks = 0.4 s of audio
  await sleep(250);
  await fire(0x90, 0x36, 0x00);
  b = await st();
  check('scratching moves the record with the jog wheel (~0.4 s)', near(b.pos - a.pos, 0.4, 0.06) && !b.playing, b.pos - a.pos);

  // Mixer from the controller
  await fire(0x90, 0x54, 0x7F); await fire(0x90, 0x54, 0x00); s = await st();
  check('headphone CUE button toggles cue on', s.pfl === true, s.pfl);
  await fire(0xB0, 0x0F, 0x00); await fire(0xB0, 0x2F, 0x00); s = await st();
  check('EQ LOW all the way down = kill', s.low === 0 && (await page.textContent('#lowV1')) === 'kill', s.low);
  const g = await page.evaluate(() => window.__app.deck1.ch.gLow.gain.value);
  await sleep(100);
  check('low band gain heading to zero', g < 0.5 || (await page.evaluate(() => window.__app.deck1.ch.gLow.gain.value)) < 0.05);

  // Library browse knob and LOAD protection while playing
  const sel0 = await page.evaluate(() => window.__app.Lib.sel);
  await fire(0xB6, 0x40, 0x01);
  check('browse knob moves the selection down', (await page.evaluate(() => window.__app.Lib.sel)) === Math.min(3, sel0 + 1));
  await fire(0xB6, 0x40, 0x7F);
  check('browse knob moves the selection up', (await page.evaluate(() => window.__app.Lib.sel)) === sel0);
  await page.evaluate(() => { const i = window.__app.Lib.view.findIndex((x) => /trap_test/.test(x.path)); window.__app.select(i); });
  await fire(0x90, 0x0B, 0x7F); await sleep(100);
  await fire(0x96, 0x46, 0x7F); await sleep(200);
  check('LOAD once while playing does not replace the song', (await st()).title === 'Test Groove 124' && /Press LOAD again/.test(await page.textContent('#toast')));
  await fire(0x96, 0x46, 0x7F);
  await page.waitForFunction(() => window.__app.deck1.track && window.__app.deck1.track.title === 'Trap Test' && window.__app.deck1.bpm, null, { timeout: 15000 });
  s = await st();
  check('LOAD twice loads the MP3', s.title === 'Trap Test' && !s.playing, s);
  check('MP3 BPM detected as 140', s.bpm === 140, s.bpm);
  check('MP3 first beat near 0.10 s (MP3 adds a little decoder delay)', near(s.firstBeat, 0.10, 0.04), s.firstBeat);
  await page.evaluate(() => { const i = window.__app.Lib.view.findIndex((x) => /Name Parse/.test(x.path)); window.__app.select(i); });
  await fire(0x96, 0x46, 0x7F);
  await page.waitForFunction(() => window.__app.deck1.track && window.__app.deck1.track.title === 'Name Parse' && window.__app.deck1.bpm, null, { timeout: 15000 });
  s = await st();
  check('98 BPM song detected as 98 with first beat at 0.40 s', s.bpm === 98 && near(s.firstBeat, 0.40, 0.012), s);
  await fire(0x97, 0x30, 0x7F); await fire(0x99, 0x30, 0x7F);
  check('sampler pads play without errors', errs.length === 0, errs);
  await fire(0x96, 0x46, 0x7F); await sleep(200);
  check('LOAD on the song already loaded does nothing', /already on deck 1/.test(await page.textContent('#toast')) && (await page.textContent('#title1')) === 'Name Parse');
  // A blocked LOAD only arms the override for the same song: pick another song, LOAD must still be blocked
  await fire(0x90, 0x0B, 0x7F); await sleep(50);
  await page.evaluate(() => { const i = window.__app.Lib.view.findIndex((x) => /Test Groove/.test(x.path)); window.__app.select(i); });
  await fire(0x96, 0x46, 0x7F); await sleep(50);
  await page.evaluate(() => { const i = window.__app.Lib.view.findIndex((x) => /trap_test/.test(x.path)); window.__app.select(i); });
  await fire(0x96, 0x46, 0x7F); await sleep(300);
  check('switching songs between LOAD presses does not replace the playing song', (await st()).title === 'Name Parse' && (await st()).playing);
  await fire(0x90, 0x0B, 0x7F); await sleep(50);

  await page.screenshot({ path: path.join(shots, 'app_1366.png'), fullPage: true });

  // Offline render: routing to speakers vs headphones, and the EQ, through the real graph builders.
  const off = await page.evaluate(async () => {
    const app = window.__app;
    const sr = 48000;
    const mk = async (secs) => {
      const c = new OfflineAudioContext(4, Math.round(sr * secs), sr);
      c.destination.channelInterpretation = 'discrete';
      await c.audioWorklet.addModule(app.srcURL('src-worklet'));
      return c;
    };
    const rms = (buf) => [0, 1, 2, 3].map((k) => { const d = buf.getChannelData(k); let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[i]; return Math.sqrt(s / d.length); });
    const tone = (n, f, amp) => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = amp * Math.sin(2 * Math.PI * f * i / sr); return a; };
    const routing = async (pfl, fader) => {
      const c = await mk(1.0);
      const o = app.makeOutputs(c); app.wireMerger(c, o, 4);
      o.hpCue.gain.value = 1; o.hpMaster.gain.value = 0;
      const L = tone(sr * 2, 440, 0.3), R = tone(sr * 2, 440, 0.3);
      const node = new AudioWorkletNode(c, 'deck-player', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { L, R, play: true } });
      const ch = app.buildChannel(c);
      node.connect(ch.input); ch.out.connect(o.master); ch.pfl.connect(o.cueBus);
      ch.pfl.gain.value = pfl ? 1 : 0; ch.fader.gain.value = fader;
      return rms(await c.startRendering());
    };
    const speakers = await routing(false, 1);
    const phones = await routing(true, 0);
    const eqTest = async (f, low) => {
      const c = await mk(0.5);
      const ch = app.buildChannel(c);
      const b = c.createBuffer(1, c.length, sr); b.copyToChannel(tone(c.length, f, 0.5), 0);
      const s = c.createBufferSource(); s.buffer = b; s.connect(ch.input);
      ch.gLow.gain.value = low; ch.out.connect(c.destination);
      s.start();
      const out = await c.startRendering(), d = out.getChannelData(0);
      let e = 0; const from = Math.round(sr * 0.2); for (let i = from; i < d.length; i++) e += d[i] * d[i];
      return 20 * Math.log10(Math.sqrt(e / (d.length - from)) / (0.5 / Math.SQRT2));
    };
    const flat = [];
    for (const f of [40, 250, 1000, 2500, 10000]) flat.push([f, await eqTest(f, 1)]);
    const killLow40 = await eqTest(40, 0), killLow10k = await eqTest(10000, 0);
    // Speed: play at 1.5x for 1 s and read the reported position
    const c = await mk(1.0);
    const clicks = new Float32Array(sr * 3);
    for (let k = 0; k < 6; k++) clicks[Math.round(k * 0.5 * sr) + 100] = 1; // a click every 0.5 s of song time
    const node = new AudioWorkletNode(c, 'deck-player', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { L: clicks, R: clicks.slice(), rate: 1.5, play: true } });
    node.connect(c.destination);
    const out = (await c.startRendering()).getChannelData(0);
    const hits = [];
    for (let i = 1; i < out.length; i++) if (Math.abs(out[i]) > 0.2 && (!hits.length || i - hits[hits.length - 1] > 1000)) hits.push(i);
    const gaps = hits.slice(1).map((h, k) => (h - hits[k]) / sr);
    return { speakers, phones, flat, killLow40, killLow10k, clickGaps: gaps };
  });
  console.log('  info offline', JSON.stringify(off));
  check('deck plays to speakers only (channels 1-2) when headphone cue is off', off.speakers[0] > 0.05 && off.speakers[2] < 1e-4, off.speakers);
  check('headphone cue with fader down goes to channels 3-4 only', off.phones[2] > 0.05 && off.phones[0] < 1e-4, off.phones);
  check('EQ is flat within 1 dB when all knobs are centered', off.flat.every(([, db]) => Math.abs(db) < 1), off.flat);
  check('LOW kill removes bass (>25 dB) but keeps highs', off.killLow40 < -25 && Math.abs(off.killLow10k) < 1, [off.killLow40, off.killLow10k]);
  check('player at 1.5x: clicks 0.5 s apart in the song come 0.333 s apart', off.clickGaps.length >= 2 && off.clickGaps.every((g) => near(g, 0.5 / 1.5, 0.002)), off.clickGaps);

  // Narrow window
  await page.setViewportSize({ width: 1024, height: 900 });
  await sleep(300);
  check('no sideways scrolling at 1024px', !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)));
  await page.screenshot({ path: path.join(shots, 'app_1024.png'), fullPage: true });
  check('no page errors overall', errs.length === 0, errs);

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
