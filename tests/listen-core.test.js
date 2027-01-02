// Tests for step 8's listening worker (the src-listen block, built the way the app builds it, with the song analysis,
// the key and tempo fits and the set maths): resampling, YAMNet's log-mel patches, a song listened to (with a stand-in
// for ONNX Runtime) and a whole set measured from its sound. In Node.
// Usage: node tests/listen-core.test.js index.html
const fs = require('fs');
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};
const html = fs.readFileSync(process.argv[2] || 'index.html', 'utf8');
const block = (id) => html.match(new RegExp(`<script type="text/plain" id="${id}">([\\s\\S]*?)</script>`))[1];
const near = (a, b, t) => typeof a === 'number' && Math.abs(a - b) <= t;
const MX = new Function(block('src-match') + '\nreturn { keyFit, tempoFit, camelotOf };')();

// ---------- the worker, as the app builds it (each block in a scope of its own), in a stand-in for a worker's `self`
const wrap = (name, id, names) => `const ${name} = (function () {\n${block(id)}\nreturn { ${names} };\n})();\n`;
const src = wrap('ANA', 'src-worker', 'tempo, keyOf, energyOf') + wrap('MXW', 'src-match', 'keyFit, tempoFit, energyFit')
  + wrap('SCW', 'src-score', 'setNovelty, setChanges, setSegments, pulseOf, setStats, vibeOf') + block('src-listen');
// A stand-in for ONNX Runtime: a "model" that hears a voice when the patch's middle bands (about 600 to 2400 Hz) are
// louder than its low ones, and hip hop when the low ones are loud.
let runs = 0;
const fakeOrt = {
  env: { wasm: {}, webgpu: {} },
  Tensor: class { constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; } },
  InferenceSession: { create: async (bytes) => {
    if (!bytes || !bytes.length) throw new Error('no model');
    return { inputNames: ['patches'], outputNames: ['scores'], inputMetadata: [{ isTensor: true, shape: ['n', 96, 64] }],
      run: async (feeds) => {
        runs++;
        const t = feeds.patches, n = t.dims[0], out = new Float32Array(n * 521);
        for (let i = 0; i < n; i++) {
          const band = new Float64Array(64);
          for (let f = 0; f < 96; f++) for (let b = 0; b < 64; b++) band[b] += t.data[(i * 96 + f) * 64 + b] / 96;
          let lo = 0, mid = -Infinity;
          for (let b = 0; b < 12; b++) lo += band[b] / 12;
          for (let b = 22; b < 38; b++) mid = Math.max(mid, band[b]);
          const sig = (x) => 1 / (1 + Math.exp(-x));
          out[i * 521 + 24] = sig(1.5 * (mid - lo) - 3); out[i * 521 + 132] = 0.9; out[i * 521 + 212] = sig(lo + 2); out[i * 521 + 240] = sig(-lo - 2);
        }
        return { scores: { dims: [n, 521], data: out } };
      } };
  } }
};
function makeWorker() {
  const posted = [], self = { postMessage: (m) => posted.push(m), navigator: {} };
  const api = new Function('self', 'importScripts', src + '\nreturn { resampler, frontEnd, patchCount, YAM, MEL };')(self, () => { self.ort = fakeOrt; });
  const waitFor = async (pred, ms = 120000) => { const t0 = Date.now(); for (;;) { const m = posted.find(pred); if (m) return m; if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); } };
  return { self, posted, api, send: (m) => self.onmessage({ data: m }), waitFor };
}
const { api: W } = makeWorker();

