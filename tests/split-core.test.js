// Tests for the song-splitting code that runs in the background worker (the src-split block in index.html):
// the spectrogram in and out of the model, the FLAC writer, and the window-by-window split. Runs in Node.
// Usage: node tests/split-core.test.js index.html   (uses ffmpeg, if installed, to decode the FLAC files)
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
};
const html = fs.readFileSync(process.argv[2] || 'index.html', 'utf8');
const src = html.match(/<script type="text\/plain" id="src-split">([\s\S]*?)<\/script>/)[1];
// the worker's code, run here with a stand-in for the worker's global object (it only sets self.onmessage)
const { SPLIT, modelInput, freqToWave, FlacEncoder, splitSong, VocalCleaner, cleanParts } = new Function('self', 'importScripts', src + '\nreturn { SPLIT, modelInput, freqToWave, FlacEncoder, splitSong, VocalCleaner, cleanParts };')({}, () => {});
const T = SPLIT.T;
const ffmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch (e) { return false; } })();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fudprn-split-'));

let seed = 11;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
function music(n, noise) { // tones, a bass line and some noise bursts
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / 44100, burst = noise && (t % 0.5) < 0.04 ? noise : 0;
    L[i] = 0.3 * Math.sin(2 * Math.PI * 220 * t) + 0.2 * Math.sin(2 * Math.PI * 55 * t) + burst * rnd();
    R[i] = 0.25 * Math.sin(2 * Math.PI * 330 * t + 1) + 0.2 * Math.sin(2 * Math.PI * 55 * t) + burst * rnd();
  }
  return { L, R };
}

// ---------- the spectrogram the model takes in
{
  const { L, R } = music(T, 0.1);
  const inp = modelInput(L, R);
  check('model input sizes: sound [2][343980], spectrogram [4][2048][336]', inp.wave.length === 2 * T && inp.spec.length === 4 * 2048 * 336);
  check('model input sound is left then right', inp.wave[5] === L[5] && inp.wave[T + 5] === R[5]);
  // Independent check of a few values: reflect-pad like HTDemucs, then a plain DFT (torch.stft, normalized, Hann window).
  const pad = 1536, le = Math.ceil(T / 1024), padR = pad + le * 1024 - T;
  const refl = (x, a, b) => { const n = x.length, o = new Float64Array(a + n + b); for (let i = 0; i < o.length; i++) { let j = i - a; if (j < 0) j = -j; if (j >= n) j = 2 * (n - 1) - j; o[i] = x[j]; } return o; };
  const xL = refl(refl(L, pad, padR), 2048, 2048), xR = refl(refl(R, pad, padR), 2048, 2048);
  let worst = 0;
  for (const [f, b] of [[0, 0], [0, 20], [1, 3], [100, 20], [100, 31], [200, 2047], [335, 7], [335, 1024]]) {
    for (const [x, c] of [[xL, 0], [xR, 2]]) {
      let re = 0, im = 0;
      const s0 = (f + 2) * 1024;
      for (let i = 0; i < 4096; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / 4096), a = -2 * Math.PI * b * i / 4096; re += x[s0 + i] * w * Math.cos(a); im += x[s0 + i] * w * Math.sin(a); }
      re /= 64; im /= 64;
      const P = 2048 * 336, d = b * 336 + f;
      worst = Math.max(worst, Math.abs(inp.spec[c * P + d] - re), Math.abs(inp.spec[(c + 1) * P + d] - im));
    }
  }
  check('spectrogram matches a plain DFT (torch.stft conventions)', worst < 2e-4, worst);
  // The model's frequency output goes back through the inverse; feeding the input straight back should return the sound
  // (apart from the edges, which HTDemucs pads with silent frames, and the top frequency it leaves out).
  const P = 4 * 2048 * 336, freq = new Float32Array(4 * P);
  freq.set(inp.spec, 0); for (let i = 0; i < P; i++) freq[3 * P + i] = -2 * inp.spec[i];
  const w0 = freqToWave(freq, 0), w3 = freqToWave(freq, 3);
  let e = 0, e3 = 0;
  for (let i = 3584; i < T - 3584; i++) { e = Math.max(e, Math.abs(w0.L[i] - L[i]), Math.abs(w0.R[i] - R[i])); e3 = Math.max(e3, Math.abs(w3.L[i] + 2 * L[i])); }
  check('inverse spectrogram gives the sound back (inside the edges)', e < 5e-4, e);
  check('each of the 4 tracks is read from its own place', e3 < 1e-3, e3);
  const silent = freqToWave(new Float32Array(4 * P), 1);
  check('a silent track stays silent', silent.L.every((v) => v === 0));
}

