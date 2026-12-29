// Runs controller_lab.html in real headless Chrome from a file:// URL: audio paths, 4-channel routing,
// every pad sound, and layout screenshots.
const path = require('path');
const { chromium } = require('playwright');

const file = process.argv[2];
const shots = process.argv[3] || '.';
const url = 'file://' + path.resolve(file);
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};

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
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required',
      '--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-component-update']
  });

  // A. real browser on file://: audio on the default output, device names, screenshots
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await page.goto(url);
    await page.screenshot({ path: path.join(shots, 'v2_1366_top.png') });
    await page.click('#btnNames');
    await page.waitForTimeout(500);
    await page.click('#btnAudio');
    await page.waitForTimeout(700);
    const audio = await page.evaluate(() => {
      const S = window.__lab.S;
      return { state: S.ctx && S.ctx.state, used: S.nCh, interp: S.ctx && S.ctx.destination.channelInterpretation,
        hpDisabled: document.getElementById('btnToneHp').disabled, help: document.getElementById('chanHelp').textContent };
    });
    check('audio context running on file://', audio.state === 'running', audio);
    check('destination set to discrete channels', audio.interp === 'discrete', audio);
    check('2-channel output: headphone beep disabled and mmsys.cpl help shown', audio.used !== 2 || (audio.hpDisabled && /mmsys\.cpl/.test(audio.help)), audio);
    await page.click('#btnToneSpk');
    await page.waitForTimeout(400);
    await page.click('#btnStop');
    await page.evaluate(() => window.__lab.reportNow());
    const rep = JSON.parse(await page.inputValue('#report'));
    check('report lists output devices by name', rep.audio.outputsSeen.length >= 2, rep.audio.outputsSeen);
    check('no page errors (real browser)', errs.length === 0, errs);
    await page.screenshot({ path: path.join(shots, 'v2_1366_full.png'), fullPage: true });
    await ctx.close();
  }

  // B. routing and every pad sound, rendered offline in 4 channels
  {
    const ctx = await browser.newContext();
    await ctx.addInitScript(FAKE_MIDI);
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(url);
    await page.click('#btnConnect');
    await page.waitForTimeout(200);
    const res = await page.evaluate(async () => {
      const S = window.__lab.S;
      const render = async (fn, secs = 2.5) => {
        const off = new OfflineAudioContext(4, Math.round(48000 * secs), 48000);
        off.destination.channelInterpretation = 'discrete';
        const merger = off.createChannelMerger(4);
        merger.connect(off.destination);
        S.ctx = off; S.merger = merger; S.nCh = 4;
        fn();
        const buf = await off.startRendering();
        let nan = false;
        const rms = [0, 1, 2, 3].map((c) => {
          const d = buf.getChannelData(c); let s = 0;
          for (let i = 0; i < d.length; i++) { if (Number.isNaN(d[i])) nan = true; s += d[i] * d[i]; }
          return Math.sqrt(s / d.length);
        });
        return { rms, nan };
      };
      document.getElementById('btnToneSpk').disabled = false;
      document.getElementById('btnToneHp').disabled = false;
      const spk = await render(() => document.getElementById('btnToneSpk').click(), 5);
      const hp = await render(() => document.getElementById('btnToneHp').click(), 5);
      document.getElementById('drums').checked = true;
      const drums = [], board = [];
      for (let p = 0; p < 8; p++) drums.push(await render(() => window.__fake.fire(0x97, p, 0x7F)));
      for (let p = 0; p < 8; p++) board.push(await render(() => window.__fake.fire(0x99, 0x30 + p, 0x7F)));
      const button = await render(() => window.__fake.fire(0x90, 0x0B, 0x7F));
      return { spk, hp, drums, board, button };
    });
    const f = (a) => a.map((x) => x.toFixed(3)).join(' ');
    console.log('  info speakers beep', f(res.spk.rms), '| headphones beep', f(res.hp.rms));
    console.log('  info drums  ', res.drums.map((d) => d.rms[0].toFixed(3)).join(' '));
    console.log('  info board  ', res.board.map((d) => d.rms[0].toFixed(3)).join(' '));
    check('low beep only on channels 1-2', res.spk.rms[0] > 0.01 && res.spk.rms[2] === 0 && res.spk.rms[3] === 0, res.spk.rms);
    check('high beep only on channels 3-4', res.hp.rms[2] > 0.01 && res.hp.rms[0] === 0 && res.hp.rms[1] === 0, res.hp.rms);
    check('all 8 drums make sound on channels 1-2 only', res.drums.every((d) => d.rms[0] > 0.002 && d.rms[2] === 0 && !d.nan), res.drums.map((d) => d.rms));
    check('all 8 soundboard sounds make sound on channels 1-2 only', res.board.every((d) => d.rms[0] > 0.002 && d.rms[2] === 0 && !d.nan), res.board.map((d) => d.rms));
    check('no sound peaks above full scale (rough loudness check)', [...res.drums, ...res.board].every((d) => d.rms[0] < 0.7));
    check('non-pad buttons are silent', res.button.rms[0] === 0, res.button.rms);
    check('no page errors (routing and sounds)', errs.length === 0, errs);
    await ctx.close();
  }

  // C. fake FLX4 with the real audio device: a pad plays, the light show runs, keepalive works
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    await ctx.addInitScript(FAKE_MIDI);
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(url);
    await page.click('#btnConnect');
    await page.check('#drums');
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const f = window.__fake;
      [[0x90, 0x0B], [0x90, 0x0C], [0x91, 0x58], [0x97, 0x00], [0x97, 0x03], [0x99, 0x31], [0x96, 0x46]].forEach(([a, b]) => f.fire(a, b, 0x7F));
      f.fire(0xB0, 0x13, 0x50); f.fire(0xB0, 0x33, 0x00); f.fire(0xB6, 0x1F, 0x40); f.fire(0x96, 0x5A, 0x7F);
    });
    await page.click('#btnHi');
    await page.check('#keepalive');
    await page.waitForTimeout(1800);
    const r = await page.evaluate(() => ({ sent: window.__fake.output.sent.length, ka: window.__fake.output.sent.filter((m) => m[0] === 0xF0).length, state: window.__lab.S.ctx && window.__lab.S.ctx.state }));
    check('light show and keepalive messages went out', r.sent > 50 && r.ka >= 5, r);
    check('audio running while pads play', r.state === 'running', r);
    check('no page errors (fake FLX4 + real audio)', errs.length === 0, errs);
    await page.screenshot({ path: path.join(shots, 'v2_1366_activity.png'), fullPage: true });
    await ctx.close();
  }

  // D. narrow laptop window
  {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 700 } });
    const page = await ctx.newPage();
    await page.goto(url);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check('no sideways scrolling at 1024px', !overflow);
    await page.screenshot({ path: path.join(shots, 'v2_1024_full.png'), fullPage: true });
    await ctx.close();
  }

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