// ---------- resampling
{
  for (const [from, f] of [[44100, 1000], [48000, 3000], [22050, 5000]]) {
    const n = from, x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = Math.sin(2 * Math.PI * f * i / from);
    const rs = W.resampler(from, 16000), parts = [];
    for (let a = 0; a < n; a += 3001) parts.push(rs.push(x.subarray(a, a + 3001)));
    parts.push(rs.end());
    const y = new Float32Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { y.set(p, o); o += p.length; }
    let e = 0; for (let j = 100; j < y.length - 100; j++) e = Math.max(e, Math.abs(y[j] - Math.sin(2 * Math.PI * f * j / 16000)));
    check(`resample ${from} → 16000 Hz: a ${f} Hz tone comes out right (in chunks)`, y.length === Math.floor((n - 1) * 16000 / from) + 1 && e < 1e-3, [y.length, e]);
  }
  const x = new Float32Array(44100); for (let i = 0; i < x.length; i++) x[i] = Math.sin(2 * Math.PI * 10000 * i / 44100);
  const y = W.resampler(44100, 16000).push(x); let e = 0; for (let j = 100; j < y.length - 100; j++) e += y[j] * y[j];
  check('resample: a 10 kHz tone (above the new Nyquist) is filtered out, not folded down', 10 * Math.log10(e / (y.length - 200) / 0.5) < -60, 10 * Math.log10(e / (y.length - 200) / 0.5));
  const same = W.resampler(16000, 16000).push(Float32Array.of(1, 2, 3));
  check('resample: the same rate passes through', same.length === 3 && same[2] === 3);
}

// ---------- YAMNet's patches
{
  check('patches: YAMNet\'s count (one for a short sound; padded to whole hops)', [[100, 1], [15600, 1], [15601, 2], [15600 + 15360, 2], [15600 + 15361, 3], [16000 * 60, 63]].every(([n, k]) => W.patchCount(n, 96) === k), [W.patchCount(16000 * 60, 96)]);
  const fe = W.frontEnd({ hop: 96 }); fe.push(new Float32Array(20000)); fe.end();
  const sil = fe.take();
  check('patches: silence is log(0.001) everywhere', sil.length === 2 && sil.every((p) => p.every((v) => near(v, Math.log(0.001), 1e-6))));
  const tone = new Float32Array(16000 * 2); for (let i = 0; i < tone.length; i++) tone[i] = 0.5 * Math.sin(2 * Math.PI * 1000 * i / 16000);
  const f2 = W.frontEnd({ hop: 96 }); f2.push(tone); f2.end();
  const p = f2.take()[0], band = Array.from(p.subarray(50 * 64, 51 * 64)), top = band.indexOf(Math.max(...band));
  const mel = (f) => 1127 * Math.log(1 + f / 700), want = (mel(1000) - mel(125)) / ((mel(7500) - mel(125)) / 65) - 1;
  check('patches: a 1 kHz tone peaks in the mel band around 1 kHz', Math.abs(top - want) <= 1, [top, want]);
  const parts = W.frontEnd({ hop: 48 }), whole = W.frontEnd({ hop: 48 });
  for (let a = 0; a < tone.length; a += 777) parts.push(tone.subarray(a, a + 777));
  parts.end(); whole.push(tone); whole.end();
  const pa = parts.take(), pw = whole.take();
  check('patches: the same in chunks as in one go (hop 0.48 s)', pa.length === pw.length && pa.length === W.patchCount(tone.length, 48) && pa.every((q, i) => q.every((v, k) => v === pw[i][k])), [pa.length, pw.length]);
  check('patches: 64 mel bands, the first starting above DC', W.MEL.length === 64 && W.MEL[0].k0 >= 1);
}

