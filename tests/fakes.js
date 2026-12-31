// Fakes shared by the browser tests: a pretend DDJ-FLX4 over Web MIDI, a pretend file system, a Brave-like browser,
// and a WAV reader for checking files the app writes.
const FAKES = () => {
  window.FUD_LRCLIB = window.FUD_LRCLIB || 'off'; // no online lyrics lookups in the tests unless a test sets up its own LRCLIB
  const input = { id: 'in1', name: 'DDJ-FLX4', onmidimessage: null };
  const output = { id: 'out1', name: 'DDJ-FLX4', sent: [], send(d) { this.sent.push(Array.from(d)); } };
  const make = (sysex) => ({ inputs: new Map([['in1', input]]), outputs: new Map([['out1', output]]), onstatechange: null, sysexEnabled: !!sysex });
  window.__fake = { input, output, ts: 1000, fire(...b) { this.ts += 5; input.onmidimessage({ data: new Uint8Array(b), timeStamp: this.ts }); } };
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: async (o) => make(o && o.sysex), configurable: true });
  // A pretend file system: files written through the save picker or a folder handle land in window.__files.
  window.__files = {};
  const makeWriter = (path) => {
    let data = new Uint8Array(0), at = 0;
    const put = (bytes, pos) => {
      const need = pos + bytes.length;
      if (need > data.length) { const n = new Uint8Array(Math.max(need, data.length * 2)); n.set(data); data = n; }
      data.set(bytes, pos);
      window.__files[path] = { bytes: data, size: Math.max((window.__files[path] && window.__files[path].size) || 0, need), closed: false };
    };
    const toBytes = (d) => (d instanceof ArrayBuffer ? new Uint8Array(d) : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new TextEncoder().encode(String(d)));
    return {
      async write(d) {
        if (d instanceof Blob) d = await d.arrayBuffer(); // the real file system takes Blobs too
        if (d && d.type === 'write' && d.data instanceof Blob) d = Object.assign({}, d, { data: await d.data.arrayBuffer() });
        if (d && d.type === 'write') { put(toBytes(d.data), d.position != null ? d.position : at); if (d.position == null) at += toBytes(d.data).length; return; }
        const b = toBytes(d); put(b, at); at += b.length;
      },
      async close() { window.__files[path].closed = true; window.__files[path].lastModified = window.__mtime || Date.now(); }, // (like a real file: the time it was saved)
      async abort() { delete window.__files[path]; }
    };
  };
  const fileHandle = (path, name) => ({ kind: 'file', name, createWritable: async () => makeWriter(path), getFile: async () => { const f = window.__files[path]; return new File([f.bytes.slice(0, f.size)], name, f.lastModified ? { lastModified: f.lastModified } : undefined); } });
  window.__pickerCalls = 0;
  window.showSaveFilePicker = async (o) => {
    window.__pickerCalls++;
    if (window.__pickerRefuseOnce) { window.__pickerRefuseOnce = false; throw new DOMException('Must be handling a user gesture to show a file picker.', 'SecurityError'); }
    if (navigator.userActivation && !navigator.userActivation.isActive) throw new DOMException('Must be handling a user gesture to show a file picker.', 'SecurityError');
    return fileHandle('picked/' + o.suggestedName, o.suggestedName);
  };
  window.__fakeDir = (name, opt) => {
    const files = new Map(), dirs = new Map(), deny = !!(opt && opt.deny);
    const dir = {
      kind: 'directory', name,
      queryPermission: async () => (deny ? 'prompt' : 'granted'), requestPermission: async () => (deny ? 'denied' : 'granted'),
      async getDirectoryHandle(n, o) { if (!dirs.has(n)) { if (!(o && o.create)) throw new DOMException('no such folder', 'NotFoundError'); dirs.set(n, window.__fakeDir(name + '/' + n)); } return dirs.get(n); },
      async getFileHandle(n, o) { if (!files.has(n)) { if (!(o && o.create)) throw new DOMException('no such file', 'NotFoundError'); files.set(n, fileHandle(name + '/' + n, n)); } return files.get(n); },
      async *entries() { for (const [n, h] of files) yield [n, h]; for (const [n, h] of dirs) yield [n, h]; }
    };
    return dir;
  };
};

// Brave keeps the File System Access feature (the folder and save pickers) off unless you turn it on.
const BRAVE = () => {
  for (const k of ['showSaveFilePicker', 'showOpenFilePicker', 'showDirectoryPicker']) {
    try { delete window[k]; } catch (e) { /* ignore */ }
    if (window[k]) Object.defineProperty(window, k, { value: undefined, configurable: true, writable: true });
  }
  Object.defineProperty(Navigator.prototype, 'brave', { configurable: true, get: () => ({ isBrave: async () => true }) });
};
const parseWav = (buf) => {
  const tag = (o) => buf.toString('ascii', o, o + 4);
  const w = { size: buf.length, riff: tag(0), riffSize: buf.readUInt32LE(4), wave: tag(8), fmt: tag(12), pcm: buf.readUInt16LE(20), ch: buf.readUInt16LE(22), sr: buf.readUInt32LE(24), bits: buf.readUInt16LE(34), data: tag(36), dataSize: buf.readUInt32LE(40) };
  const n = Math.floor((buf.length - 44) / 2);
  let sum = 0;
  for (let i = 0; i < n; i++) { const v = buf.readInt16LE(44 + i * 2) / 32768; sum += v * v; }
  w.rms = Math.sqrt(sum / Math.max(1, n)); w.secs = w.dataSize / (w.sr * 4);
  return w;
};

module.exports = { FAKES, BRAVE, parseWav };
