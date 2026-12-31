// Tests for step 7's song analysis (key, energy, bars and sections, vocals: in the src-worker block) and match scoring
// (the src-match block), in Node, with songs made up from tones and drum sounds.
// Usage: node tests/match-core.test.js index.html
const fs = require('fs');
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};
const html = fs.readFileSync(process.argv[2] || 'index.html', 'utf8');
const block = (id) => html.match(new RegExp(`<script type="text/plain" id="${id}">([\\s\\S]*?)</script>`))[1];
const W = new Function('self', block('src-worker') + '\nreturn { analyze, tempo, songShape, keyOf, camelot, keyName, energyOf, loudnessOf, shapeOf, vocalsOf };')({});
const near = (a, b, t) => typeof a === 'number' && Math.abs(a - b) <= t;

// ---------- a tiny synthesizer: harmonic tones from a wavetable, drums from noise and sine sweeps
const SR = 22050;
const TABLE = new Float32Array(4096);
for (let i = 0; i < 4096; i++) { let v = 0; for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * h * i / 4096) / h; TABLE[i] = v * 0.6; }
const midiF = (n, cents = 0) => 440 * Math.pow(2, (n - 69) / 12 + cents / 1200);
function tone(x, f, t0, t1, amp) {
  const a = Math.floor(t0 * SR), b = Math.min(x.length, Math.floor(t1 * SR)), step = f * 4096 / SR;
  let ph = 0;
  for (let i = a; i < b; i++) {
    const env = Math.min(1, (i - a) / (0.01 * SR)) * Math.min(1, (b - i) / (0.03 * SR));
    x[i] += amp * env * TABLE[ph | 0];
    ph += step; if (ph >= 4096) ph -= 4096;
  }
}
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
function kick(x, t, amp) { const a = Math.floor(t * SR); let ph = 0; for (let i = 0; i < 0.16 * SR && a + i < x.length; i++) { const f = 50 + 90 * Math.exp(-i / (0.02 * SR)); ph += 2 * Math.PI * f / SR; x[a + i] += amp * Math.exp(-i / (0.06 * SR)) * Math.sin(ph); } }
function hat(x, t, amp) { const a = Math.floor(t * SR); let p = 0; for (let i = 0; i < 0.03 * SR && a + i < x.length; i++) { const n = rnd(); x[a + i] += amp * Math.exp(-i / (0.008 * SR)) * (n - p); p = n; } }
function snare(x, t, amp) { const a = Math.floor(t * SR); for (let i = 0; i < 0.12 * SR && a + i < x.length; i++) x[a + i] += amp * Math.exp(-i / (0.04 * SR)) * (0.7 * rnd() + 0.3 * Math.sin(2 * Math.PI * 200 * i / SR)); }
const MAJ = [0, 4, 7], MIN = [0, 3, 7];
function chord(x, root, kind, t0, t1, amp, cents) { for (const iv of kind) tone(x, midiF(root + iv, cents), t0, t1, amp); }

// ---------- keys
function progression(chords, secs, cents = 0) {
  const x = new Float32Array(Math.round(secs * SR));
  for (let t = 0, i = 0; t < secs; t += 1, i++) {
    const [root, kind] = chords[i % chords.length];
    chord(x, root, kind, t, t + 1, 0.12, cents);
    tone(x, midiF(root - 24 + (root >= 60 ? -12 : 0) + 12, cents), t, t + 1, 0.15); // the root in the bass
  }
  return x;
}
const KEYS = [
  ['C major (C G Am F)', [[60, MAJ], [55, MAJ], [57, MIN], [53, MAJ]], 0, 0],
  ['A minor (Am Dm E Am)', [[57, MIN], [62, MIN], [52, MAJ], [57, MIN]], 21, 0],
  ['F♯ major (F♯ C♯ D♯m B)', [[54, MAJ], [61, MAJ], [63, MIN], [59, MAJ]], 6, 0],
  ['E minor (Em Am B Em)', [[52, MIN], [57, MIN], [59, MAJ], [52, MIN]], 16, 0],
  ['C major tuned 35 cents sharp', [[60, MAJ], [55, MAJ], [57, MIN], [53, MAJ]], 0, 35]
];
for (const [name, chords, want, cents] of KEYS) {
  const k = W.keyOf(progression(chords, 24, cents), SR);
  check(`key: ${name} → ${W.keyName(want)} (${W.camelot(want)})`, k.key === want, { got: W.keyName(k.key), camelot: W.camelot(k.key), conf: k.conf, tune: k.tune });
}
check('key: the tuning offset is found (35 cents sharp)', near(W.keyOf(progression(KEYS[4][1], 24, 35), SR).tune, 35, 6));
check('key: silence has no key', W.keyOf(new Float32Array(SR * 10), SR).key === -1);
check('Camelot codes: C=8B, Am=8A, G=9B, Em=9A, F=7B, B=1B, F♯m=11A', [0, 21, 7, 16, 5, 11, 18].map(W.camelot).join(' ') === '8B 8A 9B 9A 7B 1B 11A');