// ---------- a song listened to: the worker's own messages, with the stand-in runtime
(async () => {
  const w = makeWorker();
  await w.send({ type: 'init', model: new ArrayBuffer(16), ortBase: 'https://example.test/' });
  const ready = await w.waitFor((m) => m.type === 'ready' || m.type === 'error');
  check('song: the worker starts the model', ready.type === 'ready', ready);
  const SR = 44100, n = SR * 20, x = new Float32Array(n);
  for (let i = 0; i < n; i++) { const t = i / SR; x[i] = 0.4 * Math.sin(2 * Math.PI * 55 * t) + (t >= 8 && t < 14 ? 0.3 * Math.sin(2 * Math.PI * 1200 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 5 * t)) : 0); }
  await w.send({ type: 'song', id: 7, mono: x, sr: SR });
  const r = await w.waitFor((m) => m.id === 7 && (m.type === 'song' || m.type === 'error'));
  check('song: scores for each second of it', r.type === 'song' && r.patches === 21 && r.voice.length === 21 && near(r.hop, 0.96, 1e-9), r.type === 'song' ? [r.patches, r.voice.length] : r);
  const v = Array.from(r.voice || []), inVoice = v.slice(9, 14), outside = v.slice(0, 7).concat(v.slice(16));
  check('song: the voice score is high where there\'s a voice (8 to 14 s) and low elsewhere', Math.min(...inVoice) > 0.6 && Math.max(...outside) < 0.4, v.map((q) => Math.round(q * 100) / 100));
  check('song: the mean of each class over the song', r.mean.length === 521 && near(r.mean[132], 0.9, 1e-6));
  check('song: progress reported', w.posted.some((m) => m.type === 'progress' && m.id === 7));
  check('song: the patches go to the model in batches', runs >= 1 && runs <= 2, runs);

  // ---------- a whole set: three songs, a clean blend then a train wreck
  const S = 22050, BPM = [124, 124, 132], SONG = 100, XF = 16;
  const TABLE = new Float32Array(4096); for (let i = 0; i < 4096; i++) { let q = 0; for (let h = 1; h <= 5; h++) q += Math.sin(2 * Math.PI * h * i / 4096) / h; TABLE[i] = q * 0.6; }
  let seed = 9; const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296) * 2 - 1;
  const midiF = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function song(bpm, chords, secs) { // drums, bass and a chord pad, at bpm, round a 4-chord loop
    const y = new Float32Array(Math.round(secs * S)), beat = 60 / bpm;
    const tone = (f, t0, t1, amp) => { const a = Math.floor(t0 * S), b = Math.min(y.length, Math.floor(t1 * S)), step = f * 4096 / S; let ph = 0; for (let i = a; i < b; i++) { const env = Math.min(1, (i - a) / (0.01 * S)) * Math.min(1, (b - i) / (0.03 * S)); y[i] += amp * env * TABLE[ph | 0]; ph += step; if (ph >= 4096) ph -= 4096; } };
    for (let k = 0; k * beat < secs; k++) {
      const t = k * beat, a = Math.floor(t * S);
      let ph = 0; for (let i = 0; i < 0.15 * S && a + i < y.length; i++) { const f = 50 + 90 * Math.exp(-i / (0.02 * S)); ph += 2 * Math.PI * f / S; y[a + i] += 0.7 * Math.exp(-i / (0.05 * S)) * Math.sin(ph); }
      if (k % 2 === 1) for (let i = 0; i < 0.1 * S && a + i < y.length; i++) y[a + i] += 0.25 * Math.exp(-i / (0.03 * S)) * rnd();
      for (const off of [0, 0.5]) { const h = Math.floor((t + off * beat) * S); let p = 0; for (let i = 0; i < 0.03 * S && h + i < y.length; i++) { const nz = rnd(); y[h + i] += 0.08 * Math.exp(-i / (0.006 * S)) * (nz - p); p = nz; } }
      if (k % 4 === 0) { const c = chords[(k / 4) % chords.length]; for (const iv of c) tone(midiF(iv + 60), t, t + 4 * beat, 0.07); tone(midiF(c[0] + 36), t, t + 4 * beat, 0.12); }
    }
    return y;
  }
  const Am = [[9, 12, 16], [5, 9, 12], [0, 4, 7], [7, 11, 14]], Dm = [[2, 5, 9], [10, 14, 17], [5, 9, 12], [0, 4, 7]], Fs = [[6, 10, 13], [11, 15, 18], [1, 5, 8], [6, 10, 13]];
  const songs = [song(BPM[0], Am, SONG + XF), song(BPM[1], Dm, SONG + XF), song(BPM[2], Fs, SONG)];
  // song 2 comes in at 92 s on song 1's beat (92 s is a whole number of beats at 124 BPM, plus nothing), equal power over 16 s
  const total = Math.round((3 * SONG - XF) * S), mix = new Float32Array(total), starts = [0, SONG - XF / 2 - XF / 2, 2 * SONG - XF];
  const b2 = Math.round(Math.round((SONG - XF) / (60 / 124)) * (60 / 124) * S); starts[1] = b2 / S;
  starts[2] = starts[1] + SONG - XF + 1.37; // (song 3 comes in off song 2's beat, at another tempo: a train wreck)
  for (let k = 0; k < 3; k++) {
    const a = Math.round(starts[k] * S), y = songs[k], nextStart = k < 2 ? Math.round(starts[k + 1] * S) : Infinity;
    for (let i = 0; i < y.length && a + i < total; i++) {
      const at = a + i;
      let g = 1;
      if (k > 0 && i < XF * S) g *= Math.sin((Math.PI / 2) * i / (XF * S)); // fading in
      if (at >= nextStart) { const q = (at - nextStart) / (XF * S); g *= q >= 1 ? 0 : Math.cos((Math.PI / 2) * q); } // fading out
      mix[at] += g * y[i];
    }
  }
  const s = makeWorker();
  await s.send({ type: 'set-begin', id: 3, sr: S, ai: false });
  for (let a = 0; a < total; a += S * 20) await s.send({ type: 'set-chunk', id: 3, mono: mix.slice(a, a + S * 20) });
  await s.send({ type: 'set-end', id: 3 });
  const t0 = Date.now(), res = await s.waitFor((m) => m.id === 3 && (m.type === 'set' || m.type === 'error'), 300000), P = res.profile;
  check('set: measured', res.type === 'set' && P && P.stats, res.type === 'error' ? res : null);
  if (P) {
    const c1 = starts[1] + XF / 2, c2 = starts[2] + XF / 2;
    check(`set: two song changes, near ${Math.round(c1)} s and ${Math.round(c2)} s`, P.changes.length === 2 && near(P.changes[0].t, c1, 8) && near(P.changes[1].t, c2, 8), P.changes.map((c) => c.t));
    check('set: three songs over the whole length', P.songs === 3 && near(P.seconds, total / S, 1) && P.segs[0].t0 === 0, [P.songs, P.seconds]);
    check('set: each song\'s tempo measured (124, 124, 132)', P.segs.length === 3 && P.segs.every((g, i) => near(g.bpm, BPM[i], 1.5)), P.segs.map((g) => g.bpm));
    const cam = P.segs.map((g) => MX.camelotOf(g.key)), names = cam.map((c) => c && c.n + c.ab);
    // (A minor-F-C-G is also C major's loop, and D minor-B♭-F-C is F major's: either letter is right for those two)
    check('set: keys 8 (A minor or C major), 7 (D minor or F major), 2B (F♯ major)', /^8[AB],7[AB],2B$/.test(names.join(',')), names);
    check('set: the beatmatched blend pulses more clearly than the train wreck', P.changes[0].clarity > P.changes[1].clarity && P.changes[0].clarity > 0.7, P.changes.map((c) => c.clarity));
    check('set: equal-power blends keep the level steady (within 3 dB)', P.changes.every((c) => Math.abs(c.level) <= 3), P.changes.map((c) => c.level));
    const span = P.segs[P.segs.length - 1].t1 - P.segs[0].t0;
    check('set: the silence after the music isn\'t a song', near(span, starts[2] + SONG, 8), span);
    check('set: stats (pace over the music, keys, tempo step)', near(P.stats.songsPer10, 3 / (span / 600), 0.11) && P.stats.keyMatch === 50 && near(P.stats.tempoStep, 3.2, 1), P.stats);
    check('set: no vibe without the listening AI', P.stats.vibe === null && P.segs.every((g) => g.vibe === null));
    check('set: progress for each chunk', s.posted.filter((m) => m.type === 'set-progress' && m.id === 3).length === Math.ceil(total / (S * 20)));
    console.log(`  (set of ${Math.round(total / S)} s measured in ${Date.now() - t0} ms after its last chunk)`);
  }
  // cancelling drops the set
  const c = makeWorker();
  await c.send({ type: 'set-begin', id: 4, sr: S, ai: false });
  await c.send({ type: 'set-chunk', id: 4, mono: mix.slice(0, S * 10) });
  await c.send({ type: 'cancel' });
  await c.send({ type: 'set-end', id: 4 });
  await new Promise((r) => setTimeout(r, 300));
  check('set: a cancelled set gives no result', !c.posted.some((m) => m.type === 'set'), c.posted.map((m) => m.type));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
