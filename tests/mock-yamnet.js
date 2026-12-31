// Writes a tiny stand-in for the listening AI's model (YAMNet) with the same input and output, for the tests:
//   input patches [n, 96, 64] (log-mel patches), output scores [n, 521]
//   scores = sigmoid(mean over the 96 frames · W + C): "Music" always (0.9), "Hip hop music" when the low bands are
//   loud against the high ones, "Electronic dance music" the other way round, and "Singing" for the middle bands.
// It's an ONNX file (protocol buffers), written by hand here so the tests don't need any extra tools.
const K = 521, B = 64;
function varint(n) { const out = []; n = BigInt(n); do { let b = Number(n & 0x7Fn); n >>= 7n; if (n) b |= 0x80; out.push(b); } while (n); return out; }
const key = (field, wire) => varint((field << 3) | wire);
const num = (field, v) => [...key(field, 0), ...varint(v)];
const bytes = (field, b) => [...key(field, 2), ...varint(b.length), ...b];
const str = (field, s) => bytes(field, [...Buffer.from(s, 'utf8')]);
const msg = (field, parts) => bytes(field, parts.flat());
const f32 = (arr) => Buffer.from(new Float32Array(arr).buffer);
function tensor(name, dims, raw) { return [...dims.flatMap((d) => num(1, d)), ...num(2, 1), ...str(8, name), ...bytes(9, [...raw])]; }
function valueInfo(name, dims) { // dims: numbers, or a string for a named (free) size
  const shape = dims.flatMap((d) => msg(1, [typeof d === 'string' ? str(2, d) : num(1, d)]));
  return [...str(1, name), ...msg(2, [msg(1, [num(1, 1), msg(2, [shape])])])];
}
const attrInts = (name, vals) => [...str(1, name), ...vals.flatMap((v) => num(8, v)), ...num(20, 7)];
const attrInt = (name, v) => [...str(1, name), ...num(3, v), ...num(20, 2)];
function node(op, ins, outs, attrs = []) { return [...ins.flatMap((x) => str(1, x)), ...outs.flatMap((x) => str(2, x)), ...str(4, op), ...attrs.flatMap((a) => msg(5, [a]))]; }
function weights() {
  const W = new Float32Array(B * K), C = new Float32Array(K).fill(-4);
  C[132] = 2.2; // Music
  for (let b = 0; b < 8; b++) { W[b * K + 212] = 0.06; W[b * K + 240] = -0.06; } // low bands: hip hop; high bands: EDM
  for (let b = 40; b < 48; b++) { W[b * K + 212] = -0.06; W[b * K + 240] = 0.06; }
  C[212] = 0; C[240] = 0;
  for (let b = 20; b < 32; b++) W[b * K + 24] = 0.08; // middle bands: singing
  for (let b = 0; b < 12; b++) W[b * K + 24] = -0.08;
  C[24] = -1;
  return { W, C };
}
function mockYamnet() {
  const { W, C } = weights();
  const graph = [
    msg(1, [node('ReduceMean', ['patches'], ['m'], [attrInts('axes', [1]), attrInt('keepdims', 0)])]),
    msg(1, [node('Gemm', ['m', 'W', 'C'], ['z'])]),
    msg(1, [node('Sigmoid', ['z'], ['scores'])]),
    str(2, 'mock_yamnet'),
    msg(5, [tensor('W', [B, K], f32(W))]),
    msg(5, [tensor('C', [K], f32(C))]),
    msg(11, [valueInfo('patches', ['n', 96, B])]),
    msg(12, [valueInfo('scores', ['n', K])])
  ];
  const model = [num(1, 8), str(2, 'fudprn-tests'), msg(7, graph), msg(8, [str(1, ''), num(2, 17)])];
  return Buffer.from(model.flat());
}
module.exports = { mockYamnet, weights };
if (require.main === module) { require('fs').writeFileSync(process.argv[2], mockYamnet()); console.log('wrote', process.argv[2]); }