// ---------- FLAC files
function crcOk(buf) { // our own check of every frame's CRC-8 and CRC-16
  const crc8 = (a, z) => { let c = 0; for (let i = a; i < z; i++) { c ^= buf[i]; for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 7) & 255 : (c << 1) & 255; } return c; };
  const crc16 = (a, z) => { let c = 0; for (let i = a; i < z; i++) { c ^= buf[i] << 8; for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x8005) & 0xffff : (c << 1) & 0xffff; } return c; };
  let p = 4; for (;;) { const last = buf[p] & 0x80, ln = (buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3]; p += 4 + ln; if (last) break; }
  const starts = [];
  for (let i = p; i < buf.length - 2; i++) {
    if (buf[i] !== 0xFF || buf[i + 1] !== 0xF8) continue;
    let j = i + 4; const lead = buf[j]; j += lead >= 0xF0 ? 4 : lead >= 0xE0 ? 3 : lead >= 0xC0 ? 2 : 1;
    const bs = buf[i + 2] >> 4; if (bs === 6) j += 1; else if (bs === 7) j += 2;
    if (crc8(i, j) === buf[j]) { starts.push(i); i = j; }
  }
  starts.push(buf.length);
  let bad = 0;
  for (let k = 0; k + 1 < starts.length; k++) { const a = starts[k], z = starts[k + 1]; if (crc16(a, z - 2) !== ((buf[z - 2] << 8) | buf[z - 1])) bad++; }
  return { frames: starts.length - 1, bad };
}
const decodeFlac = (file) => { const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 's16le', '-acodec', 'pcm_s16le', '-'], { maxBuffer: 1 << 30 }); return new Int16Array(raw.buffer, raw.byteOffset, raw.length / 2); };
{
  const sig = (n, f) => { const L = new Int16Array(n), R = new Int16Array(n); for (let i = 0; i < n; i++) { const [l, r] = f(i); L[i] = Math.max(-32768, Math.min(32767, Math.round(l))); R[i] = Math.max(-32768, Math.min(32767, Math.round(r))); } return [L, R]; };
  const cases = {
    silence: sig(10000, () => [0, 0]),
    tone: sig(132423, (i) => [12000 * Math.sin(i * 0.05), 12000 * Math.sin(i * 0.05 + 0.3)]),
    'same on both sides': sig(50000, (i) => { const v = 20000 * Math.sin(i * 0.01) + 3000 * rnd(); return [v, v]; }),
    'loud noise': sig(30000, () => [32767 * rnd(), 32767 * rnd()]),
    'full-scale square': sig(20000, (i) => (i % 2 ? [32767, -32768] : [-32768, 32767])),
    '5 samples': sig(5, (i) => [i * 100, -i * 50]),
    'over 2048 frames': sig(4096 * 2050 + 7, (i) => (i > 8e6 ? [3000 * Math.sin(i * 0.003), -2000] : [0, 0])),
  };
  for (const [name, [L, R]] of Object.entries(cases)) {
    const enc = new FlacEncoder(44100, L.length);
    for (let i = 0; i < L.length; i += 3333) enc.push(L.subarray(i, i + 3333), R.subarray(i, i + 3333));
    const buf = new Uint8Array(enc.finish());
    const c = crcOk(buf), want = Math.ceil(L.length / 4096);
    let same = null;
    if (ffmpeg) {
      const f = path.join(tmp, name.replace(/\W+/g, '_') + '.flac');
      fs.writeFileSync(f, buf);
      const d = decodeFlac(f);
      same = d.length === 2 * L.length;
      for (let i = 0; same && i < L.length; i++) if (d[2 * i] !== L[i] || d[2 * i + 1] !== R[i]) same = false;
    }
    check(`FLAC ${name}: ${want} frames, checksums right` + (ffmpeg ? ', decodes to the same samples' : ''), buf[0] === 0x66 && c.frames === want && c.bad === 0 && same !== false, { frames: c.frames, want, bad: c.bad, same });
  }
  const [L, R] = cases.tone, enc = new FlacEncoder(44100, L.length); enc.push(L, R);
  const size = enc.finish().byteLength;
  check('FLAC actually compresses (a tone shrinks to under a third)', size < L.length * 4 / 3, { size, raw: L.length * 4 });
}