// ---------- a whole made-up song at 120 BPM: a 2-beat pickup, then intro 16 bars, main 32, break 8, peak 32, outro 16
const BEAT = 0.5, FIRST = 0.25, BAR0 = FIRST + 2 * BEAT, BARS = 104;
const PROG = [[60, MAJ], [65, MAJ], [69, MIN], [67, MAJ]]; // C F Am G, a chord a bar
function song(opts = {}) {
  const secs = BAR0 + BARS * 4 * BEAT + 1, x = new Float32Array(Math.round(secs * SR));
  hat(x, FIRST, 0.05); hat(x, FIRST + BEAT, 0.05);
  for (let m = 0; m < BARS; m++) {
    const t = BAR0 + m * 4 * BEAT, [root, kind] = PROG[m % 4];
    const part = m < 16 ? 'intro' : m < 48 ? 'main' : m < 56 ? 'break' : m < 88 ? 'peak' : 'outro';
    const chordAmp = { intro: 0.03, main: 0.07, break: 0.05, peak: 0.1, outro: 0 }[part];
    if (chordAmp) chord(x, root, kind, t, t + 4 * BEAT, chordAmp);
    for (let b = 0; b < 4; b++) {
      const tb = t + b * BEAT;
      if (part === 'main' || part === 'peak') { kick(x, tb, part === 'peak' ? 0.6 : 0.45); if (b % 2) snare(x, tb, part === 'peak' ? 0.3 : 0.2); tone(x, midiF(root - 24), tb, tb + BEAT * 0.9, part === 'peak' ? 0.3 : 0.22); }
      if (part === 'outro') kick(x, tb, 0.12);
      if (part !== 'break') for (let h = 0; h < (part === 'peak' ? 4 : 2); h++) hat(x, tb + h * BEAT / (part === 'peak' ? 4 : 2), part === 'intro' || part === 'outro' ? 0.05 : 0.08);
    }
  }
  return x;
}
const S = song();
const T = W.tempo(S, SR);
check('the made-up song: tempo 120 BPM, first beat at 0.25 s', near(T.bpm, 120, 0.05) && near(T.firstBeat, FIRST, 0.02), T);
const t0 = Date.now(), M = W.songShape(S, SR, T);
console.log(`  info song shape took ${Date.now() - t0} ms`);
const sh = M.shape;
check('bars start on the third beat (after the 2-beat pickup), where the chords change', sh && sh.down === 2 && near(sh.bar0, BAR0, 0.03), sh && { down: sh.down, bar0: sh.bar0 });
check('104 bars, phrases counted from the first bar', sh && sh.bars === BARS && sh.phase === 0, sh && { bars: sh.bars, phase: sh.phase });
const secs = sh ? sh.sections.map((x) => `${x.kind} ${x.a}-${x.b}`).join(', ') : '';
check('sections: Intro 0-16, Main 16-48, Break 48-56, Peak 56-88, Outro 88-104', secs === 'Intro 0-16, Main 16-48, Break 48-56, Peak 56-88, Outro 88-104', secs);
check('mix points: comes in with its 16-bar intro, goes out at its outro (bar 88, 16 bars)', sh && sh.introBars === 16 && sh.outBar === 88 && sh.outBars === 16, sh && { introBars: sh.introBars, outBar: sh.outBar, outBars: sh.outBars });
check('the song is in C major (8B)', M.key === 0 && M.camelot === '8B', { key: W.keyName(M.key), conf: M.keyConf });
// vocals: a voice in bars 16-31 and 56-71
const V = new Float32Array(S.length);
for (const [a, b] of [[16, 32], [56, 72]]) for (let m = a; m < b; m++) { const t = BAR0 + m * 2; tone(V, midiF(64 + (m % 3)), t + 0.05, t + 1.9, 0.2); }
for (let i = 0; i < V.length; i++) V[i] += 0.0002 * rnd();
const bits = W.vocalsOf(V, SR, sh.bar0, sh.barLen, sh.bars);
check('vocals: a voice found in bars 16-31 and 56-71 only', bits === '0'.repeat(16) + '1'.repeat(16) + '0'.repeat(24) + '1'.repeat(16) + '0'.repeat(32), bits);
check('with the vocals part, the shape carries the vocal bars', W.songShape(S, SR, T, V).vocals === bits);

