// Tests for step 8's DJ score core (the src-score block): spotting blends from what the decks do, scoring them, the
// live hints, the listening AI's helpers and measuring a whole set from its sound. In Node, with simulated decks.
// Usage: node tests/score-core.test.js index.html
const fs = require('fs');
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};
const html = fs.readFileSync(process.argv[2] || 'index.html', 'utf8');
const block = (id) => html.match(new RegExp(`<script type="text/plain" id="${id}">([\\s\\S]*?)</script>`))[1];
const MX = new Function(block('src-match') + '\nreturn { keyFit, tempoFit, energyFit, camelotOf };')();
const S = new Function(block('src-score') + '\nreturn { SC, beatOffset, phraseBeats, voiceNow, wordsAt, newTracker, track, scoreBlend, scoreMix, phraseOf, gradeOf, hintNow, blendDoneHint, HINT_WAIT, vibeOf, vibeSim, voiceOf, voiceBars, setNovelty, setChanges, setSegments, pulseOf, setStats, compareStats };')();
const near = (a, b, t) => typeof a === 'number' && Math.abs(a - b) <= t;

// ---------- a simulated pair of decks and mixer, sampled 10 times a second like the app does
const faderGain = (v) => v * v;
const xfadeGains = (x) => [x <= 0.5 ? 1 : Math.cos((x - 0.5) / 0.5 * Math.PI / 2), x >= 0.5 ? 1 : Math.cos((0.5 - x) / 0.5 * Math.PI / 2)];
function song(o) {
  const bpm = o.bpm || 128, barLen = 240 / bpm, bar0 = o.bar0 != null ? o.bar0 : 0.2;
  return Object.assign({ bpm, key: 9, keyConf: 1, energy: 6, firstBeat: bar0, shape: { bar0, barLen, phase: o.phase || 0, bars: o.bars || 160, introBars: 0, outBar: 150 } }, o);
}
function sim(plan) {
  const T = S.newTracker(), dt = 0.1, hints = [], ends = [], starts = [];
  const D = [1, 2].map((id) => ({ id, s: null, path: '', on: false, t0: 0, p0: 0, rate: 1, fader: 1, low: 0.5, trim: 0.5, parts: null, sync: false, pfl: false, dur: 400 }));
  const mix = { x: 0.5, limit: 0 };
  const pos = (d, t) => d.p0 + (d.on ? d.rate * (t - d.t0) : 0);
  const api = {
    load: (i, s, p0, path) => Object.assign(D[i], { s, path: path || s.title, p0: p0 != null ? p0 : s.bar0 != null ? s.bar0 : s.shape.bar0, on: false }),
    play: (i, t) => { D[i].t0 = t; D[i].on = true; },
    stop: (i, t) => { D[i].p0 = pos(D[i], t); D[i].on = false; },
    rate: (i, t, r) => { D[i].p0 = pos(D[i], t); D[i].t0 = t; D[i].rate = r; },
    set: (i, k, v) => { D[i][k] = v; }, mix
  };
  const events = plan.events.slice().sort((a, b) => a[0] - b[0]);
  let e = 0;
  for (let k = 0; k <= Math.round(plan.until / dt); k++) {
    const t = Math.round(k * dt * 1000) / 1000;
    while (e < events.length && events[e][0] <= t + 1e-9) { events[e][1](api, events[e][0]); e++; }
    const xg = xfadeGains(mix.x);
    const s = { t, limit: mix.limit, d: D.map((d, i) => ({ id: d.id, path: d.path, title: d.path, song: d.s, on: d.on, pos: pos(d, t), rate: d.rate,
      bpm: d.s ? d.s.bpm : null, firstBeat: d.s ? d.s.firstBeat : 0, sync: d.sync, gain: faderGain(d.fader) * xg[i] * (d.trim === 0.5 ? 1 : 1), low: d.low,
      parts: d.parts, pfl: d.pfl, dur: d.dur })) };
    const r = S.track(T, s);
    if (r.started) starts.push(r.started);
    if (r.ended) ends.push(r.ended);
    const h = S.hintNow(T, s, plan.mode || 'coach', plan.busy ? plan.busy(t) : false);
    if (h) hints.push(Object.assign({ t }, h));
    if (r.ended) { const dh = S.blendDoneHint(r.ended, S.scoreBlend(r.ended, { MX }), plan.mode || 'coach'); if (dh) hints.push(Object.assign({ t }, dh)); }
  }
  return { T, hints, ends, starts, last: T.blends[T.blends.length - 1] };
}
const A = song({ title: 'Song A', energy: 6 }), B = song({ title: 'Song B', energy: 7, bar0: 0.3 });
// The plan of a clean blend: B comes in on A's phrase (A's 5th phrase starts 60 s in), bass swapped after 8 bars, A out at 90 s.
const clean = (extra = []) => ({ until: 100, events: [
  [0, (m, t) => { m.load(0, A); m.load(1, B); m.set(1, 'low', 0); m.play(0, t); }],
  [60, (m, t) => m.play(1, t)],
  [75, (m) => { m.set(0, 'low', 0); m.set(1, 'low', 0.5); }],
  [90, (m) => m.set(0, 'fader', 0)]
].concat(extra) });

