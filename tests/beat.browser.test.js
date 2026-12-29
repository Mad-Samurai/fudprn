// End-to-end test of the beat maker in real headless Chrome with a simulated DDJ-FLX4.
// Usage: node tests/beat.browser.test.js index.html [screenshot folder]
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { FAKES, BRAVE, parseWav } = require('./fakes');

const file = process.argv[2], shots = process.argv[3] || 'test-output';
fs.mkdirSync(shots, { recursive: true });
const url = 'file://' + path.resolve(file);
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};
const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;
const pat = (s) => [...s].map((c) => (c === '.' ? 0 : c === 'X' ? 2 : 1));

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required', '--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-component-update']
  });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  await ctx.addInitScript(FAKES);
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  page.on('dialog', (d) => d.accept());
  const sleep = (ms) => page.waitForTimeout(ms);
  const fire = (...b) => page.evaluate((bytes) => window.__fake.fire(...bytes), b);
  const B = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__app.Beat.data)));
  const st = () => page.evaluate(() => { const b = window.__app.Beat; return { playing: b.playing, rec: b.rec, bar: b.bar, lane: b.lane, track: b.track, k: b.k, undo: b.undo.length, redo: b.redo.length }; });
  const led = (status, note) => page.evaluate(([s, n]) => window.__app.M.leds.get(s * 256 + n), [status, note]);
  // Renders a beat offline (the same way Export WAV does) and finds where each hit starts.
  const onsets = (beat, loops) => page.evaluate(async ([beat, loops]) => {
    const app = window.__app, out = await app.bmRenderLoop(app.bmFix(beat), loops, 44100);
    const pcm = new Int16Array((await out.blob.arrayBuffer()).slice(44)), sr = 44100, res = [];
    let quiet = sr;
    for (let i = 0; i < pcm.length / 2; i++) {
      const x = Math.abs(pcm[2 * i]) / 32768;
      if (x > 0.05 && quiet > sr * 0.02) res.push(+(i / sr).toFixed(4));
      quiet = x > 0.05 ? 0 : quiet + 1; // a hit must follow 20 ms below the threshold
    }
    return { onsets: res, secs: out.secs };
  }, [beat, loops]);

  await page.goto(url);
  await sleep(700);
  check('page loaded without errors', errs.length === 0, errs);
  await page.mouse.click(700, 300);
  await page.waitForFunction(() => window.__app.A.ctx && window.__app.A.ctx.state === 'running' && window.__app.A.master, null, { timeout: 5000 });

  // ---------- the view
  check('a Beat maker tab is in the header', await page.isVisible('#viewBeat'));
  await page.click('#viewBeat');
  await sleep(200);
  check('the beat maker shows and the decks hide', (await page.isVisible('#beatMain')) && !(await page.isVisible('#djMain')));
  check('16 drum rows with 16 steps each', (await page.$$eval('#bmGrid .lane', (r) => r.length)) === 16 && (await page.$$eval('#bmGrid .lane:first-child .cell', (c) => c.length)) === 16);
  check('three kits: Trap, Boom bap, House / EDM', JSON.stringify(await page.$$eval('#bmKit option', (o) => o.map((x) => x.textContent))) === JSON.stringify(['Trap', 'Boom bap', 'House / EDM']));
  check('12 instruments, strings and woodwinds included', await page.$$eval('#bmInst option', (o) => { const t = o.map((x) => x.textContent); return t.length === 12 && ['Strings', 'Violin', 'Cello', 'Pizzicato', 'Harp', 'Flute', 'Clarinet', 'Oboe', '808 Bass'].every((n) => t.includes(n)); }));
  let b = await B();
  check('the first beat is the Trap starter (kick on 1, snare on 3, hats rolling)', b.lanes[0].steps[0] === 1 && b.lanes[0].steps[10] === 1 && b.lanes[2].steps[8] === 1 && b.lanes[6].rolls[13] === 3 && b.tracks[0].notes.length === 3, b.lanes[0].steps.slice(0, 16));
  check('the 808 track has the starter bass, with a slide at the end', b.tracks[0].inst === '808' && b.tracks[0].notes.some((n) => n.s === 14 && n.m === 36));
  check('the keys are the 16 drum pads: soundboard has 16 sounds', (await page.$$eval('#bmBoard select', (s) => s.length)) === 16);

  // ---------- editing on screen
  const cell = (lane, c) => `#bmGrid .lane[data-lane="${lane}"] .cell[data-c="${c}"]`;
  await page.click(cell(4, 3));
  b = await B();
  check('clicking a square places a hit', b.lanes[4].steps[3] === 1 && (await page.getAttribute(cell(4, 3), 'class')).includes('on'));
  await page.click(cell(4, 3));
  check('clicking it again removes it', (await B()).lanes[4].steps[3] === 0);
  const box = async (sel) => (await page.locator(sel).boundingBox());
  const a = await box(cell(7, 0)), z = await box(cell(7, 5));
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
  for (let c = 1; c <= 5; c++) { const bb = await box(cell(7, c)); await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, { steps: 2 }); }
  await page.mouse.up();
  check('dragging along a row paints hits', JSON.stringify((await B()).lanes[7].steps.slice(0, 6)) === '[1,1,1,1,1,1]', (await B()).lanes[7].steps.slice(0, 8));
  void z;
  await page.click(cell(7, 2), { button: 'right' });
  check('right-click makes an accent', (await B()).lanes[7].steps[2] === 2);
  await page.click('#bmTools button[data-tool="3"]');
  await page.click(cell(7, 4));
  check('the Roll ×3 tool rolls a step, and shows ×3 on it', (await B()).lanes[7].rolls[4] === 3 && (await page.getAttribute(cell(7, 4), 'data-roll')) === '×3');
  await page.click('#bmTools button[data-tool="hit"]');
  const undoN = (await st()).undo;
  await page.click('#bmUndo');
  check('undo takes back the last edit', (await B()).lanes[7].rolls[4] === 1 && (await st()).undo === undoN - 1);
  await page.click('#bmRedo');
  check('redo puts it back', (await B()).lanes[7].rolls[4] === 3);
  await page.keyboard.press('Control+z');
  check('Ctrl+Z undoes too', (await B()).lanes[7].rolls[4] === 1);

  await page.click('#bmBars button[data-bars="2"]');
  b = await B();
  check('2 bars: bar 2 starts as a copy of bar 1', b.bars === 2 && b.lanes[0].steps[16] === 1 && b.lanes[0].steps[26] === 1 && b.tracks[0].notes.some((n) => n.s === 16));
  check('the bar picker shows bars 1 and 2', (await page.$$eval('#bmBarSel button', (x) => x.length)) === 2);
  await page.click('#bmBarSel button[data-bar="1"]');
  await page.click(cell(9, 1));
  b = await B();
  check('editing bar 2 changes only bar 2', b.lanes[9].steps[17] === 1 && b.lanes[9].steps[1] === 0);
  await page.click('#bmBarSel button[data-bar="0"]');

  await page.selectOption('#bmKit', 'house');
  b = await B();
  check('choosing a kit puts its 16 sounds on the pads', b.kit === 'house' && b.lanes[0].sound === 'house.kick' && b.lanes[15].sound === 'house.riser');
  await page.selectOption('#bmGrid .lane[data-lane="3"] .lsnd', 'trap.808');
  check('any row can take any sound (mix kits)', (await B()).lanes[3].sound === 'trap.808' && (await st()).lane === 3);
  await page.click('#bmGrid .lane[data-lane="3"] .lm');
  check('mute silences that row in the beat\'s mixer', await page.evaluate(() => { const g = window.__app.Beat.G.lanes[3].gain; return window.__app.Beat.data.lanes[3].mute && g.value < 0.5; }) || await page.evaluate(() => new Promise((r) => setTimeout(() => r(window.__app.Beat.G.lanes[3].gain.value < 0.05), 150))));
  await page.click('#bmGrid .lane[data-lane="3"] .lm');
  await page.selectOption('#bmKit', 'trap');

  // ---------- timing, checked on offline renders (the same path Export WAV uses)
  const delay = await page.evaluate(() => window.__app.bmChainDelay(44100));
  check('the mixer\'s look-ahead is measured (a few ms)', delay > 0.002 && delay < 0.03, delay);
  const kickBeat = { bpm: 120, bars: 1, swing: 50, kit: 'trap', lanes: [{ sound: 'trap.rim', vol: 0.9, steps: pat('x...x...x...x...') }], tracks: [] };
  let o = await onsets(kickBeat, 1);
  check('hits land on the beat at 120 BPM (0, 0.5, 1.0, 1.5 s), within 2 ms', o.onsets.length === 4 && [0, 0.5, 1, 1.5].every((t, i) => near(o.onsets[i], t, 0.002)), o.onsets);
  o = await onsets(Object.assign({}, kickBeat, { swing: 75, lanes: [{ sound: 'trap.rim', vol: 0.9, steps: pat('xxxx............') }] }), 1);
  check('swing 75% pushes every other 16th late (0, 0.1875, 0.25, 0.4375 s)', o.onsets.length === 4 && [0, 0.1875, 0.25, 0.4375].every((t, i) => near(o.onsets[i], t, 0.002)), o.onsets);
  o = await onsets(Object.assign({}, kickBeat, { lanes: [{ sound: 'trap.rim', vol: 0.9, steps: pat('x...............'), rolls: [3] }] }), 1);
  check('a ×3 roll plays three hits inside one step', o.onsets.length === 3 && [0, 0.125 / 3, 0.25 / 3].every((t, i) => near(o.onsets[i], t, 0.002)), o.onsets);
  o = await onsets(Object.assign({}, kickBeat, { bars: 2, lanes: [{ sound: 'trap.rim', vol: 0.9, steps: pat('x...x...x...x...x...x...x...x...') }] }), 2);
  check('2 bars × 2 loops = 16 hits over 8 s, plus any ring-out', o.onsets.length === 16 && near(o.onsets[15], 7.5, 0.003) && o.secs >= 8 && o.secs < 11, { n: o.onsets.length, last: o.onsets[15], secs: o.secs });
  const pitchOf = (beat) => page.evaluate(async (beat) => {
    const app = window.__app, out = await app.bmRenderLoop(app.bmFix(beat), 1, 44100), pcm = new Int16Array((await out.blob.arrayBuffer()).slice(44));
    const sr = 44100, x = new Float32Array(16384); for (let i = 0; i < x.length; i++) x[i] = pcm[2 * (Math.round(0.4 * sr) + i)] / 32768;
    let best = 0, lag = 0, dipped = false;
    for (let L = 20; L < 1500; L++) { let s = 0, e1 = 0, e2 = 0; for (let i = 0; i + L < x.length; i += 2) { s += x[i] * x[i + L]; e1 += x[i] * x[i]; e2 += x[i + L] * x[i + L]; } const r = s / Math.sqrt(e1 * e2 + 1e-12); if (r < 0) dipped = true; if (dipped && r > best) { best = r; lag = L; } }
    return lag ? sr / lag : 0;
  }, beat);
  const f808 = await pitchOf({ bpm: 120, bars: 1, kit: 'trap', key: 9, lanes: [], tracks: [{ inst: '808', oct: 1, vol: 0.9, notes: [{ s: 0, l: 16, m: 33 }] }] });
  check('an 808 note plays at its pitch (A1 = 55 Hz)', near(f808, 55, 1.2), f808);
  const fFlute = await pitchOf({ bpm: 120, bars: 1, kit: 'trap', lanes: [], tracks: [{ inst: 'flute', oct: 4, vol: 0.9, notes: [{ s: 0, l: 16, m: 69 }] }] });
  check('a flute note plays at its pitch (A4 = 440 Hz)', near(fFlute, 440, 6), fFlute);

  // ---------- export
  await page.evaluate(() => { window.__app.Lib.dir = window.__fakeDir('Music'); });
  await page.fill('#bmName', 'Test Beat');
  await page.selectOption('#bmLoops', '2');
  await page.click('#bmExport');
  await page.waitForFunction(() => /Exported/.test(document.getElementById('bmStatus').textContent), null, { timeout: 20000 });
  const exp = await page.evaluate(() => { const f = window.__files['Music/Beats/Test Beat 140 BPM.wav']; return f && { closed: f.closed, size: f.size, head: Array.from(f.bytes.slice(0, 44)) }; });
  const w = exp && parseWav(Buffer.concat([Buffer.from(exp.head), Buffer.alloc(Math.max(0, exp.size - 44))]));
  check('Export WAV saves into a Beats folder inside the music folder', !!exp && exp.closed && exp.size > 100000, exp && { size: exp.size, closed: exp.closed });
  check('the export is a valid 16-bit stereo WAV with matching sizes', !!w && w.riff === 'RIFF' && w.wave === 'WAVE' && w.pcm === 1 && w.ch === 2 && w.bits === 16 && w.dataSize === exp.size - 44 && w.riffSize === exp.size - 8, w);
  check('2 loops of the 2-bar beat at 140 BPM is about 6.9 s plus the ring-out', !!w && w.secs > 6.8 && w.secs < 10, w && w.secs);
  const libItem = await page.evaluate(() => window.__app.Lib.items.find((i) => i.path === 'Beats/Test Beat 140 BPM.wav'));
  check('the exported beat is in the library with its BPM', !!libItem && libItem.bpm === 140, libItem);
  await page.click('#bmExport');
  await page.waitForFunction(() => /\(2\)/.test(document.getElementById('bmStatus').textContent), null, { timeout: 20000 });
  check('exporting again keeps the first file (the new one is numbered)', await page.evaluate(() => !!window.__files['Music/Beats/Test Beat 140 BPM (2).wav'] && !!window.__files['Music/Beats/Test Beat 140 BPM.wav']));

  // ---------- playing live, and the FLX4
  await page.click('#bmPlay');
  await sleep(700);
  let s = await st();
  check('▶ Play starts the beat', s.playing && s.k > 4, s);
  check('the left PLAY light is on while the beat plays', (await led(0x90, 0x0B)) === 0x7F);
  check('the playhead moves on screen', (await page.$$eval('#bmGrid .cell.ph', (c) => c.length)) === 16);
  await fire(0x90, 0x0B, 0x7F); await fire(0x90, 0x0B, 0x00); await sleep(100);
  check('left PLAY on the FLX4 stops it', !(await st()).playing);
  check('the left PLAY light goes off', (await led(0x90, 0x0B)) === 0);
  await fire(0x98, 0x36, 0x7F); await fire(0x98, 0x36, 0x00); await sleep(50);
  check('SHIFT + drum pad 7 picks row 7 for the step buttons', (await st()).lane === 6);
  const before = (await B()).lanes[6].steps.slice(0, 16);
  await fire(0x97, 0x03, 0x7F); await fire(0x97, 0x03, 0x00);
  await fire(0x99, 0x00, 0x7F); await fire(0x99, 0x00, 0x00);
  await sleep(50);
  let after = (await B()).lanes[6].steps;
  check('HOT CUE pads are step buttons: left pad 4 = step 4, right pad 1 = step 9', after[3] === (before[3] ? 0 : 1) && after[8] === (before[8] ? 0 : 1), { before, after: after.slice(0, 16) });
  check('the step buttons light up to match', (await led(0x97, 0x03)) === (after[3] ? 0x7F : 0) && (await led(0x99, 0x00)) === (after[8] ? 0x7F : 0));
  await fire(0x98, 0x03, 0x7F); await fire(0x98, 0x03, 0x00); await sleep(30);
  after = (await B()).lanes[6].steps;
  check('SHIFT + step button toggles an accent', after[3] === 2 || (before[3] === 0 && after[3] === 2), after[3]);
  await fire(0x91, 0x0C, 0x7F); await fire(0x91, 0x0C, 0x00); await sleep(30);
  check('right CUE is undo', (await B()).lanes[6].steps[3] !== 2);
  await fire(0x90, 0x53, 0x7F); await sleep(30);
  check('CALL ▶ goes to the next bar', (await st()).bar === 1);
  await fire(0x90, 0x51, 0x7F); await sleep(30);
  check('CALL ◀ goes back', (await st()).bar === 0);
  await fire(0xB6, 0x40, 0x01); await sleep(30);
  check('the browse knob picks the next drum row', (await st()).lane === 7);
  await fire(0xB6, 0x64, 0x01); await sleep(30);
  check('SHIFT + browse picks the next note track', (await st()).track === 1);
  await fire(0xB6, 0x64, 0x7F); await sleep(30);
  check('… and back', (await st()).track === 0);
  await fire(0x97, 0x20, 0x7F); await fire(0x97, 0x20, 0x00); await sleep(30);
  check('BEAT JUMP pads play the soundboard', await page.evaluate(() => window.__app.Beat.flashFx.has(0)));

  // finger drumming: with Rec on, a pad hit lands on the step that was playing when it was hit
  await page.evaluate(() => { const app = window.__app, d = app.bmBlank('trap'); d.bpm = 100; app.bmSetData(d, false); });
  await page.click('#bmRec');
  await sleep(300);
  s = await st();
  check('● Rec starts the beat and records', s.playing && s.rec, s);
  const hitAt = (lane, targetStep) => page.evaluate(async ([lane, target]) => {
    const app = window.__app, Bt = app.Beat, len = Bt.data.bars * 16;
    // wait until the step we want is the one being heard, then hit the pad
    for (let guard = 0; guard < 4000; guard++) {
      const th = app.bmHeardAt(performance.now()), k = app.bmNearest(th);
      if (k % len === target && Math.abs(th - app.bmTime(k)) < 0.012) { window.__fake.fire(0x97, 0x30 + lane, 0x7F); window.__fake.fire(0x97, 0x30 + lane, 0x00); return { k, err: th - app.bmTime(k) }; }
      await new Promise((r) => setTimeout(r, 2));
    }
    return null;
  }, [lane, targetStep]);
  const h1 = await hitAt(0, 4), h2 = await hitAt(0, 11), h3 = await hitAt(1, 14);
  b = await B();
  check('pad hits are recorded on the steps they were played on', !!(h1 && h2 && h3) && b.lanes[0].steps[4] === 1 && b.lanes[0].steps[11] === 1 && b.lanes[1].steps[14] === 1 && b.lanes[0].steps.filter((x) => x).length === 2, { h1, h2, h3, lane0: b.lanes[0].steps.slice(0, 16), lane1: b.lanes[1].steps.slice(0, 16) });
  // keyboard mode: a held pad records a note with its length
  await page.evaluate(async () => {
    const app = window.__app, Bt = app.Beat, len = Bt.data.bars * 16;
    for (let g = 0; g < 4000; g++) { const k = app.bmNearest(app.bmHeardAt(performance.now())); if (k % len === 2) break; await new Promise((r) => setTimeout(r, 2)); }
    window.__fake.fire(0x97, 0x44, 0x7F); // bottom-left pad in KEYBOARD mode = the key note
    const end = app.bmTime(app.bmNearest(app.bmHeardAt(performance.now())) + 3);
    while (app.bmHeardAt(performance.now()) < end) await new Promise((r) => setTimeout(r, 2));
    window.__fake.fire(0x97, 0x44, 0x00);
  });
  await sleep(50);
  b = await B();
  const rn = b.tracks[0].notes.find((n) => n.m === 33);
  check('KEYBOARD pads record notes in the key (bottom-left = A1 on the 808), with their length', !!rn && rn.s === 2 && rn.l === 3, b.tracks[0].notes);
  // note repeat (BEAT LOOP mode): hold a pad, the drum repeats every 16th and gets recorded
  await fire(0x97, 0x66, 0x7F); await sleep(700); await fire(0x97, 0x66, 0x00);
  b = await B();
  check('holding a BEAT LOOP pad repeats the drum on every 16th (and records it)', b.lanes[6].steps.filter((x) => x).length >= 4, b.lanes[6].steps.slice(0, 16));
  await page.click('#bmRec');
  await page.click('#bmPlay');
  await sleep(100);
  s = await st();
  check('Rec and Play off again', !s.playing && !s.rec, s);
  const undoBefore = (await st()).undo;
  await page.click('#bmUndo');
  check('undo takes back a whole recorded pass', (await st()).undo === undoBefore - 1);

  // ---------- saving in the app
  await page.evaluate(() => { const app = window.__app; app.bmSetData(app.bmStarter('boombap'), false); });
  await page.fill('#bmName', 'Dusty One');
  await page.click('#bmSave');
  await page.waitForFunction(() => /Saved/.test(document.getElementById('bmStatus').textContent));
  check('Save keeps the beat in the app (My beats lists it)', await page.$$eval('#bmOpen option', (o) => o.some((x) => /Dusty One · 90 BPM/.test(x.textContent))));
  await page.selectOption('#bmNew', 'blank:house');
  await sleep(100);
  check('New beat… starts an empty beat with the chosen kit', await page.evaluate(() => { const d = window.__app.Beat.data; return d.kit === 'house' && d.lanes.every((l) => l.steps.every((x) => !x)); }));
  const savedId = await page.$$eval('#bmOpen option', (o) => o.find((x) => /Dusty One/.test(x.textContent)).value);
  await page.selectOption('#bmOpen', savedId);
  await page.waitForFunction(() => window.__app.Beat.data.name === 'Dusty One');
  b = await B();
  check('My beats opens it again, just as it was', b.kit === 'boombap' && b.bpm === 90 && b.swing === 58 && b.lanes[2].steps[4] === 1);
  await sleep(600); // autosave
  await page.reload();
  await sleep(800);
  check('after a reload the beat maker is still on screen with the same beat', (await page.isVisible('#beatMain')) && (await page.evaluate(() => window.__app.Beat.data.name)) === 'Dusty One');
  await page.mouse.click(700, 400);
  await page.waitForFunction(() => window.__app.A.ctx && window.__app.A.ctx.state === 'running');

  // ---------- back to the DJ view
  await page.click('#viewDJ');
  await sleep(150);
  check('the DJ view comes back', (await page.isVisible('#djMain')) && !(await page.isVisible('#beatMain')));
  check('the soundboard and keyboard pad lights are cleared', (await led(0x97, 0x20)) === 0 && (await led(0x97, 0x44)) === 0);
  check('the sampler pad lights are back on for the DJ view', (await led(0x97, 0x30)) === 0x7F);
  await fire(0x97, 0x30, 0x7F); await fire(0x97, 0x30, 0x00);
  await fire(0x99, 0x30, 0x7F); await fire(0x99, 0x30, 0x00);
  await sleep(50);
  check('SAMPLER pads in the DJ view play the beat maker\'s sounds without errors', errs.length === 0, errs);
  await fire(0x90, 0x0B, 0x7F); await fire(0x90, 0x0B, 0x00); await sleep(50);
  check('in the DJ view, left PLAY is the deck again (the beat maker stays stopped)', !(await st()).playing);

  // ---------- layout
  await page.click('#viewBeat');
  await sleep(200);
  for (const wd of [1920, 1366, 1024, 800]) {
    await page.setViewportSize({ width: wd, height: 1000 });
    await sleep(250);
    check(`beat maker: no sideways scrolling at ${wd}px`, !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)));
    if (shots) await page.screenshot({ path: path.join(shots, `beat_${wd}.png`), fullPage: true });
  }
  check('no page errors', errs.length === 0, errs);

  // ---------- Brave with its default settings: Export WAV downloads the beat
  const bctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  await bctx.addInitScript(FAKES);
  await bctx.addInitScript(BRAVE);
  const bp = await bctx.newPage();
  const berrs = [];
  bp.on('pageerror', (e) => berrs.push(String(e)));
  await bp.goto(url); await bp.waitForTimeout(600);
  await bp.mouse.click(700, 400);
  await bp.click('#viewBeat');
  await bp.fill('#bmName', 'Brave Beat');
  await bp.selectOption('#bmLoops', '1');
  const [dl] = await Promise.all([bp.waitForEvent('download', { timeout: 20000 }), bp.click('#bmExport')]);
  const bw = parseWav(fs.readFileSync(await dl.path()));
  check('Brave: Export WAV downloads "<name> <BPM> BPM.wav"', dl.suggestedFilename() === 'Brave Beat 140 BPM.wav', dl.suggestedFilename());
  check('Brave: the download is a valid WAV of one loop plus the ring-out', bw.riff === 'RIFF' && bw.pcm === 1 && bw.ch === 2 && bw.dataSize === bw.size - 44 && bw.secs > 1.7 && bw.secs < 5 && bw.rms > 0.01, bw);
  await bp.waitForFunction(() => /Exported/.test(document.getElementById('bmStatus').textContent));
  check('Brave: the beat is added to the library', await bp.evaluate(() => window.__app.Lib.items.some((i) => i.path === 'Beats/Brave Beat 140 BPM.wav' && i.file && i.bpm === 140)));
  check('Brave: no page errors', berrs.length === 0, berrs);
  await bctx.close();

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