// ---------- energy
function quiet() { const x = progression([[60, MAJ], [65, MAJ]], 40); for (let i = 0; i < x.length; i++) x[i] *= 0.15; return x; }
function banger() {
  const x = new Float32Array(SR * 40), b = 60 / 128;
  for (let t = 0, k = 0; t < 40; t += b, k++) { kick(x, t, 0.9); if (k % 2) snare(x, t, 0.5); for (let h = 0; h < 4; h++) hat(x, t + h * b / 4, 0.25); tone(x, midiF(36 + (k % 8 < 4 ? 0 : 5)), t, t + b * 0.9, 0.35); }
  chord(x, 60, MAJ, 0, 40, 0.08);
  for (let i = 0; i < x.length; i++) x[i] *= 2; // as loud as a finished master
  return x;
}
const q = quiet(), bg = banger();
const Eq = W.energyOf(q, SR, 80, W.tempo(q, SR).onsetRate), Eb = W.energyOf(bg, SR, 128, W.tempo(bg, SR).onsetRate);
check('energy: soft chords with no drums are low energy (3 or less)', Eq.energy <= 3, Eq);
check('energy: loud, busy drums at 128 BPM are high energy (7 or more)', Eb.energy >= 7, Eb);
check('loudness: the soft song is far quieter than the loud one', Eb.lufs - Eq.lufs > 12, [Eq.lufs, Eb.lufs]);
check('drum hits a second: none for soft chords, many for the banger', Eq.onsetRate < 1.5 && Eb.onsetRate > 4, [Eq.onsetRate, Eb.onsetRate]);
check('energy goes in order: soft chords < the made-up song < the banger', Eq.energy < M.energy && M.energy < Eb.energy, [Eq.energy, M.energy, Eb.energy, M.lufs, M.onsetRate]);
check('a song too short to measure has no shape', W.shapeOf(new Float32Array(SR * 10), SR, 120, 0, []) === null);

