// Drives controller_lab.html in jsdom with a simulated DDJ-FLX4.
const fs = require('fs');
const { JSDOM, VirtualConsole } = require('jsdom');

const html = fs.readFileSync(process.argv[2], 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};

(async () => {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(String(e && (e.stack || e.message || e))));

  const input = { id: 'in1', name: 'DDJ-FLX4', onmidimessage: null };
  const sent = [];
  const output = { id: 'out1', name: 'DDJ-FLX4', send: (d) => sent.push(Array.from(d)) };
  const requests = [];
  const makeAccess = (sysex) => ({ inputs: new Map([['in1', input]]), outputs: new Map([['out1', output]]), onstatechange: null, sysexEnabled: !!sysex });

  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://localhost/controller_lab.html', virtualConsole: vc,
    beforeParse(window) {
      Object.defineProperty(window.navigator, 'requestMIDIAccess', { value: async (o) => { requests.push(o); return makeAccess(o && o.sysex); }, configurable: true });
      window.confirm = () => true;
    }
  });
  const { window } = dom;
  const doc = window.document;
  const $ = (id) => doc.getElementById(id);
  const click = (id) => $(id).dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  let ts = 1000;
  const fire = (...b) => { ts += 5; input.onmidimessage({ data: new Uint8Array(b), timeStamp: ts }); };
  const lab = () => window.__lab;
  const ck = (name) => [...doc.querySelectorAll('#checklist .ck')].find((x) => x.dataset.name === name);
  const isOn = (name) => !!(ck(name) && ck(name).classList.contains('on'));
  const report = () => { lab().reportNow(); return JSON.parse($('report').value); };

  await sleep(50);
  check('page script loaded without errors', errors.length === 0, errors);
  const total = lab().allChecks().length;
  check('checklist has 76 items (46 deck + 12 mixer/FX + 16 pads + 2 to learn)', total === 76, total);
  check('chips rendered for every item', doc.querySelectorAll('#checklist .ck').length === total);

  click('btnConnect');
  await sleep(20);
  check('connect: known FLX4', /Connected: DDJ-FLX4\. Every control has a name/.test($('midiChip').textContent), $('midiChip').textContent);
  check('connect asked without sysex', requests[0] && requests[0].sysex === false, requests);
  check('light show button enabled', $('btnHi').disabled === false);

  // Named controls
  fire(0x90, 0x0B, 0x7F);
  check('PLAY named', $('last').textContent.startsWith('Deck 1 · PLAY/PAUSE'), $('last').textContent);
  check('PLAY ticked', isOn('Deck 1 · PLAY/PAUSE'));
  fire(0x90, 0x0B, 0x00);
  fire(0x91, 0x3F, 0x7F); fire(0x91, 0x0E, 0x7F);
  check('SHIFT + PLAY named on deck 2', $('last').textContent.startsWith('Deck 2 · SHIFT + PLAY/PAUSE'), $('last').textContent);
  check('SHIFT layer does not tick PLAY on deck 2', !isOn('Deck 2 · PLAY/PAUSE'));
  check('deck 2 SHIFT ticked', isOn('Deck 2 · SHIFT'));

  fire(0xB0, 0x13, 0x40); fire(0xB0, 0x33, 0x10);
  check('volume fader ticked', isOn('Deck 1 · Volume fader'));
  check('fine message does not replace the big label', $('last').textContent.startsWith('Deck 1 · Volume fader'), $('last').textContent);
  fire(0xB1, 0x22, 0x41);
  check('deck 2 jog turn (top) ticks jog turn', isOn('Deck 2 · Jog wheel turn'));
  fire(0xB6, 0x1F, 0x00); fire(0xB6, 0x3F, 0x00);
  check('crossfader ticked', isOn('Crossfader'));
  fire(0xB6, 0x18, 0x20);
  check('deck 2 CFX knob (on channel 7) ticked', isOn('Deck 2 · CFX knob'));
  fire(0x95, 0x11, 0x7F);
  check('FX channel switch (on channel 6) ticked', isOn('FX channel switch'));
  fire(0x96, 0x46, 0x7F);
  check('LOAD Deck 1 ticked', isOn('LOAD Deck 1'));

  // Pads
  $('echo').checked = true;
  fire(0x97, 0x02, 0x7F);
  check('deck 1 pad 3 in hot cue mode', $('last').textContent.startsWith('Deck 1 · Pad 3 · Hot cue'), $('last').textContent);
  check('pad chip ticked', isOn('Deck 1 · Pad 3'));
  check('pad cell lit', $('pad-1-3').classList.contains('hit'));
  check('LED echo for the pad', JSON.stringify(sent[sent.length - 1]) === JSON.stringify([0x97, 2, 127]), sent[sent.length - 1]);
  fire(0x97, 0x02, 0x00);
  check('pad cell clears on release', !$('pad-1-3').classList.contains('hit'));
  fire(0x99, 0x35, 0x7F);
  check('deck 2 pad 6 in sampler mode', $('last').textContent.startsWith('Deck 2 · Pad 6 · Sampler'), $('last').textContent);
  check('pad label shows the mode', $('padlabel-2').textContent.includes('Sampler'), $('padlabel-2').textContent);
  fire(0x98, 0x30, 0x7F);
  check('SHIFT pad named and ticks pad 1', $('last').textContent.startsWith('Deck 1 · SHIFT + Pad 1 · Sampler') && isOn('Deck 1 · Pad 1'), $('last').textContent);
  fire(0x97, 0x12, 0x7F);
  check('unconfirmed pad mode is labeled and logged', $('last').textContent.includes('Pad FX 1 (unconfirmed)') && report().controls.unknownMessages.some((u) => u.ch === 8 && u.num === 0x12 && u.pad), report().controls.unknownMessages);

  // Unknown message, then learn SMART FADER
  fire(0x96, 0x5A, 0x7F);
  check('unknown message listed', report().controls.unknownMessages.some((u) => u.ch === 7 && u.num === 0x5A), report().controls.unknownMessages);
  await sleep(40);
  check('unknown shows in the table', [...$('unknown').querySelectorAll('td')].some((td) => td.textContent === '90'));
  const learnBtn = ck('SMART FADER').querySelector('button');
  check('SMART FADER has a Learn button', !!learnBtn);
  learnBtn.click();
  await sleep(10);
  check('learn prompt shown', /Press or move SMART FADER now/.test($('learnNote').textContent), $('learnNote').textContent);
  fire(0x90, 0x0C, 0x7F);
  check('known control is not learned', /That was Deck 1 · CUE/.test($('learnNote').textContent) && !isOn('SMART FADER'), $('learnNote').textContent);
  fire(0x96, 0x5A, 0x7F);
  check('SMART FADER learned and ticked', isOn('SMART FADER') && lab().S.learned.some((l) => l.control === 'SMART FADER' && l.ch === 7 && l.num === 0x5A), lab().S.learned);
  check('learned message removed from unknown list', !report().controls.unknownMessages.some((u) => u.ch === 7 && u.num === 0x5A));
  fire(0x96, 0x5A, 0x7F);
  check('learned control is named afterwards', $('last').textContent.startsWith('SMART FADER'), $('last').textContent);

  // Learn a 14-bit knob via the custom box
  $('customName').value = 'MASTER LEVEL';
  click('btnCustom');
  fire(0xB6, 0x08, 0x30); fire(0xB6, 0x28, 0x01); fire(0xB6, 0x08, 0x31);
  await sleep(450);
  const ml = lab().S.learned.filter((l) => l.control === 'MASTER LEVEL');
  check('custom 14-bit control learned with fine pair', ml.length === 2 && ml.some((l) => l.num === 8) && ml.some((l) => l.num === 40 && l.fine), ml);
  check('custom control added to the checklist and ticked', isOn('MASTER LEVEL'));
  check('total grows by one', lab().allChecks().length === total + 1, lab().allChecks().length);

  // Light show
  const before = sent.length;
  click('btnHi');
  await sleep(1700);
  const show = sent.slice(before);
  check('light show plays the jog ring animation', show.some((m) => m[0] === 0x9F && m[1] === 0 && m[2] === 0x7F) && show.some((m) => m[0] === 0x9F && m[1] === 1));
  check('light show sweeps the level meters', show.some((m) => m[0] === 0xB0 && m[1] === 2 && m[2] === 127) && show.some((m) => m[0] === 0xB1 && m[1] === 2 && m[2] === 0));
  check('light show lights hot cue pads and the sampler pads used on deck 2', show.some((m) => m[0] === 0x97 && m[1] === 0 && m[2] === 0x7F) && show.some((m) => m[0] === 0x99 && m[1] === 0x30 + 7 && m[2] === 0x7F));
  check('light show turns everything off at the end', show.some((m) => m[0] === 0x97 && m[1] === 0 && m[2] === 0) && show.slice(-1)[0][2] === 0);
  $('litUp').value = 'yes';
  $('litUp').dispatchEvent(new window.Event('change'));

  // DJ-software mode
  $('keepalive').checked = true;
  $('keepalive').dispatchEvent(new window.Event('change'));
  await sleep(500);
  const ka = sent.filter((m) => m[0] === 0xF0);
  check('DJ-software mode re-asks with sysex', requests.some((o) => o && o.sysex === true), requests);
  check('keepalive sent about every 200 ms', ka.length >= 3 && JSON.stringify(ka[0]) === JSON.stringify([0xF0, 0x00, 0x40, 0x05, 0x00, 0x00, 0x04, 0x05, 0x00, 0x50, 0x02, 0xF7]), ka.length);
  fire(0x90, 0x58, 0x7F);
  check('MIDI still flows after switching access', isOn('Deck 1 · BEAT SYNC'));
  $('keepalive').checked = false;
  $('keepalive').dispatchEvent(new window.Event('change'));
  const n1 = sent.filter((m) => m[0] === 0xF0).length;
  await sleep(500);
  check('keepalive stops when unticked', sent.filter((m) => m[0] === 0xF0).length === n1);

  // Report
  const r = report();
  check('report: known controller and message count', r.midi.knownController === true && r.midi.messagesReceived > 20, r.midi);
  check('report: seen vs missing add up', r.controls.seen + r.controls.missing.length === r.controls.total, r.controls);
  check('report: pad modes per deck', r.controls.padModesSeen.deck1.includes('Hot cue') && r.controls.padModesSeen.deck2.includes('Sampler'), r.controls.padModesSeen);
  check('report: lights', r.lights.lightShowSent === true && r.lights.litUp === 'yes', r.lights);
  check('report: learned list', r.controls.learned.length === 3, r.controls.learned);

  // Saved progress, then reset
  const saved = JSON.parse(window.localStorage.getItem('controllerlab.v2'));
  check('progress saved', saved && saved.seen.length === r.controls.seen && saved.learned.length === 3, saved && [saved.seen.length, r.controls.seen]);
  click('btnReset');
  check('reset clears the checklist', report().controls.seen === 0 && lab().allChecks().length === total);
  check('no script errors during the run', errors.length === 0, errors);

  console.log(`\n${pass} passed, ${fail} failed`);
  window.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
