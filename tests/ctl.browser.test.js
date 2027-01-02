// The on-screen FLX4: layout and fullscreen, light-up, SHIFT labels, pads in every mode, the buttons that follow the FLX4's
// labels, BEAT FX, PAD FX, SMART CFX, SMART FADER, KEY SHIFT, master CUE, the tour (and what it learns) and the mic input.
// Real headless Chrome with a simulated DDJ-FLX4, a fake microphone and generated test songs.
// Usage: node tests/ctl.browser.test.js index.html <test songs folder> [screenshot folder]
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const file = process.argv[2], music = process.argv[3], shots = process.argv[4] || 'test-output';
fs.mkdirSync(shots, { recursive: true });
const url = 'file://' + path.resolve(file);
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};
const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;

const { FAKES } = require('./fakes');

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-component-update']
  });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await ctx.grantPermissions(['microphone']);
  await ctx.addInitScript(FAKES);
  // The fake microphone shows up as the FLX4's input ("Line (DDJ-FLX4)", as on Windows), unless a test turns that off.
  await ctx.addInitScript(() => {
    window.__flx4Mic = true;
    const md = navigator.mediaDevices;
    if (!md || !md.enumerateDevices) return;
    const orig = md.enumerateDevices.bind(md);
    md.enumerateDevices = async () => {
      const list = await orig();
      if (!window.__flx4Mic) return list;
      const ins = list.filter((x) => x.kind === 'audioinput' && x.deviceId !== 'default' && x.deviceId !== 'communications');
      const pick = ins[ins.length - 1];
      return list.map((x) => (x === pick ? { kind: x.kind, deviceId: x.deviceId, groupId: x.groupId, label: 'Line (DDJ-FLX4)' } : x));
    };
  });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  const fire = (...b) => page.evaluate((bytes) => window.__fake.fire(...bytes), b);
  const press = async (st, n) => { await fire(st, n, 0x7F); await fire(st, n, 0x00); };
  const sleep = (ms) => page.waitForTimeout(ms);
  const hi14 = (v) => { const x = Math.round(v * 16383); return [x >> 7, x & 127]; };
  const cc14 = async (ch, msb, v) => { const [a, b] = hi14(v); await fire(0xB0 + ch, msb, a); await fire(0xB0 + ch, msb + 0x20, b); };
  const st = (n = 1) => page.evaluate((k) => {
    const d = window.__app.decks[k - 1];
    return { pos: window.__app.posNow(d), playing: d.playing, hot: d.hot.slice(), loop: Object.assign({}, d.loop), loopBeats: d.loopBeats, bpm: d.bpm, rate: d.rate,
      sync: d.sync, keyShift: d.keyShift || 0, firstBeat: d.firstBeat, track: d.track && d.track.path };
  }, n);
  const ctl = () => page.evaluate(() => { const C = window.__app.CTL; return { mode: C.mode.slice(), adj: C.adj.slice(), latch: C.latch.slice(), lastHot: C.lastHot.slice(), browseFocus: C.browseFocus, levels: Object.assign({}, C.levels) }; });
  const fx = () => page.evaluate(() => { const F = window.__app.FXS; return { sel: F.sel, on: F.on, lever: F.lever, depth: F.depth, tap: F.tap, beatOf: Object.assign({}, F.beatOf), smartCfx: F.smartCfx, cfxPreset: F.cfxPreset, smartFader: F.smartFader, masterCue: F.masterCue, padOn: F.padOn.slice(), micState: F.micState, micIsMix: F.micIsMix, releasing: !!F.releasing }; });
  const has = (sel, c) => page.evaluate(([s, k]) => { const e = document.querySelector(s); return !!e && e.classList.contains(k); }, [sel, c]);
  const text = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return e ? e.textContent : null; }, sel);
  const padTxt = (n, i) => page.evaluate(([a, b]) => { const e = document.getElementById(`hot${a}_${b}`); return [e.firstChild.textContent, e.lastChild.textContent, e.classList.contains('lit')]; }, [n, i]);
  const selectSong = (re) => page.evaluate((src) => { const r = new RegExp(src); const i = window.__app.Lib.view.findIndex((x) => r.test(x.path)); window.__app.select(i); return i; }, re.source);
  // What an effect unit in a slot is doing: slot '1', '2' (the decks) or 'm' (the whole mix); key like 'beat:echo' or 'pad:roll'.
  const unit = (slot, key) => page.evaluate(([sl, k]) => {
    const A = window.__app.A, s = sl === 'm' ? A.mfx : window.__app.decks[+sl - 1].fxSlot, u = s && s.units.get(k);
    return u ? { on: u.on, send: u.send.gain.value, wet: u.wet.gain.value, dry: s.dry.gain.value } : null;
  }, [slot, key]);

  // ---------- layout: the controller keeps the FLX4's shape at every window size, with the deck screens beside it
  const geom = () => page.evaluate(() => {
    const r = (el) => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
    const c = r(document.getElementById('ctl'));
    let out = 0;
    document.querySelectorAll('#ctl .pad, #ctl .cb, #ctl .kn, #ctl .jog').forEach((e) => { const b = r(e); if (b.x < c.x - 2 || b.r > c.r + 2 || b.y < c.y - 2 || b.b > c.b + 2) out++; });
    return { ctl: c, d1: r(document.getElementById('deck1')), d2: r(document.getElementById('deck2')), hdr: document.querySelector('body > header').getBoundingClientRect().height,
      stack: document.getElementById('djMain').classList.contains('stack'), sw: document.documentElement.scrollWidth, iw: innerWidth, out,
      pad: r(document.getElementById('hot1_0')) };
  });
  await page.goto(url);
  await sleep(700);
  check('page loaded without errors', errs.length === 0, errs);
  check('the old mixer panel is gone and the on-screen FLX4 is there', !(await page.$('#mixer')) && !!(await page.$('#ctl #jog1')) && !!(await page.$('#ctl #jog2')) && !!(await page.$('#ctl #xfader')));
  for (const [w, h, wantStack] of [[2560, 1326, false], [1920, 1080, false], [1366, 768, true]]) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(350);
    const g = await geom();
    console.log(`  info ${w}x${h}`, JSON.stringify({ ctl: [Math.round(g.ctl.w), Math.round(g.ctl.h)], d1: Math.round(g.d1.w), hdr: g.hdr, stack: g.stack }));
    check(`${w}x${h}: the controller keeps the FLX4's shape (1800:1017)`, near(g.ctl.w / g.ctl.h, 1800 / 1017, 0.02), g.ctl.w / g.ctl.h);
    check(`${w}x${h}: every control sits inside the controller`, g.out === 0, g.out);
    check(`${w}x${h}: nothing runs off the side of the window`, g.sw <= g.iw, [g.sw, g.iw]);
    check(`${w}x${h}: the pads are square`, near(g.pad.w, g.pad.h, 1.5), g.pad);
    check(`${w}x${h}: ${wantStack ? 'small window: the deck screens go above the controller' : 'deck screens on either side of the controller'}`,
      wantStack ? g.stack : (!g.stack && g.d1.r <= g.ctl.x + 1 && g.d2.x >= g.ctl.r - 1), { stack: g.stack, d1r: g.d1.r, cx: g.ctl.x, d2x: g.d2.x, cr: g.ctl.r });
    if (!wantStack) check(`${w}x${h}: the top bar stays one line`, g.hdr <= 64, g.hdr);
    if (w === 2560) check('2560x1326 (your window): the controller is big, at least 1300 px wide', g.ctl.w >= 1300, g.ctl.w);
    await page.screenshot({ path: path.join(shots, `ctl-${w}x${h}.png`) });
  }
  await page.setViewportSize({ width: 1920, height: 1080 });
  await sleep(300);
  check('REC and the DJ score are in the top bar', await page.evaluate(() => !!document.querySelector('body > header #btnRec') && !!document.querySelector('body > header #scoreBox')));
  check('an idle REC status takes no room', await page.evaluate(() => getComputedStyle(document.getElementById('recStatus')).display === 'none'));

  // fullscreen: the button and the F key
  await page.click('#btnFull');
  await sleep(400);
  const fsOn = await page.evaluate(() => !!document.fullscreenElement);
  check('Fullscreen button fills the screen', fsOn);
  check('…and its label says how to leave', /Exit fullscreen/.test(await text('#btnFull')), await text('#btnFull'));
  await page.keyboard.press('f');
  await sleep(400);
  check('F leaves fullscreen', !(await page.evaluate(() => !!document.fullscreenElement)));
  await page.keyboard.press('f');
  await sleep(400);
  check('F goes fullscreen again', await page.evaluate(() => !!document.fullscreenElement));
  await page.evaluate(() => document.exitFullscreen());
  await sleep(300);

  // ---------- light-up: every message from the FLX4 lights its control on screen for a moment
  const litAfter = (bytes, sel) => page.evaluate(([b, s]) => { window.__fake.fire(...b); return document.querySelector(s).classList.contains('hit'); }, [bytes, sel]);
  check('PLAY on the FLX4 lights PLAY on screen', await litAfter([0x90, 0x0B, 0x7F], '#play1'));
  await fire(0x90, 0x0B, 0);
  check('deck 2 CUE lights deck 2 CUE', await litAfter([0x91, 0x0C, 0x7F], '#cue2'));
  await fire(0x91, 0x0C, 0);
  check('a TRIM knob lights its knob', await litAfter([0xB0, 0x04, 0x40], '#kn_trim1'));
  check('the LOW knob (low byte) lights it too', await litAfter([0xB1, 0x2F, 0x00], '#kn_low2'));
  check('turning a jog wheel lights it', await litAfter([0xB0, 0x21, 0x41], '#jog1'));
  check('the crossfader lights', await litAfter([0xB6, 0x1F, 0x40], '#xf_xfader'));
  check('BEAT FX ON/OFF lights (the press itself turns it on)', await litAfter([0x94, 0x47, 0x7F], '#fxOn'));
  await fire(0x94, 0x47, 0);
  await sleep(150);
  await fire(0x94, 0x47, 0x7F); await fire(0x94, 0x47, 0); // back off
  await sleep(450);
  check('the light goes out after a moment', !(await has('#play1', 'hit')) && !(await has('#kn_trim1', 'hit')));
  // pads: a pad message also shows which mode the FLX4's pads are in
  check('a BEAT JUMP pad lights pad 1', await litAfter([0x97, 0x20, 0x7F], '#hot1_0'));
  await fire(0x97, 0x20, 0);
  let c = await ctl();
  check('…and the screen switches deck 1 to BEAT JUMP', c.mode[0] === 'jump', c.mode);
  check('BEAT JUMP pads read −1 … +8 beats', JSON.stringify((await padTxt(1, 0)).slice(0, 2)) === '["−1","beats"]' && (await padTxt(1, 7))[0] === '+8', [await padTxt(1, 0), await padTxt(1, 7)]);
  await press(0x99, 0x63);
  c = await ctl();
  check('a BEAT LOOP pad on deck 2 switches deck 2 to BEAT LOOP', c.mode[1] === 'loop', c.mode);
  check('BEAT LOOP pads read 1/4 … 32 beats', (await padTxt(2, 0))[0] === '1/4' && (await padTxt(2, 7))[0] === '32', [await padTxt(2, 0), await padTxt(2, 7)]);
  check('the deck screen names the pad mode', /BEAT LOOP/.test(await text('#padTxt2')), await text('#padTxt2'));
  await press(0x90, 0x6F); // SHIFT + SAMPLER on the FLX4 = KEY SHIFT
  c = await ctl();
  check('SHIFT + SAMPLER on the FLX4 puts deck 1\'s pads in KEY SHIFT', c.mode[0] === 'key', c.mode);
  check('KEY SHIFT pads read +1 … +4 and ±0 … −3', (await padTxt(1, 0))[0] === '+1' && (await padTxt(1, 4))[0] === '±0' && (await padTxt(1, 7))[0] === '−3', [await padTxt(1, 0), await padTxt(1, 4), await padTxt(1, 7)]);
  check('the mode button lights (SAMPLER, in its SHIFT color)', await has('#pm1_smp', 'on') && await has('#pm1_smp', 'alt'));

  // ---------- SHIFT: the boxed labels swap in while SHIFT is held
  const shiftShown = () => page.evaluate(() => { const l = [...document.querySelectorAll('#ctl .cl.d1 .ls')].find((e) => e.textContent === 'ACTIVE'); return getComputedStyle(l).display; });
  check('ACTIVE (SHIFT + 4 BEAT/EXIT) is hidden normally', (await shiftShown()) === 'none');
  await fire(0x90, 0x3F, 0x7F);
  check('holding SHIFT on the FLX4 shows deck 1\'s SHIFT labels', (await shiftShown()) !== 'none' && await has('#ctl', 'sh1') && !(await has('#ctl', 'sh2')));
  check('…and lights SHIFT on screen', await has('#shift1', 'on'));
  check('…and the mixer\'s SHIFT labels (SHIFT works for both sides there)', await has('#ctl', 'shx'));
  await fire(0x90, 0x3F, 0x00);
  check('letting go of SHIFT swaps them back', (await shiftShown()) === 'none' && !(await has('#ctl', 'sh1')));
  await page.click('#shift2');
  check('clicking SHIFT on screen keeps it on (deck 2)', await has('#ctl', 'sh2'));
  await page.click('#pm2_fx1');
  c = await ctl();
  check('SHIFT (on screen) + PAD FX1 = PAD FX2', c.mode[1] === 'fx2', c.mode);
  check('…and the on-screen SHIFT lets go after use', !c.latch[1] && !(await has('#ctl', 'sh2')));
  check('PAD FX2 pads show each effect and its length', (await padTxt(2, 0))[0] === 'PING' && (await padTxt(2, 0))[1] === '1/4', await padTxt(2, 0));
  await page.evaluate(() => window.__app.setKbDeck(window.__app.deck1));
  await page.keyboard.down('Shift');
  check('the keyboard\'s Shift key shows SHIFT labels for the keyboard\'s deck', await has('#ctl', 'sh1'));
  await page.keyboard.up('Shift');
  check('…until it\'s let go', !(await has('#ctl', 'sh1')));

  // ---------- hover help
  await page.hover('#play1');
  await sleep(100);
  let tip = await page.evaluate(() => { const t = document.getElementById('ctlTip'); return { shown: !t.hidden, text: t.textContent }; });
  check('pointing at PLAY explains it', tip.shown && /PLAY\/PAUSE/.test(tip.text) && /Plays or pauses/.test(tip.text), tip);
  await page.hover('#kn_micLevel');
  await sleep(100);
  tip = await page.evaluate(() => document.getElementById('ctlTip').textContent);
  check('pointing at MIC LEVEL says the FLX4 mixes the mic itself', /MIC LEVEL/.test(tip) && /inside the FLX4/.test(tip), tip);
  await page.hover('#hot1_1');
  await sleep(100);
  tip = await page.evaluate(() => document.getElementById('ctlTip').textContent);
  check('pointing at a KEY SHIFT pad says what it does', /semitones? up/.test(tip), tip);
  await page.mouse.move(5, 1070);

  // ---------- library and audio, then songs on both decks
  await page.setInputFiles('#dirInput', music);
  await page.waitForFunction(() => window.__app.Lib.items.length >= 6 && /ready/.test(document.getElementById('libStatus').textContent), null, { timeout: 20000 });
  await page.evaluate(() => window.__app.startAudio());
  await page.waitForFunction(() => window.__app.A.ctx && window.__app.A.ctx.state === 'running' && window.__app.A.recNode && window.__app.A.mfx, null, { timeout: 8000 });
  check('audio running, with a BEAT FX slot on the whole mix and on each deck', await page.evaluate(() => !!(window.__app.A.mfx && window.__app.deck1.fxSlot && window.__app.deck2.fxSlot && window.__app.deck1.smart)));
  await selectSong(/Test Groove/);
  await press(0x96, 0x46);
  await page.waitForFunction(() => window.__app.deck1.bpm, null, { timeout: 15000 });
  await selectSong(/AIFF Groove/);
  await press(0x96, 0x47);
  await page.waitForFunction(() => window.__app.deck2.bpm, null, { timeout: 15000 });
  let s1 = await st(1), s2 = await st(2);
  check('test songs on both decks (124 and 126 BPM)', s1.bpm === 124 && s2.bpm === 126, [s1.bpm, s2.bpm]);

  // ---------- KEY SHIFT: pads move the key at the same tempo
  const sentToPlayer = await page.evaluate(() => {
    const d = window.__app.deck1, got = [], orig = d.node.port.postMessage.bind(d.node.port);
    d.node.port.postMessage = (m, t) => { got.push(m); return orig(m, t); };
    window.__fake.fire(0x97, 0x71, 0x7F); window.__fake.fire(0x97, 0x71, 0x00); // KEY SHIFT pad 2 = +2
    d.node.port.postMessage = orig;
    return got.filter((m) => m.type === 'keyShift');
  });
  s1 = await st(1);
  check('KEY SHIFT pad 2 moves deck 1 up 2 semitones', s1.keyShift === 2, s1.keyShift);
  check('…and tells the player', sentToPlayer.length === 1 && sentToPlayer[0].semis === 2, sentToPlayer);
  check('…the deck screen shows Key +2', await page.evaluate(() => !document.getElementById('kshift1').hidden && document.getElementById('kshift1').textContent === 'Key +2'));
  check('…and pad 2 lights', (await padTxt(1, 1))[2] && !(await padTxt(1, 0))[2]);
  const kt = await page.evaluate(() => [window.__app.keyText({ track: { tagKey: '8A', path: 'x' }, keyShift: 2 }), window.__app.keyText({ track: { tagKey: '8A', path: 'x' }, keyShift: -3 }), window.__app.keyText({ track: { tagKey: '8B', path: 'x' }, keyShift: 1 }), window.__app.keyText({ track: { tagKey: '8A', path: 'x' }, keyShift: 0 })]);
  check('the key shown follows KEY SHIFT (8A +2 = 10A, 8A −3 = 11A, 8B +1 = 3B)', JSON.stringify(kt) === '["10A","11A","3B","8A"]', kt);
  await press(0x97, 0x74); // pad 5 = ±0
  s1 = await st(1);
  check('pad 5 puts the song back in its own key', s1.keyShift === 0 && await page.evaluate(() => document.getElementById('kshift1').hidden), s1.keyShift);
  // the player itself: pitch moves, tempo doesn't
  const ks = await page.evaluate(async () => {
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
    const env = (y, a, b) => { const w = Math.round(0.02 * sr), r = []; for (let k = Math.round(a * sr); k + w < b * sr; k += w) { let q = 0; for (let i = k; i < k + w; i++) q += y[i] * y[i]; r.push(Math.sqrt(q / w)); } return [Math.min(...r), Math.max(...r)]; };
    const tone = sine(sr * 4, 440, 0.3);
    const up = await run(tone, { rate: 1, play: true, keylock: true, keyShift: 2 }, 1.0);
    const dn = await run(tone, { rate: 1.1, play: true, keylock: true, keyShift: -3 }, 1.0);
    const nk = await run(tone, { rate: 1.1, play: true, keylock: false, keyShift: 1 }, 1.0);
    const live = await run(tone, { rate: 1, play: true, keylock: true }, 1.0, (c, node) => { c.suspend(0.4).then(() => { node.port.postMessage({ type: 'keyShift', semis: 4 }); c.resume(); }); });
    let nan = false; for (const r of [up, dn, nk, live]) for (let i = 0; i < r.out.length; i++) if (!isFinite(r.out[i])) nan = true;
    return { up: freq(up.out, 0.2, 0.9), upPos: up.last.pos / sr, upEnv: env(up.out, 0.15, 0.9), dn: freq(dn.out, 0.2, 0.9), dnPos: dn.last.pos / sr, nk: freq(nk.out, 0.2, 0.9), nkPos: nk.last.pos / sr,
      before: freq(live.out, 0.1, 0.38), after: freq(live.out, 0.55, 0.95), nan };
  });
  console.log('  info key shift', JSON.stringify(ks));
  check('player: +2 semitones turns 440 Hz into 494 Hz', near(ks.up, 493.9, 5), ks.up);
  check('…at the same tempo (1 s of song per second)', near(ks.upPos, 1.0, 0.03), ks.upPos);
  check('…without wobbling in level', ks.upEnv[0] > 0.6 * ks.upEnv[1], ks.upEnv);
  check('player: −3 semitones with key lock at +10% tempo: 370 Hz, 1.1 s of song per second', near(ks.dn, 370.0, 4) && near(ks.dnPos, 1.1, 0.03), [ks.dn, ks.dnPos]);
  check('player: +1 semitone without key lock at +10%: 513 Hz (both add up)', near(ks.nk, 512.8, 5) && near(ks.nkPos, 1.1, 0.03), [ks.nk, ks.nkPos]);
  check('player: KEY SHIFT changes while it plays (440 → 554 Hz)', near(ks.before, 440, 4.4) && near(ks.after, 554.4, 6), [ks.before, ks.after]);
  check('player: no broken samples', !ks.nan);

  // ---------- pads on screen in HOT CUE mode, and the buttons that follow the FLX4's labels
  await page.click('#pm1_hot');
  c = await ctl();
  check('HOT CUE on screen switches the pads to hot cues', c.mode[0] === 'hot', c.mode);
  await page.click('#hot1_0');
  await sleep(150);
  s1 = await st(1);
  check('an empty pad saves a hot cue where the deck is (the first beat)', near(s1.hot[0], 0.25, 0.02), s1.hot);
  check('…and the pad shows its time and lights', JSON.stringify(await padTxt(1, 0)) === '["1","0:00",true]', await padTxt(1, 0));
  await page.evaluate(() => window.__app.seek(window.__app.deck1, 10));
  await sleep(150);
  await page.click('#hot1_1');
  await sleep(150);
  await page.evaluate(() => window.__app.seek(window.__app.deck1, 20));
  await sleep(150);
  await press(0x90, 0x3D); // SHIFT + ▶ = MEMORY
  await sleep(100);
  s1 = await st(1);
  check('SHIFT + ▶ (MEMORY) saves this spot on the first empty pad', near(s1.hot[1], 10, 0.05) && near(s1.hot[2], 20, 0.05), s1.hot);
  await press(0x90, 0x51); // ◀
  await sleep(150);
  s1 = await st(1);
  check('◀ without a loop jumps back to the hot cue before this spot', near(s1.pos, 10, 0.05), s1.pos);
  await press(0x90, 0x51);
  await sleep(150);
  s1 = await st(1);
  check('◀ again: the one before that', near(s1.pos, 0.25, 0.05), s1.pos);
  await press(0x90, 0x53); // ▶
  await sleep(150);
  s1 = await st(1);
  check('▶ jumps to the next hot cue', near(s1.pos, 10, 0.05), s1.pos);
  await press(0x90, 0x3E); // SHIFT + ◀ = DEL
  await sleep(100);
  s1 = await st(1);
  check('SHIFT + ◀ (DEL) deletes the hot cue last used', s1.hot[1] == null && s1.hot[0] != null && s1.hot[2] != null, s1.hot);
  await page.click('#shift1');
  check('with SHIFT on, a hot cue pad says "delete"', (await padTxt(1, 0))[1] === 'delete', await padTxt(1, 0));
  await page.click('#shift1');

  // 4 BEAT/EXIT, ACTIVE, IN/OUT adjust, 1/2X and 2X
  await press(0x90, 0x0B); // play
  await sleep(500);
  await press(0x90, 0x4D);
  await sleep(120);
  s1 = await st(1);
  const beat = 60 / 124;
  check('4 BEAT/EXIT loops 4 beats, starting on a beat', s1.loop.on && s1.loopBeats === 4 && near(s1.loop.out - s1.loop.in, 4 * beat, 0.002) && near(((s1.loop.in - s1.firstBeat) / beat) % 1, 0, 0.01), s1.loop);
  check('…and lights on screen', await has('#reloop1', 'on'));
  await press(0x90, 0x51);
  s1 = await st(1);
  check('◀ while a loop plays halves it (1/2X)', s1.loop.on && s1.loopBeats === 2 && near(s1.loop.out - s1.loop.in, 2 * beat, 0.002), s1.loop);
  await press(0x90, 0x53); await press(0x90, 0x53);
  s1 = await st(1);
  check('▶ while a loop plays doubles it (2X)', s1.loop.on && s1.loopBeats === 8 && near(s1.loop.out - s1.loop.in, 8 * beat, 0.002), s1.loop);
  const loop0 = s1.loop;
  await press(0x90, 0x10); // IN while the loop plays = IN ADJ
  c = await ctl();
  check('IN while a loop plays: the jog wheel now moves the loop\'s start (IN ADJ)', c.adj[0] === 'in' && await has('#loopIn1', 'blink'), c.adj);
  const posBefore = (await st(1)).pos;
  await fire(0xB0, 0x21, 64 + 10); // jog edge, 10 ticks forward
  s1 = await st(1);
  check('…turning the jog moves the start 0.02 s later', near(s1.loop.in - loop0.in, 0.02, 0.001) && near(s1.loop.out, loop0.out, 0.0005), [s1.loop, loop0]);
  check('…without nudging the song', Math.abs((s1.pos - posBefore) - 0) < 0.2, [posBefore, s1.pos]);
  await press(0x90, 0x10);
  c = await ctl();
  check('IN again: done', c.adj[0] === null && !(await has('#loopIn1', 'blink')));
  await press(0x90, 0x11); // OUT ADJ
  await fire(0xB0, 0x22, 64 - 5);
  s1 = await st(1);
  check('OUT while a loop plays, then the jog: the end moves 0.01 s earlier (OUT ADJ)', near(s1.loop.out - loop0.out, -0.01, 0.001), [s1.loop, loop0]);
  await press(0x90, 0x11);
  const loop1 = (await st(1)).loop;
  await press(0x90, 0x4D);
  s1 = await st(1);
  check('4 BEAT/EXIT while a loop plays leaves the loop (EXIT)', !s1.loop.on, s1.loop);
  await press(0x90, 0x50); // SHIFT + 4 BEAT/EXIT = ACTIVE
  await sleep(80);
  s1 = await st(1);
  check('SHIFT + 4 BEAT/EXIT (ACTIVE) turns that loop back on', s1.loop.on && near(s1.loop.in, loop1.in, 0.0005) && near(s1.loop.out, loop1.out, 0.0005), [s1.loop, loop1]);
  await press(0x90, 0x4D); // exit again
  await page.evaluate(() => window.__app.seek(window.__app.deck1, 30));
  await sleep(150);
  await press(0x90, 0x10);
  await sleep(300);
  await press(0x90, 0x11);
  s1 = await st(1);
  check('without a loop, IN then OUT make a loop of any length', s1.loop.on && near(s1.loop.in, 30, 0.3) && s1.loop.out - s1.loop.in > 0.2 && s1.loop.out - s1.loop.in < 0.45, s1.loop);
  await press(0x90, 0x4D);
  // a new song starts in its own key, with no loop adjusting going on
  await press(0x97, 0x73); // a KEY SHIFT pad (the screen shows HOT CUE; the FLX4's pads say which mode they're in)
  s1 = await st(1);
  check('a KEY SHIFT pad works whatever mode the screen showed (+4)', s1.keyShift === 4, s1.keyShift);
  await press(0x90, 0x0B); // pause
  await selectSong(/Name Parse/);
  await press(0x96, 0x46);
  await page.waitForFunction(() => /Name Parse/.test(window.__app.deck1.track && window.__app.deck1.track.path) && window.__app.deck1.bpm, null, { timeout: 15000 });
  s1 = await st(1);
  check('loading a new song puts KEY SHIFT back to ±0', s1.keyShift === 0 && await page.evaluate(() => document.getElementById('kshift1').hidden), s1.keyShift);
  await selectSong(/Test Groove/);
  await press(0x96, 0x46);
  await page.waitForFunction(() => /Test Groove/.test(window.__app.deck1.track && window.__app.deck1.track.path) && window.__app.deck1.bpm, null, { timeout: 15000 });

  // ---------- BEAT FX
  let f = await fx();
  check('BEAT FX starts on ECHO, 1/2 beat, off', f.sel === 0 && !f.on && /ECHO · 1\/2/.test(await text('#fxName')), [f, await text('#fxName')]);
  await press(0x94, 0x63);
  f = await fx();
  check('FX SELECT picks the next effect (PING PONG)', f.sel === 1 && /PING PONG/.test(await text('#fxName')), await text('#fxName'));
  await press(0x94, 0x64);
  check('SHIFT + FX SELECT goes back (ECHO)', (await fx()).sel === 0);
  await press(0x94, 0x4B);
  check('BEAT ▶ makes it longer (3/4)', /ECHO · 3\/4/.test(await text('#fxName')), await text('#fxName'));
  await press(0x94, 0x4A);
  check('BEAT ◀ makes it shorter (1/2)', /ECHO · 1\/2/.test(await text('#fxName')), await text('#fxName'));
  await fire(0x94, 0x10, 0x7F);
  check('the channel switch at 1: BEAT FX on deck 1', (await fx()).lever === '1' && await has('#lv1', 'lit'));
  await fire(0x94, 0x10, 0x00);
  await sleep(150);
  check('…between 1 and 2 (neither pressed): 1&2, the whole mix', (await fx()).lever === 'm' && /CH 1&2/.test(await text('#fxInfo')), await text('#fxInfo'));
  await fire(0x95, 0x11, 0x7F);
  check('…at 2: deck 2', (await fx()).lever === '2');
  await press(0x91, 0x0B); // play deck 2
  await press(0x94, 0x47); // ON/OFF
  await sleep(150);
  f = await fx();
  let u = await unit('2', 'beat:echo');
  check('ON/OFF turns ECHO on, on deck 2', f.on && u && u.on && u.send > 0.95 && await has('#fxOn', 'on') && await has('#fxDisp', 'on'), [f.on, u]);
  check('…an echo adds to the sound (the dry sound stays full)', u.dry > 0.99 && near(u.wet, 0.5 * 0.95, 0.03), u);
  await cc14(5, 0x02, 0.9);
  await sleep(120);
  u = await unit('2', 'beat:echo');
  check('LEVEL/DEPTH sets how much you hear', near((await fx()).depth, 0.9, 0.002) && near(u.wet, 0.9 * 0.95, 0.03) && near(await page.evaluate(() => +document.getElementById('fxDepth').value), 900, 2), [u, (await fx()).depth]);
  await fire(0x94, 0x10, 0x7F); // move the switch to 1 while it's on
  await sleep(150);
  check('moving the switch while on moves the effect (deck 2 off, deck 1 on)', !(await unit('2', 'beat:echo')).on && (await unit('1', 'beat:echo')).on);
  await press(0x94, 0x63); // PING PONG, while on
  await sleep(120);
  check('FX SELECT while on swaps the effect', !(await unit('1', 'beat:echo')).on && (await unit('1', 'beat:pingpong')).on);
  await fire(0x90, 0x3F, 0x7F); await press(0x94, 0x43); await fire(0x90, 0x3F, 0x00); // SHIFT + ON/OFF = RELEASE FX
  await sleep(150);
  u = await unit('1', 'beat:pingpong'); f = await fx();
  check('SHIFT + ON/OFF (RELEASE FX): off, but the echoes ring out', !f.on && !u.on && u.send < 0.05 && u.wet > 0.5 && f.releasing, [f, u]);
  await press(0x94, 0x47);
  await sleep(100);
  check('ON/OFF again cuts the release and turns it on', (await fx()).on && !(await fx()).releasing && (await unit('1', 'beat:pingpong')).on);
  await page.evaluate(() => { window.__app.FXS.sel = 4; }); await press(0x94, 0x63); // PHASER → FILTER, while on
  await sleep(150);
  u = await unit('1', 'beat:filter');
  check('an insert effect (FILTER) replaces part of the sound: dry = 1 − depth', u && u.on && near(u.dry, 0.1, 0.03), u);
  await press(0x94, 0x47);
  await sleep(150);
  check('ON/OFF: all off, and the dry sound comes back', !(await fx()).on && near((await unit('1', 'beat:filter')).dry, 1, 0.02));
  // TAP and AUTO
  await fire(0x90, 0x3F, 0x7F);
  for (let k = 0; k < 4; k++) { await press(0x94, 0x4B); await sleep(500); }
  f = await fx();
  check('SHIFT + BEAT ▶ (TAP) four times, half a second apart: 120 BPM', near(f.tap, 120, 8) && /TAP/.test(await text('#fxInfo')), [f.tap, await text('#fxInfo')]);
  await press(0x94, 0x4A);
  await fire(0x90, 0x3F, 0x00);
  check('SHIFT + BEAT ◀ (AUTO): follows the deck again', (await fx()).tap === null);
  // on screen
  await page.click('#fxOn');
  await sleep(150);
  check('ON/OFF on screen', (await fx()).on);
  const lv = await page.$eval('#fxLever', (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; });
  await page.mouse.click(lv.x + lv.w * 0.85, lv.y);
  check('clicking the right of the switch on screen: 1&2', (await fx()).lever === 'm');
  await page.mouse.click(lv.x + lv.w * 0.5, lv.y);
  check('…the middle: 2', (await fx()).lever === '2');
  await page.click('#fxOn');
  await sleep(100);
  check('ON/OFF on screen again: off', !(await fx()).on);

  // the effects really change the sound (rendered offline through the app's own effect units)
  const dsp = await page.evaluate(async () => {
    const app = window.__app, sr = 48000, F = app.FXS, keepTap = F.tap;
    F.tap = 120; // 120 BPM: a beat is 0.5 s
    const rms = (y, a, b) => { let q = 0; const i0 = Math.round(a * sr), i1 = Math.round(b * sr); for (let i = i0; i < i1; i++) q += y[i] * y[i]; return Math.sqrt(q / (i1 - i0)); };
    const corr = (y, a, b, lag) => { let s = 0, e1 = 0, e2 = 0; for (let i = Math.round(a * sr); i < b * sr; i++) { const p = y[i], q = y[i + lag]; s += p * q; e1 += p * p; e2 += q * q; } return s / Math.sqrt(e1 * e2 + 1e-12); };
    const render = async (secs, input, id, beats, depth, engageAt) => {
      const c = new OfflineAudioContext(1, Math.round(sr * secs), sr);
      const b = c.createBuffer(1, input.length, sr); b.copyToChannel(input, 0);
      const src = c.createBufferSource(); src.buffer = b;
      const s = app.makeSlot(c, 'test'); src.connect(s.input); s.output.connect(c.destination);
      const u = app.slotUnit(s, 'beat', id);
      if (engageAt) c.suspend(engageAt).then(() => { app.engage(s, u, true, beats, depth, null, false); c.resume(); });
      else app.engage(s, u, true, beats, depth, null, false);
      src.start();
      return (await c.startRendering()).getChannelData(0);
    };
    // ECHO, 1/2 beat (0.25 s): a click at 0.1 s comes back at 0.35 s, 0.6 s, 0.85 s… on the beat, no drift
    const click = new Float32Array(sr * 2); for (let j = 0; j < 96; j++) click[Math.round(0.1 * sr) + j] = 0.8 * Math.exp(-j / 20);
    const e = await render(2, click, 'echo', 1 / 2, 1);
    const onsets = (y, from, thr) => { const o = []; let last = -1e9; for (let i = Math.round(from * sr); i < y.length; i++) if (Math.abs(y[i]) > thr && i - last > 0.1 * sr) { o.push(+(i / sr).toFixed(4)); last = i; } return o; };
    const echo = { quiet: rms(e, 0.2, 0.3), first: rms(e, 0.33, 0.39), second: rms(e, 0.58, 0.64), dry: rms(e, 0.09, 0.12), at: onsets(e, 0.2, 0.004).slice(0, 5) };
    // PING PONG, 1/2 beat: left, right, left… each 0.25 s apart
    const ppc = new OfflineAudioContext(2, sr * 2, sr), ppb = ppc.createBuffer(1, click.length, sr); ppb.copyToChannel(click, 0);
    const pps = ppc.createBufferSource(); pps.buffer = ppb;
    const ppSlot = app.makeSlot(ppc, 'pp'), ppu = app.slotUnit(ppSlot, 'beat', 'pingpong'); pps.connect(ppSlot.input); ppu.wet.connect(ppc.destination);
    app.engage(ppSlot, ppu, true, 1 / 2, 1, null, false); pps.start();
    const ppo = await ppc.startRendering(), ppL = ppo.getChannelData(0), ppR = ppo.getChannelData(1);
    const side = []; let lastPk = -1e9;
    for (let i = Math.round(0.2 * sr); i < ppL.length; i++) { const l = Math.abs(ppL[i]), r = Math.abs(ppR[i]); if (Math.max(l, r) > 0.004 && i - lastPk > 0.1 * sr) { side.push([+(i / sr).toFixed(4), l > r ? 'L' : 'R']); lastPk = i; } }
    const pingpong = side.slice(0, 5);
    // TRANS, 1/4 beat: a steady tone is cut on and off 8 times a second
    const tone = new Float32Array(sr * 1.2); for (let i = 0; i < tone.length; i++) tone[i] = 0.3 * Math.sin(2 * Math.PI * 440 * i / sr);
    const t = await render(1.2, tone, 'trans', 1 / 4, 1);
    const win = []; for (let a = 0.2; a < 1.0; a += 0.005) win.push(rms(t, a, a + 0.005));
    const trans = { off: win.filter((x) => x < 0.02).length / win.length, on: win.filter((x) => x > 0.15).length / win.length };
    // ROLL, 1/4 beat (0.125 s), started at 0.5 s: noise turns into the same 0.125 s repeating
    let seed = 99; const noise = new Float32Array(sr * 2); for (let i = 0; i < noise.length; i++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; noise[i] = (seed / 2147483648 - 1) * 0.3; }
    const r = await render(2, noise, 'roll', 1 / 4, 1, 0.5);
    const roll = { before: corr(r, 0.2, 0.3, Math.round(0.125 * sr)), after: corr(r, 0.6, 0.7, Math.round(0.125 * sr)), eighth: corr(r, 0.55, 0.6, Math.round(8 * 0.125 * sr)), level: rms(r, 0.6, 0.9) };
    F.tap = keepTap;
    return { echo, pingpong, trans, roll, loopN: F.loopN };
  });
  console.log('  info effects', JSON.stringify(dsp));
  check('ECHO: the click comes back half a beat later, and again, quieter', dsp.echo.first > 10 * dsp.echo.quiet && dsp.echo.second > 5 * dsp.echo.quiet && dsp.echo.second < dsp.echo.first && dsp.echo.dry > 0.05, dsp.echo);
  const gaps = (a) => a.slice(1).map((t, k) => +(t - a[k]).toFixed(4));
  check('ECHO: every repeat is exactly half a beat after the last (no drift)', dsp.echo.at.length >= 4 && gaps(dsp.echo.at).every((g) => near(g, 0.25, 0.0006)), dsp.echo.at);
  check('PING PONG: left, right, left, right, half a beat apart', dsp.pingpong.length >= 4 && dsp.pingpong.map((x) => x[1]).join('').startsWith('LRLR') && gaps(dsp.pingpong.map((x) => x[0])).every((g) => near(g, 0.25, 0.004)), dsp.pingpong);
  check('TRANS: the sound is cut on and off to the beat', dsp.trans.off > 0.3 && dsp.trans.on > 0.3, dsp.trans);
  check('ROLL: the last quarter beat repeats (and the live sound stops)', dsp.roll.after > 0.97 && Math.abs(dsp.roll.before) < 0.2 && dsp.roll.level > 0.1, dsp.roll);
  check('ROLL: still exactly a quarter beat after 8 repeats (stays on the beat)', dsp.roll.eighth > 0.97, dsp.roll);
  check('the app measured this browser\'s feedback-loop delay (128 samples in Chrome)', dsp.loopN === 128, dsp.loopN);

  // ---------- PAD FX: hold a pad, the effect plays on that deck
  await press(0x91, 0x0B); // deck 2 pause
  await press(0x90, 0x0B); // deck 1 play
  await fire(0x97, 0x12, 0x7F); // PAD FX1 pad 3 = ROLL 1/4
  await sleep(120);
  c = await ctl(); f = await fx(); u = await unit('1', 'pad:roll');
  check('holding a PAD FX1 pad on the FLX4 puts the screen in PAD FX1', c.mode[0] === 'fx1', c.mode);
  check('…and rolls deck 1 (ROLL 1/4 beat)', f.padOn[0] === 'fx1:2:0' && u && u.on && u.dry < 0.2, [f.padOn, u]);
  check('…the pad reads ROLL 1/4 and lights', JSON.stringify(await padTxt(1, 2)) === '["ROLL","1/4",true]', await padTxt(1, 2));
  await fire(0x97, 0x12, 0x00);
  await sleep(120);
  u = await unit('1', 'pad:roll');
  check('letting go stops it and the song carries on', (await fx()).padOn[0] === null && !u.on && u.dry > 0.95, u);
  await fire(0x98, 0x10, 0x7F); // SHIFT + PAD FX1 pad 1 = ECHO 1/4
  await sleep(100);
  check('SHIFT + a PAD FX1 pad: its second effect (ECHO 1/4)', (await fx()).padOn[0] === 'fx1:0:1' && (await unit('1', 'pad:echo')).on);
  await fire(0x98, 0x10, 0x00);
  await fire(0x97, 0x55, 0x7F); // PAD FX2 pad 6 = FLANGER 4
  await sleep(100);
  check('a PAD FX2 pad: FLANGER on deck 1', (await fx()).padOn[0] === 'fx2:5:0' && (await unit('1', 'pad:flanger')).on && (await ctl()).mode[0] === 'fx2');
  await fire(0x97, 0x55, 0x00);
  await sleep(100);
  check('…off when let go', !(await unit('1', 'pad:flanger')).on);
  await page.click('#pm1_fx1');
  const pb = await page.$eval('#hot1_6', (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await page.mouse.move(pb[0], pb[1]); await page.mouse.down();
  await sleep(100);
  check('holding a pad on screen (PAD FX1 pad 7 = FILTER)', (await fx()).padOn[0] === 'fx1:6:0' && (await unit('1', 'pad:filter')).on);
  await page.mouse.up();
  await sleep(100);
  check('…let go: off', !(await unit('1', 'pad:filter')).on && (await fx()).padOn[0] === null);
  await press(0x90, 0x0B); // pause deck 1

  // ---------- SMART CFX
  await press(0x96, 0x00);
  f = await fx();
  check('SMART CFX on the FLX4 turns it on (lit on screen)', f.smartCfx && await has('#smartCfx', 'on'));
  await cc14(6, 0x17, 0.9); // CFX channel 1, right
  await sleep(150);
  let sm = await page.evaluate(() => { const s = window.__app.deck1.smart; return { echo: s.echoSend.gain.value, rev: s.revSend.gain.value, noise: s.noiseG.gain.value }; });
  check('…turning CFX now adds the DUB ECHO mix too', sm.echo > 0.6 && sm.rev < 0.02, sm);
  await fire(0x90, 0x3F, 0x7F); await press(0x96, 0x00); await fire(0x90, 0x3F, 0x00);
  await sleep(150);
  sm = await page.evaluate(() => { const s = window.__app.deck1.smart; return { echo: s.echoSend.gain.value, rev: s.revSend.gain.value }; });
  f = await fx();
  check('SHIFT + SMART CFX picks the next mix (SWEEP: reverb instead of echo)', f.cfxPreset === 1 && sm.rev > 0.5 && sm.echo < 0.05, [f.cfxPreset, sm]);
  await cc14(6, 0x17, 0.5);
  await sleep(150);
  sm = await page.evaluate(() => { const s = window.__app.deck1.smart; return { echo: s.echoSend.gain.value, rev: s.revSend.gain.value }; });
  check('CFX in the middle: no effect', sm.rev < 0.02 && sm.echo < 0.02, sm);
  await cc14(6, 0x17, 0.9);
  await press(0x96, 0x00);
  await sleep(150);
  sm = await page.evaluate(() => { const s = window.__app.deck1.smart; return { echo: s.echoSend.gain.value, rev: s.revSend.gain.value }; });
  check('SMART CFX off: CFX is a plain filter again', !(await fx()).smartCfx && sm.rev < 0.02 && sm.echo < 0.02, sm);
  await cc14(6, 0x17, 0.5);

  // ---------- SMART FADER: crossfading glides the tempo and swaps the bass
  await page.evaluate(() => { const a = window.__app; a.deck1.sync && a.toggleSync(a.deck1); a.deck2.sync && a.toggleSync(a.deck2); });
  await press(0x90, 0x0B); await press(0x91, 0x0B); // both play
  await sleep(300);
  await cc14(6, 0x1F, 0);
  await press(0x96, 0x01);
  check('SMART FADER on the FLX4 turns it on', (await fx()).smartFader && await has('#smartFader', 'on'));
  const sf = async (v) => { await cc14(6, 0x1F, v); await sleep(120); return page.evaluate(() => { const a = window.__app; return { b1: a.deck1.bpm * a.deck1.rate, b2: a.deck2.bpm * a.deck2.rate, low1: a.smartLow(a.deck1), low2: a.smartLow(a.deck2), s1: a.deck1.sync, s2: a.deck2.sync }; }); };
  let x = await sf(0.02);
  check('crossfader on deck 1: deck 1 at its own tempo, deck 2\'s bass out', near(x.b1, 124, 0.05) && near(x.low1, 1, 0.01) && x.low2 < 0.05, x);
  x = await sf(0.5);
  check('halfway: both decks meet in the middle (125 BPM)', near(x.b1, 125, 0.15) && near(x.b2, 125, 0.15), x);
  check('…and both basses are half down', near(x.low1, 0.515, 0.02) && near(x.low2, 0.515, 0.02), x);
  x = await sf(0.98);
  check('crossfader on deck 2: deck 2 back at its own 126 BPM, deck 1\'s bass out', near(x.b2, 126, 0.15) && near(x.low2, 1, 0.01) && x.low1 < 0.05, x);
  await press(0x96, 0x01);
  x = await sf(0.5);
  check('SMART FADER off: the bass stays put', !(await fx()).smartFader && x.low1 === 1 && x.low2 === 1, x);
  await press(0x90, 0x0B); await press(0x91, 0x0B);

  // ---------- browse, LOAD with SHIFT
  await press(0x96, 0x41);
  check('pressing BROWSE moves it to the Next song list', (await ctl()).browseFocus === 'next' && await has('#matchSec', 'bfocus'));
  await press(0x96, 0x41);
  check('…and back', (await ctl()).browseFocus === 'list' && await has('#library', 'bfocus'));
  await fire(0x90, 0x3F, 0x7F); await press(0x96, 0x47); await fire(0x90, 0x3F, 0x00);
  await sleep(200);
  check('SHIFT + LOAD on deck 2 (VIEW) makes the song list big', await has('#djMain', 'libview'));
  await page.screenshot({ path: path.join(shots, 'ctl-libview.png') });
  await fire(0x90, 0x3F, 0x7F); await press(0x96, 0x47); await fire(0x90, 0x3F, 0x00);
  await sleep(200);
  check('…and again: back to the decks', !(await has('#djMain', 'libview')));
  await fire(0x90, 0x3F, 0x7F); await press(0x96, 0x46); await fire(0x90, 0x3F, 0x00);
  check('SHIFT + LOAD on deck 1: the songs that match deck 1', (await ctl()).browseFocus === 'next');
  await press(0x96, 0x42);
  check('SHIFT + BROWSE press (BACK): the song list', (await ctl()).browseFocus === 'list');

  // ---------- level knobs: the best guess until the tour learns them
  await cc14(6, 0x0D, 0.5);
  await sleep(120);
  c = await ctl();
  check('MASTER LEVEL (best guess: knob 13) shows where it is', near(c.levels.masterLevel, 0.5, 0.01), c.levels);
  check('…and lights', await litAfter([0xB6, 0x0D, 0x40], '#kn_masterLevel'));

  // ---------- the tour
  await page.click('#btnTour');
  await sleep(150);
  check('Take the tour: step 1 of 18', await page.evaluate(() => !document.getElementById('tourBox').hidden && /STEP 1 OF 18/.test(document.getElementById('tourBox').textContent)));
  await page.click('#tourNext'); await page.click('#tourNext');
  await sleep(400); // the light slides over
  check('Next, Next: the PLAY step lights up PLAY and CUE', await page.evaluate(() => /Play and cue/.test(document.getElementById('tourBox').textContent) && !document.getElementById('tourDim').hidden));
  const dim = await page.evaluate(() => { const a = document.getElementById('tourDim').getBoundingClientRect(), b = document.getElementById('play1').getBoundingClientRect(); return a.left <= b.left && a.right >= b.right && a.top <= b.top && a.bottom >= b.bottom; });
  check('…the light is around PLAY on screen', dim);
  await press(0x90, 0x0B);
  check('pressing PLAY on the FLX4 ticks the step', /✓/.test(await text('#tourWait')), await text('#tourWait'));
  await sleep(1800);
  check('…and the tour moves on by itself', /jog wheel/i.test(await text('#tourBox h3')), await text('#tourBox h3'));
  await press(0x90, 0x0B);
  await page.evaluate(() => { const T = window.__app.Tour; T.i = window.__app.TOUR_STEPS.findIndex((s) => s.learn && s.learn.name === 'micLevel'); T.show(); });
  check('the MIC LEVEL step waits for the knob', /Learn: MIC LEVEL/.test(await text('#tourBox h3')) && /Turn MIC LEVEL/.test(await text('#tourWait')));
  await cc14(6, 0x1F, 0.5); // the crossfader: known, so not learned
  await fire(0x97, 0x00, 0x7F); await fire(0x97, 0x00, 0); // a note: not a knob
  check('known controls and buttons aren\'t mistaken for MIC LEVEL', await page.evaluate(() => !window.__app.settings.hwMap || window.__app.settings.hwMap.micLevel == null || window.__app.settings.hwMap.micLevel.num !== 31));
  await cc14(6, 0x19, 0.3); // an unknown knob
  let hw = await page.evaluate(() => window.__app.settings.hwMap);
  check('an unknown knob turned now is learned as MIC LEVEL', hw && hw.micLevel && hw.micLevel.type === 'cc' && hw.micLevel.ch === 6 && hw.micLevel.num === 25, hw);
  check('…the step says so', /MIC LEVEL learned/.test(await text('#tourWait')), await text('#tourWait'));
  await sleep(1800);
  check('…and moves on to MASTER LEVEL', /Learn: MASTER LEVEL/.test(await text('#tourBox h3')), await text('#tourBox h3'));
  await cc14(6, 0x0D, 0.7);
  await sleep(1800);
  await cc14(6, 0x05, 0.6);
  await sleep(1800);
  check('the master CUE step waits for a button', /Learn: master CUE/.test(await text('#tourBox h3')), await text('#tourBox h3'));
  await press(0x96, 0x63);
  hw = await page.evaluate(() => window.__app.settings.hwMap);
  check('MASTER LEVEL, HEADPHONES LEVEL and master CUE learned', hw.masterLevel.num === 13 && hw.hpLevel.num === 5 && hw.masterCue && hw.masterCue.type === 'note' && hw.masterCue.num === 0x63, hw);
  check('…and saved for next time', await page.evaluate(() => JSON.parse(localStorage.getItem('fudprn.settings')).hwMap.micLevel.num === 25));
  await sleep(1800);
  check('the last step: that\'s your FLX4', /That's your FLX4/.test(await text('#tourBox h3')), await text('#tourBox h3'));
  await page.click('#tourNext');
  check('Finish closes the tour', await page.evaluate(() => document.getElementById('tourBox').hidden && document.getElementById('tourDim').hidden && window.__app.settings.tourSeen === true));
  await cc14(6, 0x19, 0.8);
  await sleep(100);
  c = await ctl();
  check('the learned MIC LEVEL knob now moves MIC LEVEL on screen', near(c.levels.micLevel, 0.8, 0.01) && await page.evaluate(() => document.getElementById('kn_micLevel').dataset.hw === 'c:6:25'), c.levels);
  check('…and lights it', await litAfter([0xB6, 0x19, 0x20], '#kn_micLevel'));
  // what reaches the headphones (the cue bus), with deck 1 playing and no channel CUE on
  const cueHeard = () => page.evaluate(async () => {
    const A = window.__app.A;
    if (!A.testCueAn) { A.testCueAn = A.ctx.createAnalyser(); A.testCueAn.fftSize = 8192; A.cueBus.connect(A.testCueAn); }
    await new Promise((r) => setTimeout(r, 350));
    const b = new Float32Array(8192); A.testCueAn.getFloatTimeDomainData(b); let pk = 0; for (const v of b) pk = Math.max(pk, Math.abs(v)); return pk;
  });
  await press(0x90, 0x0B);
  const cueOff = await cueHeard();
  await press(0x96, 0x63);
  const cueOn = await cueHeard();
  f = await fx();
  check('the learned master CUE sends the main mix to the headphones', f.masterCue && await has('#masterCue', 'on') && cueOn > 0.05 && cueOff < 0.005, [cueOff, cueOn]);
  await press(0x96, 0x63);
  const cueOff2 = await cueHeard();
  check('…and off again', !(await fx()).masterCue && !(await has('#masterCue', 'on')) && cueOff2 < 0.005, cueOff2);
  await press(0x90, 0x0B);

  // ---------- the mic: the FLX4's input
  await page.evaluate(() => { window.__flx4Mic = false; });
  await page.evaluate(() => window.__app.micStart(true));
  f = await fx();
  check('with no FLX4 input, the app says so', f.micState === 'none' && /No FLX4 input/.test(await text('#micStatus')), [f.micState, await text('#micStatus')]);
  await page.evaluate(() => { window.__flx4Mic = true; });
  await page.click('#btnSettings');
  await page.click('#btnMic');
  await page.waitForFunction(() => window.__app.FXS.mic, null, { timeout: 8000 });
  const mic = await page.evaluate(() => { const m = window.__app.FXS.mic, tr = m.stream.getAudioTracks()[0]; return { label: m.label, st: window.__app.FXS.micState, dev: tr.getSettings().deviceId, on: window.__app.settings.micOn, status: document.getElementById('micStatus').textContent, btn: document.getElementById('btnMic').textContent }; });
  const flxId = await page.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).find((x) => /DDJ-FLX4/.test(x.label)).deviceId);
  check('Listen to the FLX4\'s mic input: it finds the FLX4\'s input by name and opens that one', /DDJ-FLX4/.test(mic.label) && mic.st === 'on' && mic.dev === flxId, mic);
  check('…Settings says so, and the button stops it', /Listening to/.test(mic.status) && /Stop listening/.test(mic.btn), mic);
  let peak = 0, ring = 0;
  for (let k = 0; k < 30; k++) { const v = await page.evaluate(() => [window.__app.FXS.micLvl, parseFloat(document.getElementById('micRing').style.getPropertyValue('--lvl')) || 0]); peak = Math.max(peak, v[0]); ring = Math.max(ring, v[1]); await sleep(100); }
  check('the ring around MIC LEVEL moves with what the input hears', peak > 0.2 && ring > 20, [peak, ring]);
  const rec = await page.evaluate(async () => {
    const A = window.__app.A, an = A.ctx.createAnalyser(); an.fftSize = 32768; A.recSum.connect(an); // 0.68 s windows, read every 0.3 s: nothing missed
    const buf = new Float32Array(32768); let pk = 0;
    for (let k = 0; k < 8; k++) { await new Promise((r) => setTimeout(r, 300)); an.getFloatTimeDomainData(buf); for (const v of buf) pk = Math.max(pk, Math.abs(v)); }
    A.recSum.disconnect(an);
    return { pk, gain: A.micRec.gain.value, delay: A.recDelay.delayTime.value };
  });
  check('the mic goes into recordings (with both decks stopped, the recorder hears it)', rec.pk > 0.05 && rec.gain > 0.95, rec);
  check('…and the music is held back by the sound card\'s delay, so the voice lines up', rec.delay > 0.005 && rec.delay < 0.41, rec.delay);
  check('the mic is never sent to the speakers (the FLX4 plays it itself)', await page.evaluate(() => { const A = window.__app.A; return A.micRec.numberOfOutputs === 1; }));
  await page.click('#micRecord');
  await sleep(150);
  check('unticking "Add the mic to my recordings" leaves it out', await page.evaluate(() => window.__app.A.micRec.gain.value < 0.05 && window.__app.settings.micRecord === false));
  await page.click('#micRecord');
  await sleep(150);
  check('…ticking it puts it back', await page.evaluate(() => window.__app.A.micRec.gain.value > 0.95));
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 1070);
  // An FLX4 input that carries the whole mix (some setups route it that way) isn't recorded twice.
  await page.evaluate(() => { const a = window.__app; a.FXS.mic.meter = a.A.masterMeter; });
  await press(0x90, 0x0B);
  for (let k = 0; k < 34 && !(await fx()).micIsMix; k++) { await cc14(0, 0x13, k % 2 ? 1 : 0.15); await sleep(250); }
  f = await fx();
  check('an input that follows the whole mix is spotted and left out of recordings', f.micIsMix && await page.evaluate(() => window.__app.A.micRec.gain.value < 0.05 && /whole mix/.test(document.getElementById('micStatus').textContent)), f.micIsMix);
  await press(0x90, 0x0B);
  await cc14(0, 0x13, 1);
  await page.evaluate(() => window.__app.micStop());
  check('Stop listening closes the input', await page.evaluate(() => !window.__app.FXS.mic && window.__app.settings.micOn === false && window.__app.A.micRec.gain.value < 0.5));
  // listening again after a restart: the app opens the input by itself once allowed
  await page.evaluate(() => window.__app.micStart(false));
  await page.waitForFunction(() => window.__app.FXS.mic, null, { timeout: 8000 });
  await page.reload();
  await sleep(700);
  await page.evaluate(() => window.__app.startAudio());
  await page.waitForFunction(() => window.__app.FXS && window.__app.FXS.mic, null, { timeout: 8000 }).catch(() => {});
  check('after a restart, the mic input opens by itself (it was on, and allowed)', await page.evaluate(() => !!window.__app.FXS.mic && /DDJ-FLX4/.test(window.__app.FXS.mic.label)));
  check('…and the learned knobs are still there', await page.evaluate(() => document.getElementById('kn_micLevel').dataset.hw === 'c:6:25' && document.getElementById('masterCue').dataset.hw === 'n:6:99'));

  check('no page errors along the way', errs.length === 0, errs);
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