// ---------- match scoring (src-match)
const X = new Function(block('src-match') + '\nreturn { camelotOf, camelotText, parseKeyTag, keyFit, tempoFit, energyFit, blendPlan, vocalFit, matchScore, mashupScore, bestMashups, overScore, overPlan, isAcapella };')();
check('key tags: Am, A minor, 8A, 1m, F#m, Gb, Bbm, 11B, 2d, Cmaj', ['Am', 'A minor', '8A', '1m', 'F#m', 'Gb', 'Bbm', '11B', '2d', 'Cmaj'].map(X.parseKeyTag).join(' ') === '21 21 21 21 18 6 22 9 7 0', ['Am', 'A minor', '8A', '1m', 'F#m', 'Gb', 'Bbm', '11B', '2d', 'Cmaj'].map(X.parseKeyTag));
check('key tags: rubbish gives -1', ['', 'H', '13A', 'xyz'].every((s) => X.parseKeyTag(s) === -1));
check('Camelot text matches the analysis (all 24 keys)', Array.from({ length: 24 }, (_, k) => X.camelotText(k) === W.camelot(k)).every(Boolean));
const song8A = { key: 21, keyConf: 0.8 }, song8B = { key: 0, keyConf: 0.8 }, song9A = { key: 16, keyConf: 0.8 }, song9B = { key: 7, keyConf: 0.8 }, song10A = { key: 23, keyConf: 0.8 }, song3A = { key: 22, keyConf: 0.8 };
const rel = (a, b) => X.keyFit(a, b).rel;
check('keys: same, relative, neighbour, close, two apart, clash', [rel(song8A, song8A), rel(song8A, song8B), rel(song8A, song9A), rel(song8A, song9B), rel(song8A, song10A), rel(song8A, song3A)].join(' ') === 'same relative neighbour diagonal two clash');
check('keys: an unsure key (or none) is "unknown", scored in the middle', X.keyFit({ key: 21, keyConf: 0.05 }, song8A).rel === 'unknown' && X.keyFit({ key: -1 }, song8A).score === 50);
check('keys: 8A → 7A is a neighbour too (the wheel goes both ways), 12A → 1A as well', rel(song8A, { key: 14, keyConf: 1 }) === 'neighbour' && rel({ key: 13, keyConf: 1 }, { key: 20, keyConf: 1 }) === 'neighbour');
const tf = (a, b, r) => X.tempoFit({ bpm: a }, { bpm: b }, r);
check('tempo: same tempo scores 100', tf(124, 124).score === 100 && /same tempo/.test(tf(124, 124).text));
check('tempo: 2% apart still scores well, 6% poorly', tf(124, 121.6).score > 80 && tf(124, 117).score < 30, [tf(124, 121.6), tf(124, 117)]);
check('tempo: 140 after 70 counts as double time', tf(70, 140).score === 100 && /half time/.test(tf(70, 140).text) && tf(140, 70).pct === 0, [tf(70, 140), tf(140, 70)]);
check('tempo: 100 after 125 is out of reach at ±10%, in reach (if far) at ±25%', tf(125, 100, 0.1).score === 0 && /out of reach/.test(tf(125, 100, 0.1).text) && !/out of reach/.test(tf(125, 100, 0.25).text));
check('tempo: the sign says which way B must go (+ = faster)', tf(126, 120).pct === 5 && tf(120, 126).pct < 0);
check('energy: equal 100, 1 apart 85, 3 apart under 50', X.energyFit({ energy: 6 }, { energy: 6 }).score === 100 && X.energyFit({ energy: 6 }, { energy: 7 }).score === 85 && X.energyFit({ energy: 6 }, { energy: 3 }).score < 50);
// blend plans on the made-up song's shape
const A1 = { bpm: 120, key: 0, keyConf: 0.9, energy: 6, shape: sh }, B1 = { bpm: 120, key: 0, keyConf: 0.9, energy: 6, shape: sh };
const p1 = X.blendPlan(A1, B1);
check('blend: B comes in at A\'s outro (bar 88) for 16 bars, the bass swapped halfway', p1.aBar === 88 && p1.bars === 16 && near(p1.startA, sh.bar0 + 88 * 2, 0.01) && near(p1.bassA, p1.startA + 16, 0.01) && near(p1.endA, p1.startA + 32, 0.01) && near(p1.startB, sh.bar0, 0.01) && near(p1.bassB, sh.bar0 + 16, 0.01), p1);
const A2 = Object.assign({}, A1, { vocals: bits }), B2 = Object.assign({}, B1, { vocals: bits });
const p2 = X.blendPlan(A2, B2);
check('blend: with vocals known, A goes out right after its last words (bar 72)', p2.aBar === 72 && p2.bars === 16, p2);
const B3 = Object.assign({}, B1, { vocals: '0000' + '1'.repeat(100) }), A3 = Object.assign({}, A1, { vocals: '1'.repeat(104) });
const p3 = X.blendPlan(A3, B3), v3 = X.vocalFit(A3, B3, p3);
check('blend: keeps the length you pick (16 bars) and the score says the vocals overlap (A sings to the end, B from bar 4)', p3.aBar === 88 && p3.bars === 16 && v3.ok === false && /vocals over vocals for 12 bars/.test(v3.text), [p3.aBar, p3.bars, v3.text]);
const A4 = Object.assign({}, A1, { vocals: '1'.repeat(96) + '0'.repeat(8) }), p4 = X.blendPlan(A4, B3), v4 = X.vocalFit(A4, B3, p4);
check('blend: after A\'s last words (bar 96) there isn\'t room for 16 bars, so B starts on the phrase before (bar 88)', p4.aBar === 88 && p4.bars === 16 && /for 4 bars/.test(v4.text), [p4.aBar, p4.bars, v4.text]);
const p8 = X.blendPlan(A1, B1, { bars: 8 }), p32 = X.blendPlan(A1, B1, { bars: 32 });
check('blend length 8: B comes in at the outro (bar 88), 8 bars', p8.aBar === 88 && p8.bars === 8 && near(p8.bassA - p8.startA, 4 * 2, 0.01), p8);
check('blend length 32: not enough outro, so B starts 32 bars before the end, on a phrase (bar 72)', p32.aBar === 72 && p32.bars === 32 && near(p32.endA, sh.bar0 + 104 * 2, 0.01), p32);
const tiny = Object.assign({}, sh, { bars: 12, outBar: 4, phase: 0, introBars: 8 }), pt = X.blendPlan({ shape: tiny }, B1, { bars: 16 });
check('a song shorter than the blend: the blend is the whole song', pt.aBar === 0 && pt.bars === 12, pt);
check('vocals: no clash in the planned blend, or a clash counted', X.vocalFit(A2, B2, p2).ok === true && X.vocalFit(Object.assign({}, A1, { vocals: '1'.repeat(104) }), Object.assign({}, B1, { vocals: '1'.repeat(104) }), p1).ok === false);
check('vocals: unknown without both vocal maps', X.vocalFit(A1, B2, p1).ok === null);
const m1 = X.matchScore(A2, B2);
check('match: same key, tempo and energy, vocals apart → 90 or more', m1.score >= 90, m1 && { score: m1.score, t: m1.tempo.score, k: m1.key.score, e: m1.energy.score, v: m1.vocals.score });
const m2 = X.matchScore(A1, Object.assign({}, B1, { key: 22 }));
check('match: clashing keys cap the score at 55', m2.score <= 55 && m2.key.rel === 'clash', m2.score);
const m3 = X.matchScore(A1, Object.assign({}, B1, { bpm: 95 }));
check('match: a tempo out of reach caps it at 30', m3.score <= 30, m3.score);
check('match: an unanalyzed song gives no score', X.matchScore(A1, { bpm: 120 }) === null);
// mashups
const voc = { id: 'v', bpm: 92, key: 21, keyConf: 0.9, energy: 5, shape: sh, vocals: '0'.repeat(8) + '1'.repeat(40) + '0'.repeat(56) };
const beatSong = { id: 'b', bpm: 93, key: 21, keyConf: 0.9, energy: 6, shape: sh, vocals: '0'.repeat(104) };
const ms = X.mashupScore(beatSong, voc);
check('mashup: vocals from the song with words, over the other\'s beat, same key, 1% apart → 85 or more', ms.vocalsFrom.id === 'v' && ms.beatFrom.id === 'b' && ms.score >= 85, ms && { score: ms.score, from: ms.vocalsFrom.id });
check('mashup: keys that clash cap it at 45', X.mashupScore(beatSong, Object.assign({}, voc, { key: 22 })).score <= 45);
check('mashup: under 16 bars of vocals caps it at 35', X.mashupScore(Object.assign({}, beatSong, { vocals: '0'.repeat(104) }), Object.assign({}, voc, { vocals: '1'.repeat(10) + '0'.repeat(94) })).score <= 35);
check('mashup: a song that isn\'t split needs splitting first', X.mashupScore(beatSong, Object.assign({}, voc, { vocals: null })).needSplit === true);
const pool = [beatSong, voc, Object.assign({}, voc, { id: 'far', bpm: 140 }), Object.assign({}, beatSong, { id: 'clash', key: 22 })];
const best = X.bestMashups(pool, { min: 60 });
check('mashup finder: the good pair first, bad pairs left out', best.length >= 1 && best[0].vocalsFrom.id === 'v' && best[0].beatFrom.id === 'b' && best.every((m) => m.score >= 60), best.map((m) => [m.vocalsFrom.id, m.beatFrom.id, m.score]));
const unsplit = Object.assign({}, beatSong, { id: 'u', vocals: null });
check('mashup: the vocals come from the song known to have vocals, not one that isn\'t split', X.mashupScore(unsplit, voc).vocalsFrom.id === 'v' && X.mashupScore(voc, unsplit).vocalsFrom.id === 'v');
const twoUnsplit = X.mashupScore(unsplit, Object.assign({}, unsplit, { id: 'u2' }));
check('mashup: two songs that aren\'t split score lower than a measured pair that fits as well', twoUnsplit.needSplit && twoUnsplit.score < ms.score && twoUnsplit.score <= 85, [twoUnsplit.score, ms.score]);
// the finder against every pair, on 300 made-up songs with random tempos (half and double time too) and keys
let sd = 3;
const rr = () => ((sd = (sd * 1103515245 + 12345) >>> 0) / 4294967296);
const many = Array.from({ length: 300 }, (_, i) => ({ id: 's' + i, bpm: 70 + rr() * 110, key: Math.floor(rr() * 24), keyConf: 0.9, energy: 1 + Math.floor(rr() * 10), shape: sh, vocals: rr() < 0.5 ? '0'.repeat(8) + '1'.repeat(30) + '0'.repeat(66) : null }));
const slow = []; for (let i = 0; i < many.length; i++) for (let j = i + 1; j < many.length; j++) { const m = X.mashupScore(many[i], many[j], {}); if (m && m.score >= 60) slow.push(m); }
slow.sort((a, b) => b.score - a.score || (b.words || 0) - (a.words || 0));
const t1 = Date.now(), fast = X.bestMashups(many, { min: 60, limit: 1e6 }), ms1 = Date.now() - t1;
const pk = (m) => [m.vocalsFrom.id, m.beatFrom.id].sort().join('+') + ':' + m.score;
check(`mashup finder: finds the same pairs as trying every pair (${fast.length} pairs, ${ms1} ms for 300 songs)`, fast.length === slow.length && new Set(fast.map(pk)).size === fast.length && fast.every((m) => slow.some((s2) => pk(s2) === pk(m))), [fast.length, slow.length]);