// ---------- beats and phrases
{
  const a = { bpm: 128, rate: 1, pos: 0.2 + 20 * 60 / 128, firstBeat: 0.2 }, b = { bpm: 128, rate: 1, pos: 0.3 + 8 * 60 / 128, firstBeat: 0.3 };
  const o = S.beatOffset(a, b);
  check('beat offset: same tempo, beats together → 0 ms', near(o.ms, 0, 0.01) && near(o.tempo, 0, 1e-9) && !o.far, o);
  const o2 = S.beatOffset(a, Object.assign({}, b, { pos: b.pos + 0.02 }));
  check('beat offset: b 20 ms ahead → +20 ms', near(o2.ms, 20, 0.01), o2);
  const o3 = S.beatOffset(a, Object.assign({}, b, { pos: b.pos - 0.02 }));
  check('beat offset: b 20 ms behind → -20 ms', near(o3.ms, -20, 0.01), o3);
  const o4 = S.beatOffset(a, Object.assign({}, b, { rate: 1.02 }));
  check('beat offset: tempo difference in %', near(o4.tempo, 2, 1e-9), o4);
  const half = S.beatOffset({ bpm: 140, rate: 1, pos: 0.5 + 6 * 60 / 140, firstBeat: 0.5 }, { bpm: 70, rate: 1, pos: 1 + 2 * 60 / 70, firstBeat: 1 });
  check('beat offset: half time lines up on every other beat', near(half.ms, 0, 0.01) && !half.far, half);
  const far = S.beatOffset(a, { bpm: 100, rate: 1, pos: 3, firstBeat: 0 });
  check('beat offset: tempos 22% apart are too far', far.far === true && far.ms === null && near(far.tempo, -21.9, 0.1), far);
  check('beat offset: no grid → null', S.beatOffset(a, { bpm: null, pos: 1 }) === null);
  const d = { song: A, pos: A.shape.bar0 + 64 * A.shape.barLen / 4 };
  check('phrase: on a phrase start → 0 beats', near(S.phraseBeats(d), 0, 1e-9), S.phraseBeats(d));
  check('phrase: 3 beats after → +3, 2 before → -2', near(S.phraseBeats(d, d.pos + 3 * 60 / 128), 3, 1e-9) && near(S.phraseBeats(d, d.pos - 2 * 60 / 128), -2, 1e-9));
  check('phrase: the phase moves the phrase starts', near(S.phraseBeats({ song: song({ phase: 2 }), pos: 0.2 + 2 * 240 / 128 }), 0, 1e-9));
  const v = song({ vocals: '0011', shape: { bar0: 0, barLen: 2, phase: 0, bars: 4 } });
  check('voice now: from the vocals map, a bar at a time', S.voiceNow({ song: v, pos: 1 }) === false && S.voiceNow({ song: v, pos: 5 }) === true && S.voiceNow({ song: v, pos: 9 }) === false);
  check('voice now: off when the vocals part is off', S.voiceNow({ song: v, pos: 5, parts: [false, true, true, true] }) === false);
  check('voice now: the AI\'s map when the song isn\'t split', S.voiceNow({ song: Object.assign({}, v, { vocals: null, aiVoice: '1000' }), pos: 1 }) === true);
  check('voice now: where the AI heard nothing, it isn\'t known (it misses most rapping in a full mix)', S.voiceNow({ song: Object.assign({}, v, { vocals: null, aiVoice: '1000' }), pos: 3 }) === null);
  check('voice now: not known without a map', S.voiceNow({ song: A, pos: 5 }) === null);
  check('words at: the first words when before them', S.wordsAt({ song: Object.assign({}, v, { voiceAt: 4.5 }), pos: 1 }) === 4.5);
  check('words at: the next sung bar later on', S.wordsAt({ song: Object.assign({}, v, { vocals: '01001', shape: { bar0: 0, barLen: 2, bars: 5 }, voiceAt: 2 }), pos: 5 }) === 8);
  check('words at: now, while singing', S.wordsAt({ song: Object.assign({}, v, { vocals: '0111', voiceAt: 2 }), pos: 5 }) === 5);
}

