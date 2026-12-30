// Writes a tiny stand-in for the song-splitting model (HTDemucs) with the same inputs and outputs, for the tests:
//   inputs  mix [1, 2, 343980] (the sound) and spec [1, 4, 2048, 336] (its spectrogram)
//   outputs freq_out [1, 4, 4, 2048, 336] = b[track] * spec and time_out [1, 4, 2, 343980] = a[track] * mix
// With a = [0.5, 0, 0.25, 0] and b = [0, 0.5, 0.25, 1] the four parts come out as 0.5, 0.5, 0.5 and 1.0 times the song,
// which checks both of the model's outputs and everything the app does around them.
// It's an ONNX file (protocol buffers), written by hand here so the tests don't need any extra tools.
const T = 343980, BINS = 2048, FRAMES = 336;
const A = [0.5, 0, 0.25, 0], B = [0, 0.5, 0.25, 1];

function varint(n) { const out = []; n = BigInt(n); do { let b = Number(n & 0x7Fn); n >>= 7n; if (n) b |= 0x80; out.push(b); } while (n); return out; }
const key = (field, wire) => varint((field << 3) | wire);
const num = (field, v) => [...key(field, 0), ...varint(v)];
const bytes = (field, b) => [...key(field, 2), ...varint(b.length), ...b];
const str = (field, s) => bytes(field, [...Buffer.from(s, 'utf8')]);
const msg = (field, parts) => bytes(field, parts.flat());

function tensor(name, dims, type, raw) { // TensorProto: dims 1, data_type 2, name 8, raw_data 9
  return [...dims.flatMap((d) => num(1, d)), ...num(2, type), ...str(8, name), ...bytes(9, [...raw])];
}
const f32 = (arr) => Buffer.from(new Float32Array(arr).buffer);
const i64 = (arr) => Buffer.from(new BigInt64Array(arr.map(BigInt)).buffer);
function valueInfo(name, dims) { // ValueInfoProto name 1, type 2 -> TypeProto.tensor_type 1 -> elem_type 1, shape 2 -> dim 1 -> dim_value 1
  const shape = dims.flatMap((d) => msg(1, [num(1, d)]));
  return [...str(1, name), ...msg(2, [msg(1, [num(1, 1), msg(2, [shape])])])];
}
function node(op, ins, outs) { return [...ins.flatMap((x) => str(1, x)), ...outs.flatMap((x) => str(2, x)), ...str(4, op)]; }

function mockModel() {
  const graph = [
    msg(1, [node('Unsqueeze', ['mix', 'ax1'], ['mix_u'])]),
    msg(1, [node('Mul', ['mix_u', 'a'], ['time_out'])]),
    msg(1, [node('Unsqueeze', ['spec', 'ax1'], ['spec_u'])]),
    msg(1, [node('Mul', ['spec_u', 'b'], ['freq_out'])]),
    str(2, 'mock_htdemucs'),
    msg(5, [tensor('a', [1, 4, 1, 1], 1, f32(A))]),
    msg(5, [tensor('b', [1, 4, 1, 1, 1], 1, f32(B))]),
    msg(5, [tensor('ax1', [1], 7, i64([1]))]),
    msg(11, [valueInfo('mix', [1, 2, T])]),
    msg(11, [valueInfo('spec', [1, 4, BINS, FRAMES])]),
    msg(12, [valueInfo('freq_out', [1, 4, 4, BINS, FRAMES])]), // the frequency output first: the app finds outputs by shape
    msg(12, [valueInfo('time_out', [1, 4, 2, T])]),
  ];
  const model = [num(1, 8), str(2, 'fudprn-tests'), msg(7, graph), msg(8, [str(1, ''), num(2, 17)])];
  return Buffer.from(model.flat());
}

module.exports = { mockModel, A, B };
if (require.main === module) { require('fs').writeFileSync(process.argv[2], mockModel()); console.log('wrote', process.argv[2]); }