// ---------- Clean vocals: the streamed cleaner against a plain whole-song version of the same maths
function fftRef(re, im, inv) { // a separate, plain FFT for the reference
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inv ? 2 : -2) * Math.PI / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(ang * k), wi = Math.sin(ang * k), a = i + k, b = a + len / 2;
      const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}
function cleanRef(v, m, strength) { // one channel, the whole song at once
  const NF = 4096, HOP = 1024, pad = 2048, n = v.length, K = 1 + Math.floor((n + NF) / HOP), B = NF / 2 + 1, b2 = strength * strength;
  const w = Float64Array.from({ length: NF }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / NF));
  const spec = (x, k) => { const re = new Float64Array(NF), im = new Float64Array(NF); for (let i = 0; i < NF; i++) { const a = k * HOP - pad + i; re[i] = a >= 0 && a < n ? x[a] * w[i] : 0; } fftRef(re, im, false); return [re, im]; };
  const V = [], G = [];
  for (let k = 0; k < K; k++) {
    const [vr, vi] = spec(v, k), [mr, mi] = spec(m, k), g = new Float64Array(B);
    for (let b = 0; b < B; b++) { const pv = vr[b] * vr[b] + vi[b] * vi[b]; g[b] = (pv + 1e-12) / (pv + b2 * (mr[b] * mr[b] + mi[b] * mi[b]) + 1e-12); }
    V.push([vr, vi]); G.push(g);
  }
  const y = new Float64Array(n + 3 * NF), ws = new Float64Array(n + 3 * NF);
  for (let k = 0; k < K; k++) {
    const h = k >= 1 && k <= K - 2 ? G[k].map((x, b) => (G[k - 1][b] + x + G[k + 1][b]) / 3) : G[k];
    const f = h.map((x, b) => (b >= 1 && b < B - 1 ? (h[b - 1] + x + h[b + 1]) / 3 : x));
    const re = new Float64Array(NF), im = new Float64Array(NF), [vr, vi] = V[k];
    for (let b = 0; b < B; b++) { re[b] = f[b] * vr[b]; im[b] = f[b] * vi[b]; if (b > 0 && b < B - 1) { re[NF - b] = re[b]; im[NF - b] = -im[b]; } }
    im[0] = 0; im[NF / 2] = 0;
    fftRef(re, im, true);
    for (let i = 0; i < NF; i++) { y[k * HOP + i] += re[i] / NF * w[i]; ws[k * HOP + i] += w[i] * w[i]; }
  }
  const out = new Float32Array(n);
  for (let a = 0; a < n; a++) out[a] = y[a + pad] / ws[a + pad];
  return out;
}
function runCleaner(vL, vR, mL, mR, strength, step) {
  const n = vL.length, cl = new VocalCleaner(n, strength), o = { vL: new Float32Array(n), vR: new Float32Array(n), mL: new Float32Array(n), mR: new Float32Array(n) };
  let at = 0;
  const put = (r) => { for (const k of ['vL', 'vR', 'mL', 'mR']) o[k].set(r[k], at); at += r.vL.length; };
  for (let a = 0; a < n; a += step) { const b = Math.min(n, a + step); put(cl.push(vL.subarray(a, b), vR.subarray(a, b), mL.subarray(a, b), mR.subarray(a, b))); }
  put(cl.finish());
  return Object.assign(o, { count: at });
}
{
  const n = 44100 * 3 + 777, voice = music(n, 0.02), mel = { L: new Float32Array(n), R: new Float32Array(n) };
  for (let i = 0; i < n; i++) { const t = i / 44100; for (const f of [262, 330, 392]) { mel.L[i] += 0.1 * Math.sin(2 * Math.PI * f * t); mel.R[i] += 0.1 * Math.sin(2 * Math.PI * f * t + 0.5); } }
  // the "vocals" part: the voice with 10% of the melody leaking in; the "melody" part: the rest of the melody
  const vL = voice.L.map((x, i) => x + 0.1 * mel.L[i]), vR = voice.R.map((x, i) => x + 0.1 * mel.R[i]);
  const mL = mel.L.map((x) => 0.9 * x), mR = mel.R.map((x) => 0.9 * x);
  const refL = cleanRef(vL, mL, 2), refR = cleanRef(vR, mR, 2);
  const whole = runCleaner(vL, vR, mL, mR, 2, n);
  let same = whole.count === n;
  for (const step of [1, 1000, 4096, 100000]) {
    const o = runCleaner(vL, vR, mL, mR, 2, step);
    for (let i = 0; same && i < n; i++) if (o.vL[i] !== whole.vL[i] || o.vR[i] !== whole.vR[i] || o.mL[i] !== whole.mL[i]) same = false;
  }
  check('Clean vocals: streaming in steps of 1, 1000, 4096 or 100000 samples gives exactly the same result', same);
  let worst = 0; for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(whole.vL[i] - refL[i]), Math.abs(whole.vR[i] - refR[i]));
  check('Clean vocals: the same as a plain whole-song version of the maths (within 3 steps of 16 bits)', worst < 1e-4, worst);
  const o = runCleaner(vL, vR, mL, mR, 2, 257985);
  let sum = 0; for (let i = 0; i < n; i++) sum = Math.max(sum, Math.abs(o.vL[i] + o.mL[i] - vL[i] - mL[i]), Math.abs(o.vR[i] + o.mR[i] - vR[i] - mR[i]));
  check('Clean vocals: what it takes out goes into the melody part (the parts still add up)', sum < 1e-6, sum);
  const e2 = (a, b) => { let t = 0; for (let i = 4096; i < n - 4096; i++) t += (a[i] - b[i]) ** 2; return t; };
  const before = e2(vL, voice.L), after = e2(o.vL, voice.L);
  check('Clean vocals: the leaking melody drops by more than 10 dB', 10 * Math.log10(before / after) > 10, 10 * Math.log10(before / after));
  let dot = 0, vv = 0; for (let i = 4096; i < n - 4096; i++) { dot += o.vL[i] * voice.L[i]; vv += voice.L[i] * voice.L[i]; }
  check('Clean vocals: the voice itself stays (within 1 dB)', Math.abs(10 * Math.log10(dot / vv)) < 1, 10 * Math.log10(dot / vv));
  const off = runCleaner(vL, vR, mL, mR, 0, 50000);
  let id = 0; for (let i = 0; i < n; i++) id = Math.max(id, Math.abs(off.vL[i] - vL[i]));
  check('Clean vocals at strength 0 changes nothing', id < 1e-5, id);
  // the stand-in model's parts (vocals = the song, melody = half of it): the cleaner gives half the vocals to the melody
  const x = music(n, 0.05), half = (a) => a.map((v) => 0.5 * v), mk = runCleaner(x.L, x.R, half(x.L), half(x.R), 2, 77777);
  // (by match, not sample by sample: where a sound starts or stops next to near-silence, the 3-frame smoothing pulls the
  // gain a little towards its quiet neighbour for one frame; the cleanest version JD picked does the same)
  let s2 = 0, ev = 0, em = 0; for (let i = 0; i < n; i++) { s2 += (0.5 * x.L[i]) ** 2; ev += (mk.vL[i] - 0.5 * x.L[i]) ** 2; em += (mk.mL[i] - x.L[i]) ** 2; }
  const mv = 10 * Math.log10(s2 / ev), mm = 10 * Math.log10(4 * s2 / em);
  check('Clean vocals on the stand-in parts: vocals 0.5 x and melody 1 x the song (match over 30 dB)', mv > 30 && mm > 30, { mv, mm });
}