// ---------- a clean blend
{
  const r = sim(clean()), b = r.last;
  check('clean: one blend, B into A, done when A left', r.T.blends.length === 1 && b.kind === 'blend' && b.inDeck === 2 && b.outDeck === 1 && b.outcome === 'done', b && { kind: b.kind, outcome: b.outcome });
  check('clean: from 60 s to 90 s', near(b.start, 60, 0.01) && near(b.end, 90, 0.11) && near(b.dur, 30, 0.11), [b.start, b.end]);
  check('clean: beats together all the way, locked', near(Math.max(...b.offs), 0, 0.5) && b.drift === 0 && b.locked === true, Math.max(...b.offs));
  check('clean: no two basses at once; the bass was swapped', b.bass === 0 && b.swap === true);
  check('clean: phrases lined up', b.aligns.length > 100 && b.aligns.every((x) => Math.abs(x) < 0.01) && near(b.phraseOut, 0, 0.01) && near(b.phraseIn, 0, 0.01));
  const sc = S.scoreBlend(b, { MX });
  check('clean: transition 100, phrasing 100', sc.transition === 100 && sc.phrasing === 100, sc);
  check('clean: flow from key, tempo and energy (same key, +1 energy)', sc.flow >= 90 && sc.flow <= 100, sc.flow);
  check('clean: total 95 or more, "Clean"', sc.total >= 95 && S.gradeOf(sc.total) === 'Clean', sc.total);
  check('clean: says what went well', ['Beatmatched by ear', 'Clean bass swap', 'Came in on the phrase'].every((g) => sc.good.includes(g)) && sc.fix.length === 0, sc);
  check('clean: no problems among the hints', !r.hints.some((h) => h.kind === 'problem'), r.hints);
  check('clean: coach praises the phrase, the beats and the swap', ['onphrase', 'locked', 'swap'].every((id) => r.hints.some((h) => h.id === id)), r.hints.map((h) => h.id));
  check('clean: a score when the blend is done', r.hints.some((h) => h.id === 'done' && /^Blend: \d+\/100, clean\.$/.test(h.text)), r.hints.filter((h) => h.id === 'done'));
  const p = sim(Object.assign(clean(), { mode: 'problems' }));
  check('problems only: nothing to say about a clean blend', p.hints.length === 0, p.hints);
  check('off: no hints at all', sim(Object.assign(clean(), { mode: 'off' })).hints.length === 0);
  const again = sim(clean());
  check('the same mix always gets the same score', JSON.stringify(S.scoreMix(r.T, { MX })) === JSON.stringify(S.scoreMix(again.T, { MX })));
}

// ---------- a tempo off by 2%: the beats drift (a train wreck)
{
  const r = sim(clean([[59.9, (m, t) => m.rate(1, t, 1.02)]])), b = r.last, sc = S.scoreBlend(b, { MX });
  check('drift: the beats drift apart', b.drift > 20 && S.SC.drift < Math.max(...b.offs), b.drift);
  check('drift: beat score 0', sc.parts.beat === 0, sc.parts);
  check('drift: says to press SYNC', sc.fix.some((f) => /Beats out of line/.test(f) && /SYNC/.test(f)), sc.fix);
  check('drift: the tempo hint comes first, then the drift', r.hints.findIndex((h) => h.id === 'tempo') >= 0 && r.hints.findIndex((h) => h.id === 'tempo') < r.hints.findIndex((h) => h.id === 'drift'), r.hints.map((h) => h.id));
  check('drift: the tempo hint names the deck and the %', r.hints.some((h) => h.id === 'tempo' && /2\.0% apart: press SYNC on deck 2/.test(h.text)), r.hints.filter((h) => h.id === 'tempo'));
  const ids = r.hints.filter((h) => h.id === 'tempo').map((h) => h.t);
  check('drift: a hint isn\'t repeated within its wait', ids.every((t, i) => i === 0 || t - ids[i - 1] >= S.HINT_WAIT.tempo), ids);
  check('drift: no praise for locked beats', !r.hints.some((h) => h.id === 'locked'));
  const s2 = sim(clean([[59.9, (m, t) => { m.rate(1, t, 1.02); m.set(1, 'sync', true); }]]));
  check('drift: no tempo hint when the deck is on SYNC (it\'s a problem of the grid then)', !s2.hints.some((h) => h.id === 'tempo'));
}