// ---------- acapellas: songs that are only a voice
const acapNames = [['Mind Blown (Acapella)', 'Mind Blown (Acapella) - Wiz Khalifa, Smoke DZA & Girl Talk.mp3'], ['Song', 'Song [A Cappella].mp3'], ['Hello (Vocals Only)', ''],
  ['Everyday (ft Curren$y) (Acapella)', ''], ['Song Acapella', ''], ['Song - Acapella Version', ''], ['', 'Track (Acappella).wav'], ['Song', 'Song Name Acapella - Artist.mp3']];
check('acapellas by name: "(Acapella)", "[A Cappella]", "(Vocals Only)", "Song Acapella", "Acapella Version", spelled various ways', acapNames.every(([t, n]) => X.isAcapella(t, n)), acapNames.filter(([t, n]) => !X.isAcapella(t, n)));
const notAcap = [['Acapella', 'Kelis - Acapella.mp3'], ['Acapella', 'Acapella - Kelis.mp3'], ['We Aint Them', 'We Aint Them - Childish Gambino.mp3'], ['Capella Grey', ''], ['Free Acapellas Vol 2', '']];
check('…but a song called just "Acapella" is a song, and so are songs that only look alike', notAcap.every(([t, n]) => !X.isAcapella(t, n)), notAcap.filter(([t, n]) => X.isAcapella(t, n)));
check('what\'s measured beats the name: nearly all voice (0.85+) is an acapella, under half isn\'t, in between the name decides',
  X.isAcapella('Plain Song', 'Plain Song.mp3', 0.9) && !X.isAcapella('Song (Acapella)', '', 0.3) && X.isAcapella('Song (Acapella)', '', 0.7) && !X.isAcapella('Plain Song', '', 0.7));