// ---------- the whole split, with a stand-in for the model (the same maths as tests/mock-model.js)
(async () => {
  const { A, B } = require('./mock-model');
  const n = Math.round(44100 * 21.3), { L, R } = music(n, 0.05), P = 2048 * 336;
  let calls = 0;
  const runModel = async (wave, spec) => {
    calls++;
    const time = new Float32Array(4 * 2 * T), freq = new Float32Array(4 * 4 * P);
    for (let t = 0; t < 4; t++) { for (let i = 0; i < 2 * T; i++) time[t * 2 * T + i] = A[t] * wave[i]; for (let i = 0; i < 4 * P; i++) freq[t * 4 * P + i] = B[t] * spec[i]; }
    return { time, freq };
  };
  const prog = [];
  const t0 = Date.now();
  const parts = await splitSong(L, R, runModel, (frac, done, total) => prog.push([frac, done, total]));
  const ms = Date.now() - t0;
  const segs = Math.ceil(n / Math.floor(T * 0.75));
  check(`split: ${segs} overlapping windows for a 21 s song, progress after each`, calls === segs && prog.length === segs && prog[segs - 1][0] === 1, { calls, prog: prog.length });
  check('split: four FLAC files named like the model\'s tracks', ['drums', 'bass', 'other', 'vocals'].every((k) => parts[k] instanceof ArrayBuffer && new Uint8Array(parts[k])[0] === 0x66));
  console.log(`  info split of 21 s took ${ms} ms in Node with the stand-in model`);
  if (ffmpeg) {
    const want = { drums: 0.5, bass: 0.5, other: 0.5, vocals: 1.0 }, errs = {};
    for (const k of Object.keys(want)) {
      const f = path.join(tmp, k + '.flac'); fs.writeFileSync(f, Buffer.from(parts[k]));
      const d = decodeFlac(f);
      let e = 0, eEdge = 0;
      if (d.length !== 2 * n) { errs[k] = 'length ' + d.length / 2; continue; }
      for (let i = 0; i < n; i++) {
        const err = Math.max(Math.abs(d[2 * i] / 32768 - want[k] * L[i]), Math.abs(d[2 * i + 1] / 32768 - want[k] * R[i]));
        if (i >= 4096 && i < n - 4096) e = Math.max(e, err); else eEdge = Math.max(eEdge, err);
      }
      errs[k] = [+e.toFixed(5), +eEdge.toFixed(3)];
    }
    console.log('  info split error per part [inside, at the song edges]', JSON.stringify(errs));
    check('split: each part is its share of the song (both model outputs, all window joins)', Object.values(errs).every((x) => Array.isArray(x) && x[0] < 3e-3), errs);
  }
  if (ffmpeg) {
    // cleaning while splitting, and cleaning parts that were split before, come out the same (to a few 16-bit steps)
    const withClean = await splitSong(L, R, runModel, () => {}, null, 2);
    const dec = (ab, name) => { const f = path.join(tmp, name + '.flac'); fs.writeFileSync(f, Buffer.from(ab)); return decodeFlac(f); };
    const toF = (d, c) => Float32Array.from({ length: d.length / 2 }, (_, i) => d[2 * i + c] / 32768);
    const rv = dec(parts.vocals, 'raw_v'), rm = dec(parts.other, 'raw_m');
    const later = await cleanParts(toF(rv, 0), toF(rv, 1), toF(rm, 0), toF(rm, 1), 2, () => {});
    // (not bit for bit: the 16-bit rounding of the saved parts nudges the gate where a part is near silence)
    let match = Infinity;
    for (const [a, b] of [[withClean.vocals, later.vocals], [withClean.other, later.other]]) {
      const x = dec(a, 'a'), y = dec(b, 'b');
      if (x.length !== y.length) { match = -Infinity; break; }
      let s2 = 0, e2 = 0; for (let i = 0; i < x.length; i++) { s2 += x[i] * x[i]; e2 += (x[i] - y[i]) ** 2; }
      match = Math.min(match, 10 * Math.log10(s2 / Math.max(e2, 1e-9)));
    }
    check('Clean vocals while splitting = cleaning the saved parts later (match over 50 dB)', match > 50, match);
    const dv = dec(withClean.vocals, 'cv'), dm = dec(withClean.other, 'cm'), dd = dec(withClean.drums, 'cd');
    let ev = 0, em = 0, ed = 0;
    for (let i = 8192; i < n - 8192; i++) { ev = Math.max(ev, Math.abs(dv[2 * i] / 32768 - 0.5 * L[i])); em = Math.max(em, Math.abs(dm[2 * i] / 32768 - L[i])); ed = Math.max(ed, Math.abs(dd[2 * i] / 32768 - 0.5 * L[i])); }
    check('split with Clean vocals (stand-in model): vocals 0.5 x, melody 1 x, drums untouched', ev < 3e-3 && em < 3e-3 && ed < 3e-3, { ev, em, ed });
  }
  let stopAt = 0;
  const cut = await splitSong(L, R, runModel, () => {}, () => ++stopAt > 1).then(() => 'finished', (e) => e.message);
  check('split: Cancel stops it between windows', cut === 'cancelled', cut);
  const short = music(1000, 0), sp = await splitSong(short.L, short.R, runModel, () => {});
  check('split: a very short sound works too', new Uint8Array(sp.vocals)[0] === 0x66);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