// ---------- both basses in
{
  const r = sim({ until: 100, events: [[0, (m, t) => { m.load(0, A); m.load(1, B); m.play(0, t); }], [60, (m, t) => m.play(1, t)], [90, (m) => m.set(0, 'fader', 0)]] });
  const b = r.last, sc = S.scoreBlend(b, { MX });
  check('bass clash: 30 s of two basses = 16 bars', near(b.bass, 30, 0.2) && near(sc.metrics.bassBars, 16, 0.2), b.bass);
  check('bass clash: bass score 0, says to keep the LOW down', sc.parts.bass === 0 && sc.fix.some((f) => /Both basses up for 16 bars/.test(f)), sc.fix);
  check('bass clash: a hint about it', r.hints.some((h) => h.id === 'bass' && /turn deck 1's LOW down/.test(h.text)));
  check('bass clash: no swap praise', !b.swap && !r.hints.some((h) => h.id === 'swap'));
  const split = sim({ until: 100, events: [[0, (m, t) => { m.load(0, A); m.load(1, B); m.set(1, 'parts', [true, true, false, true]); m.play(0, t); }], [60, (m, t) => m.play(1, t)], [90, (m) => m.set(0, 'fader', 0)]] });
  check('bass clash: none when the new song\'s bass part is off', split.last.bass === 0);
}

// ---------- coming in off the phrase
{
  const at = 60 + 2 * 60 / 128; // two beats after A's phrase
  const r = sim({ until: 100, events: [[0, (m, t) => { m.load(0, A); m.load(1, B); m.set(1, 'low', 0); m.play(0, t); }], [at, (m, t) => m.play(1, t)], [75, (m) => { m.set(0, 'low', 0); m.set(1, 'low', 0.5); }], [90, (m) => m.set(0, 'fader', 0)]] });
  const b = r.last, ph = S.phraseOf(b), sc = S.scoreBlend(b, { MX });
  check('off phrase: beats still together', near(Math.max(...b.offs), 0, 0.5), Math.max(...b.offs));
  check('off phrase: phrases 2 beats apart', ph.aligned === false && ph.align === -2, ph);
  check('off phrase: phrasing 45 (came in near the phrase, but its phrases don\'t line up)', sc.phrasing === 45, sc.phrasing);
  check('off phrase: says so', sc.fix.some((f) => /Phrases 2 beats apart/.test(f)), sc.fix);
  check('off phrase: a hint about it, and no praise for the phrase', r.hints.some((h) => h.id === 'phrase' && /phrases are 2 beats off deck 1's/.test(h.text)) && !r.hints.some((h) => h.id === 'onphrase'), r.hints.map((h) => h.id));
  const late = sim({ until: 100, events: [[0, (m, t) => { m.load(0, A); m.load(1, B, 0.3 + 6 * 60 / 128); m.play(0, t); }], [60 + 6 * 60 / 128, (m, t) => m.play(1, t)], [90, (m) => m.set(0, 'fader', 0)]] });
  const pl = S.phraseOf(late.last);
  check('late entry, phrases lined up: 80 (it\'s in time, just late)', pl.aligned === true && pl.entry === false && pl.score === 80, pl);
}

// ---------- vocals over vocals
{
  const Av = Object.assign({}, A, { vocals: '1'.repeat(160) }), Bv = Object.assign({}, B, { vocals: '1'.repeat(160) });
  const r = sim({ until: 100, events: [[0, (m, t) => { m.load(0, Av); m.load(1, Bv); m.set(1, 'low', 0); m.play(0, t); }], [60, (m, t) => m.play(1, t)], [75, (m) => { m.set(0, 'low', 0); m.set(1, 'low', 0.5); }], [90, (m) => m.set(0, 'fader', 0)]] });
  const sc = S.scoreBlend(r.last, { MX });
  check('vocals: 16 bars of vocals over vocals', near(sc.metrics.vocBars, 16, 0.2) && sc.parts.vocals === 0, sc.metrics.vocBars);
  check('vocals: says to take one deck\'s vocals out', sc.fix.some((f) => /Vocals over vocals for 16 bars/.test(f)));
  check('vocals: a hint about it', r.hints.some((h) => h.id === 'vocals'));
  const off = sim({ until: 100, events: [[0, (m, t) => { m.load(0, Av); m.load(1, Bv); m.set(1, 'parts', [false, true, true, true]); m.set(1, 'low', 0); m.play(0, t); }], [60, (m, t) => m.play(1, t)], [75, (m) => { m.set(0, 'low', 0); m.set(1, 'low', 0.5); }], [90, (m) => m.set(0, 'fader', 0)]] });
  const s2 = S.scoreBlend(off.last, { MX });
  check('vocals: none with the new song\'s vocals part off', s2.metrics.vocBars === 0 && s2.parts.vocals === 100 && s2.good.includes('No vocals over vocals'), s2.metrics);
  const Aa = Object.assign({}, A, { aiVoice: '1'.repeat(160) }), Ba = Object.assign({}, B, { aiVoice: '0'.repeat(80) + '1'.repeat(80) });
  const ai = sim({ until: 100, events: [[0, (m, t) => { m.load(0, Aa); m.load(1, Ba); m.set(1, 'low', 0); m.play(0, t); }], [60, (m, t) => m.play(1, t)], [75, (m) => { m.set(0, 'low', 0); m.set(1, 'low', 0.5); }], [90, (m) => m.set(0, 'fader', 0)]] });
  const s3 = S.scoreBlend(ai.last, { MX });
  check('vocals (listening AI): no voice heard isn\'t taken as no clash: not scored, no praise', s3.metrics.vocBars === null && s3.parts.vocals === null && !s3.good.includes('No vocals over vocals'), s3.metrics);
  const Bb = Object.assign({}, B, { aiVoice: '1'.repeat(160) });
  const ai2 = sim({ until: 100, events: [[0, (m, t) => { m.load(0, Aa); m.load(1, Bb); m.set(1, 'low', 0); m.play(0, t); }], [60, (m, t) => m.play(1, t)], [75, (m) => { m.set(0, 'low', 0); m.set(1, 'low', 0.5); }], [90, (m) => m.set(0, 'fader', 0)]] });
  check('vocals (listening AI): both voices heard is a clash', near(S.scoreBlend(ai2.last, { MX }).metrics.vocBars, 16, 0.2) && ai2.hints.some((h) => h.id === 'vocals'));
}

// ---------- backed out, too loud, a dip
{
  const r = sim({ until: 80, events: [[0, (m, t) => { m.load(0, A); m.load(1, B); m.set(1, 'low', 0); m.play(0, t); }], [60, (m, t) => m.play(1, t)], [64, (m) => m.set(1, 'fader', 0)]] });
  check('backed out: the new song left first', r.last.outcome === 'backed out' && near(r.last.dur, 4, 0.11), r.last && [r.last.outcome, r.last.dur]);
  const hot = sim(clean([[70, (m) => { m.mix.limit = 5; }], [74, (m) => { m.mix.limit = 0; }]]));
  const sh = S.scoreBlend(hot.last, { MX });
  check('too loud: 4 s of the limiter working hard counts as about 4 s (from when it\'s limited half the time)', near(hot.last.hot, 3.7, 0.3) && sh.parts.levels === 30, [hot.last.hot, sh.parts]);
  check('too loud: says so, and a hint about it', sh.fix.some((f) => /Too loud for 4 s/.test(f)) && hot.hints.some((h) => h.id === 'hot' && /by 5 dB/.test(h.text)), [sh.fix, hot.hints.filter((h) => h.id === 'hot')]);
  const blip = sim(clean([[70, (m) => { m.mix.limit = 12; }], [70.3, (m) => { m.mix.limit = 0; }]]));
  check('too loud: a moment of heavy limiting (a kick, the sound starting) isn\'t', blip.last.hot === 0 && !blip.hints.some((h) => h.id === 'hot'));
  const quiet = sim({ until: 10, events: [[0, (m) => { m.load(0, A); m.mix.limit = 12; }]] });
  check('too loud: nothing playing, nothing to say', quiet.T.hot === 0 && !quiet.hints.some((h) => h.id === 'hot'));
  const dip = sim(clean([[80, (m) => { m.set(0, 'fader', 0.5); m.set(1, 'fader', 0.5); }], [83, (m) => { m.set(1, 'fader', 1); }]]));
  const sd = S.scoreBlend(dip.last, { MX });
  check('dip: both faders half down for 3 s', near(dip.last.dip, 3, 0.11) && sd.parts.levels === 60 && sd.fix.some((f) => /dipped for 3 s/.test(f)), [dip.last.dip, sd.parts]);
  check('dip: a crossfader at the middle is no dip', clean && sim(clean([[60, (m) => { m.mix.x = 0.5; }]])).last.dip === 0);
}

// ---------- tempos too far apart; half time
{
  const C = song({ title: 'Song C', bpm: 100, bar0: 0.1 });
  const r = sim({ until: 100, events: [[0, (m, t) => { m.load(0, A); m.load(1, C); m.set(1, 'low', 0); m.play(0, t); }], [60, (m, t) => m.play(1, t)], [90, (m) => m.set(0, 'fader', 0)]] });
  const sc = S.scoreBlend(r.last, { MX });
  check('far: beat score 0 and says to pick a nearer tempo or cut', sc.parts.beat === 0 && sc.fix.some((f) => /too far apart to line up/.test(f)), sc.fix);
  check('far: a hint about it', r.hints.some((h) => h.id === 'far'));
  const H = song({ title: 'Half', bpm: 64, bar0: 0.3 });
  const h = sim({ until: 100, events: [[0, (m, t) => { m.load(0, A); m.load(1, H); m.set(1, 'low', 0); m.play(0, t); }], [60, (m, t) => m.play(1, t)], [90, (m) => m.set(0, 'fader', 0)]] });
  check('half time: 64 BPM under 128 counts as beatmatched', near(Math.max(...h.last.offs), 0, 0.5) && S.scoreBlend(h.last, { MX }).parts.beat === 100, Math.max(...h.last.offs));
}

// ---------- an acapella over a beat; a mashup (a split song's vocals only)
{
  const V = song({ title: 'Voice (Acapella)', acap: true, bar0: 0.3125, voiceAt: 5.0 });
  V.firstBeat = 0.3125;
  const run = (start, mode) => sim({ until: 110, mode, events: [[0, (m, t) => { m.load(0, A); m.load(1, V, 0); m.play(0, t); }], [start, (m, t) => m.play(1, t)], [100, (m) => m.set(1, 'fader', 0)]] });
  const r = run(70), b = r.last;
  check('acapella: a voice over a beat ("over"), not a song change', b.kind === 'over' && b.mash === false && b.voiceDeck === 2 && b.outcome === 'done', b && [b.kind, b.outcome]);
  check('acapella: its words landed on the beat\'s phrase', near(b.wordsPhrase, 0, 0.01) && b.wordsDone, b.wordsPhrase);
  const sc = S.scoreBlend(b, { MX });
  check('acapella: phrasing 100, no bass part in the score', sc.phrasing === 100 && sc.parts.bass === null && sc.good.includes('The acapella came in on the phrase'), sc);
  check('acapella: coach praises it', r.hints.some((h) => h.id === 'onphrase' && /acapella landed right on the phrase/.test(h.text)), r.hints.map((h) => h.id));
  const two = S.scoreBlend(run(70 + 2 * 60 / 128).last, { MX }), bar = S.scoreBlend(run(70 + 4 * 60 / 128).last, { MX });
  check('acapella: 2 beats off scores 25, a bar off 60', two.phrasing === 25 && bar.phrasing === 60, [two.phrasing, bar.phrasing]);
  check('acapella: says how far off', two.fix.some((f) => /words came in 2 beats off the phrase/.test(f)), two.fix);
  check('acapella: a hint about it', run(70 + 2 * 60 / 128, 'problems').hints.some((h) => h.id === 'words'));
  const M = song({ title: 'Song M', bar0: 0.3125, vocals: '00' + '1'.repeat(30), voiceAt: 4.0625 });
  M.firstBeat = 0.3125;
  const mr = sim({ until: 110, events: [[0, (m, t) => { m.load(0, A); m.load(1, M, 0); m.set(1, 'parts', [true, false, false, false]); m.play(0, t); }], [75 - 4.0625, (m, t) => m.play(1, t)], [100, (m) => m.set(1, 'fader', 0)]] });
  check('mashup: a split song playing only its vocals goes over the beat', mr.last.kind === 'over' && mr.last.mash === true, mr.last.kind);
  check('mashup: its words land on the phrase', near(mr.last.wordsPhrase, 0, 0.01), mr.last.wordsPhrase);
  check('mashup: the line at the end says mashup', mr.hints.some((h) => h.id === 'done' && /^Mashup: /.test(h.text)), mr.hints.filter((h) => h.id === 'done'));
}

// ---------- tips between blends (coach)
{
  const r = sim({ until: 40, events: [[0, (m, t) => { m.load(0, Object.assign({}, A)); m.set(0, 'dur', 70); m.play(0, t); }]] });
  check('tip: about a minute left, load the next song', r.hints.some((h) => h.id === 'cue' && /minute left on deck 1/.test(h.text)), r.hints);
  const p = sim({ until: 20, events: [[0, (m, t) => { m.load(0, A); m.load(1, B); m.set(1, 'fader', 0); m.play(0, t); m.play(1, t); }]] });
  check('tip: a deck playing that nobody hears → use the headphones', p.hints.some((h) => h.id === 'pfl' && /CUE 2/.test(h.text)), p.hints);
  const q = sim({ until: 20, events: [[0, (m, t) => { m.load(0, A); m.load(1, B, 0.4); m.set(1, 'fader', 0); m.set(1, 'pfl', true); m.play(0, t); m.play(1, t); }]] });
  check('tip: beats not lined up in the headphones → line them up first', q.hints.some((h) => h.id === 'prematch' && /100 ms off/.test(h.text)) && !q.hints.some((h) => h.id === 'pfl'), q.hints);
  check('tips: none in problems-only mode', sim({ until: 20, mode: 'problems', events: [[0, (m, t) => { m.load(0, A); m.load(1, B); m.set(1, 'fader', 0); m.play(0, t); m.play(1, t); }]] }).hints.length === 0);
}

// ---------- the end-of-blend line
{
  const b = { kind: 'blend', outcome: 'done', dur: 20 };
  const good = { total: 92, fix: [] }, ok = { total: 64, fix: ['Both basses up for 4 bars: keep the new song\'s LOW down until the swap'] };
  check('done line: coach, a good blend', S.blendDoneHint(b, good, 'coach').text === 'Blend: 92/100, clean.');
  check('done line: with the one thing to work on', S.blendDoneHint(b, ok, 'coach').text === "Blend: 64/100, getting there. Next time: keep the new song's LOW down until the swap.");
  check('done line: problems-only mode skips good blends', S.blendDoneHint(b, good, 'problems') === null && S.blendDoneHint(b, ok, 'problems') !== null);
  check('done line: none for a song changed on a deck mid-blend', S.blendDoneHint(Object.assign({}, b, { outcome: 'changed' }), good, 'coach') === null);
}

// ---------- the whole mix
{
  const Cs = song({ title: 'Song C', key: 3, energy: 9, bar0: 0.4 });
  const r = sim({ until: 230, events: [
    [0, (m, t) => { m.load(0, A); m.load(1, B); m.set(1, 'low', 0); m.play(0, t); }],
    [60, (m, t) => m.play(1, t)], [75, (m) => { m.set(0, 'low', 0); m.set(1, 'low', 0.5); }], [90, (m, t) => { m.set(0, 'fader', 0); m.stop(0, t); }],
    [100, (m) => { m.load(0, Cs); m.set(0, 'fader', 1); m.set(0, 'low', 0.5); }],
    [B.shape.bar0 + 0, () => {}],
    [60 + 6 * 15, (m, t) => m.play(0, t)], // C into B on B's phrase (B started at 60 s on its phrase)
    [180, (m) => m.set(1, 'fader', 0)],
    [195, (m) => { m.load(1, A, A.shape.bar0 + 2 * 15); m.set(1, 'fader', 1); m.set(1, 'low', 0.5); }],
    [200, (m, t) => m.play(1, t)], [204, (m) => m.set(1, 'fader', 0)] // A again, backed out
  ] });
  const mx = S.scoreMix(r.T, { MX });
  check('mix: three blends, one backed out', mx.blends.length === 3 && mx.blends[2].b.outcome === 'backed out', mx.blends.map((x) => x.b.outcome));
  check('mix: set list A, B, C in order (the backed-out A is too short)', mx.order.join(',') === 'Song A,Song B,Song C' && mx.songs === 3, mx.order);
  check('mix: B → C had both basses up and a key clash', mx.blends[1].fix.some((f) => /Both basses/.test(f)) && mx.blends[1].fix.some((f) => /Keys clash/.test(f)), mx.blends[1].fix);
  const T1 = mx.blends[0].transition, T2 = mx.blends[1].transition, T3 = mx.blends[2].transition;
  check('mix: a backed-out blend counts half', mx.transition === Math.round((T1 + T2 + 0.5 * T3) / 2.5), [mx.transition, T1, T2, T3]);
  check('mix: total from the three parts', mx.total === Math.round((45 * mx.transition + 25 * mx.phrasing + 30 * mx.flow) / 100), mx);
  check('mix: the most common things to work on come first', mx.fix.length >= 1 && mx.fix[0].n >= 1 && typeof mx.fix[0].text === 'string', mx.fix);
  check('mix: length in minutes', near(mx.minutes, 3.8, 0.1), mx.minutes);
  // a song played twice (long enough to count) costs flow points
  const rr = sim({ until: 200, events: [
    [0, (m, t) => { m.load(0, A); m.load(1, B); m.set(1, 'low', 0); m.play(0, t); }],
    [60, (m, t) => m.play(1, t)], [75, (m) => { m.set(0, 'low', 0); m.set(1, 'low', 0.5); }], [90, (m, t) => { m.set(0, 'fader', 0); m.stop(0, t); }],
    [100, (m) => { m.load(0, A, A.shape.bar0); m.set(0, 'fader', 1); m.set(0, 'low', 0); }],
    [120, (m, t) => m.play(0, t)], [135, (m) => { m.set(1, 'low', 0); m.set(0, 'low', 0.5); }], [150, (m) => m.set(1, 'fader', 0)]
  ] });
  const m2 = S.scoreMix(rr.T, { MX });
  check('mix: a song played again costs 5 flow points', m2.repeats === 1 && m2.flow === Math.max(0, Math.round((m2.blends[0].flow + m2.blends[1].flow) / 2) - 5), [m2.repeats, m2.flow, m2.blends.map((x) => x.flow)]);
  const hot = sim(Object.assign(clean([[10, (m) => { m.mix.limit = 6; }], [22, (m) => { m.mix.limit = 0; }]]), {}));
  const mh = S.scoreMix(hot.T, { MX }), mc = S.scoreMix(sim(clean()).T, { MX });
  check('mix: too loud outside the blends costs points too', mh.hotS === 12 && mh.total === mc.total - 4 && mh.general.some((g) => /too loud for 12 s/.test(g)), [mh.hotS, mh.total, mc.total, mh.general]);
  // a problem on screen holds back praise, which then comes when it can (it isn't lost)
  const busy = sim(Object.assign(clean(), { busy: (t) => t >= 60 && t < 72 }));
  const praise = busy.hints.filter((h) => h.kind === 'praise' && h.id !== 'done');
  check('busy: praise waits while a problem is on screen, and comes after', praise.length >= 2 && praise.every((h) => h.t >= 72) && ['onphrase', 'locked'].every((id) => praise.some((h) => h.id === id)), praise.map((h) => [h.id, h.t]));
}

// ---------- the listening AI's helpers
{
  const mean = new Float32Array(521); mean[132] = 0.9; mean[212] = 0.8; mean[31] = 0.5; mean[153] = 0.3;
  const v = S.vibeOf(mean);
  check('vibe: 139 numbers of length 1', v.length === 139 && near(Math.hypot(...v), 1, 1e-3), v.length);
  check('vibe: the same song → 1', near(S.vibeSim(v, v), 1, 1e-3));
  const m2 = new Float32Array(521); m2[132] = 0.9; m2[240] = 0.8; m2[153] = 0.6;
  const m3 = new Float32Array(521); m3[132] = 0.9; m3[212] = 0.7; m3[221] = 0.2; m3[153] = 0.3;
  check('vibe: hip hop vs EDM is far apart, two hip hop songs close', S.vibeSim(v, S.vibeOf(m2)) < 0.4 && S.vibeSim(v, S.vibeOf(m3)) > 0.85, [S.vibeSim(v, S.vibeOf(m2)), S.vibeSim(v, S.vibeOf(m3))]);
  const sc = new Float32Array(521); sc[24] = 0.6; sc[0] = 0.9;
  check('voice: the surest voice class (speech counts 0.7)', near(S.voiceOf(sc), 0.63, 1e-6), S.voiceOf(sc));
  const vs = new Float32Array(30).fill(0.05); for (let i = 10; i < 21; i++) vs[i] = 0.7;
  check('voice bars: bars with a loud voice patch', S.voiceBars(vs, 0.96, { bar0: 0, barLen: 2, bars: 14 }) === '00000111110000', S.voiceBars(vs, 0.96, { bar0: 0, barLen: 2, bars: 14 }));
  check('voice bars: an instrumental stays empty (the floor: instrumentals score about 0.01-0.02)', S.voiceBars(new Float32Array(30).fill(0.02), 0.96, { bar0: 0, barLen: 2, bars: 14 }) === '0'.repeat(14));
  check('voice bars: a quiet rap voice still counts (YAMNet scores rapping low inside a full mix)', S.voiceBars(Float32Array.from({ length: 30 }, (_, i) => (i >= 10 && i < 21 ? 0.12 : 0.01)), 0.96, { bar0: 0, barLen: 2, bars: 14 }) === '00000111110000');
}

// ---------- a whole set from its sound
{
  let seed = 3; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const hop = 0.96, n = Math.round(600 / hop), win = [];
  const songAt = (t) => (t < 200 ? 0 : t < 400 ? 1 : 2);
  const proto = [0, 1, 2].map((k) => ({
    chroma: Array.from({ length: 12 }, (_, i) => ([[0, 4, 7], [2, 6, 9], [5, 9, 0]][k].includes(i) ? 1 : 0.1)),
    rhythm: Array.from({ length: 20 }, (_, i) => Math.exp(-Math.pow(i - [5, 9, 14][k], 2) / 4)),
    vibe: Array.from({ length: 10 }, (_, i) => (i === k * 3 ? 1 : 0.2)), db: [-14, -12, -13][k]
  }));
  for (let i = 0; i < n; i++) {
    const t = i * hop, k = songAt(t);
    const near2 = [200, 400].find((c) => Math.abs(t - c) < 8), mixw = near2 ? 0.5 + (t - near2) / 16 : null; // 16 s blends
    const f = (key) => { const a = proto[k][key]; if (mixw == null) return a.map((x) => x + 0.05 * rnd()); const p = proto[near2 === 200 ? 0 : 1][key], q = proto[near2 === 200 ? 1 : 2][key]; return p.map((x, j) => (1 - mixw) * x + mixw * q[j] + 0.05 * rnd()); };
    win.push({ db: proto[k].db + rnd(), chroma: f('chroma'), rhythm: f('rhythm'), vibe: f('vibe') });
  }
  const nov = S.setNovelty(win, hop), ch = S.setChanges(nov, hop);
  check('set: two song changes found', ch.length === 2, ch);
  check('set: at 200 s and 400 s (within 6 s)', ch.length === 2 && near(ch[0].t, 200, 6) && near(ch[1].t, 400, 6), ch.map((c) => c.t));
  check('set: each change takes a while (a blend, not a cut)', ch.every((c) => c.len >= 5 && c.len <= 40), ch.map((c) => c.len));
  const segs = S.setSegments(ch, 600);
  check('set: three segments covering the set', segs.length === 3 && segs[0].t0 === 0 && segs[2].t1 === 600, segs);
  const fps = 100, env = new Float32Array(60 * fps), env2 = new Float32Array(60 * fps);
  for (let i = 0; i < env.length; i++) { env[i] = (i % 50 === 0 ? 1 : 0) + 0.1 * rnd(); env2[i] = rnd(); }
  check('pulse: a steady beat pulses clearly, noise doesn\'t', S.pulseOf(env, fps, 5, 55) > 0.7 && S.pulseOf(env2, fps, 5, 55) < 0.2, [S.pulseOf(env, fps, 5, 55), S.pulseOf(env2, fps, 5, 55)]);
  check('pulse: too short a stretch → null', S.pulseOf(env, fps, 5, 7) === null);
  const sg = [{ t0: 0, t1: 200, bpm: 125, key: 9, keyConf: 0.5, energy: 5, vibe: null }, { t0: 200, t1: 400, bpm: 126, key: 4, keyConf: 0.5, energy: 6, vibe: null }, { t0: 400, t1: 600, bpm: 128, key: 3, keyConf: 0.5, energy: 8, vibe: null }];
  const st = S.setStats(sg, [{ t: 200, len: 16, clarity: 0.9, level: 1.5 }, { t: 400, len: 20, clarity: 0.7, level: -0.5 }], MX);
  check('set stats: pace, blend length, clarity, level', st.songsPer10 === 3 && st.blendSec === 18 && st.clarity === 80 && st.levelStep === 1, st);
  check('set stats: keys (9→4 is a neighbour, 4→3 clashes), tempo and energy', st.keyMatch === 50 && near(st.tempoStep, 1.2, 0.05) && st.energyRange === 3 && st.energyUp === 100, st);
  const rows = S.compareStats(st, Object.assign({}, st, { songsPer10: 1.5, clarity: 95, keyMatch: 80 }));
  check('compare: a row for each number, with a word on the difference', rows.length === 9 && rows[0].note === 'you change songs more often' && rows[2].note === 'their beats line up more clearly in blends' && rows[4].note === 'they keep keys closer', rows.map((r) => r.note));
  check('compare: no word when a number is missing', S.compareStats(st, null).every((r) => r.note === ''));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