// the analysis: an acapella's voice map comes from the song itself; a split song gets its vocals share
const acapMix = V;
const MA = W.songShape(acapMix, SR, Object.assign({}, T), acapMix, true);
check('an acapella that isn\'t split: its vocals map comes from the song itself (singing in bars 16-31 and 56-71)', MA.vocals === bits && MA.vocalShare == null, MA.vocals);
check('…and when its singing starts, on the nearest beat (bar 17, 0.05 s after the downbeat: on it)', near(MA.voiceAt, BAR0 + 16 * 2, 0.001), MA.voiceAt);
const full = new Float32Array(S.length); for (let i = 0; i < S.length; i++) full[i] = S[i] + V[i];
const MF = W.songShape(full, SR, T, V), MV = W.songShape(acapMix, SR, Object.assign({}, T), V);
check('a split song: its vocals share (well under half for a song with a beat; about all of it for an acapella that was split)', MF.vocalShare > 0 && MF.vocalShare < 0.5 && MV.vocalShare >= 0.95, [MF.vocalShare, MV.vocalShare]);
check('measurements are version 2', MF.v === 2 && MA.v === 2);
// scoring an acapella over a beat
const acap = { id: 'a', acap: true, bpm: 92.5, key: 21, keyConf: 0.9, energy: 2, shape: sh, vocals: '0'.repeat(12) + '1'.repeat(80) + '0'.repeat(12) };
const ov = X.overScore(acap, beatSong);
check('an acapella over a beat in its key, under 1% apart: 95 or more, and no splitting needed', ov && ov.score >= 95 && ov.acap && !ov.needSplit && ov.vocalsFrom.id === 'a' && ov.beatFrom.id === 'b', ov && { score: ov.score, needSplit: ov.needSplit });
check('…its energy is only its voice\'s, so it isn\'t counted (energy 2 or 9: the same score)', X.overScore(Object.assign({}, acap, { energy: 9 }), beatSong).score === ov.score);
check('…keys that clash cap it at 45; a tempo out of reach at 25', X.overScore(Object.assign({}, acap, { key: 22 }), beatSong).score <= 45 && X.overScore(Object.assign({}, acap, { bpm: 120 }), beatSong).score <= 25);
check('an acapella can\'t be the beat', X.overScore(beatSong, acap) === null && X.overScore(acap, Object.assign({}, acap, { id: 'a2' })) === null);
const op = ov.plan;
check('where it comes in: the acapella from the phrase its singing starts in (bar 9), on the beat\'s first phrase after its intro (bar 17)', op && op.bBar === 8 && op.aBar === 16 && near(op.startA, sh.bar0 + 16 * sh.barLen, 0.01) && near(op.startB, sh.bar0 + 8 * sh.barLen, 0.01), op);
check('with where its singing starts measured, the acapella is cued right there', near(X.overPlan(Object.assign({}, acap, { voiceAt: 25.75 }), beatSong).startB, 25.75, 0.001));
check('mashups: an acapella only gives the vocals, whichever way round', X.mashupScore(acap, beatSong).vocalsFrom.id === 'a' && X.mashupScore(beatSong, acap).vocalsFrom.id === 'a');
check('mashups: two acapellas make none (there\'s no beat)', X.mashupScore(acap, Object.assign({}, acap, { id: 'a2' })) === null);
const pool2 = [beatSong, voc, acap, Object.assign({}, acap, { id: 'a2', bpm: 93 })];
const best2 = X.bestMashups(pool2, { min: 40 });
check('mashup finder: acapellas over beats, never as the beat, never two together', best2.length >= 2 && best2.every((m) => !m.beatFrom.acap) && best2.some((m) => m.vocalsFrom.id === 'a'), best2.map((m) => [m.vocalsFrom.id, m.beatFrom.id, m.score]));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
