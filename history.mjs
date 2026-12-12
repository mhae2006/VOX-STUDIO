export function snapshot(tracks, master, buses = []) {
  return {
    buses: structuredClone(buses),
    tracks: tracks.map(({ b, ...t }) => ({ ...structuredClone(t), b })),
    master: structuredClone(master),
  };
}
export class History {
  constructor(limit = 20) {
    this.limit = limit;
    this.past = [];
    this.future = [];
    this.current = null;
  }
  commit(s) {
    if (this.current && same(this.current, s)) return false;
    if (this.current) this.past.push(this.current);
    if (this.past.length > this.limit) this.past.shift();
    this.current = s;
    this.future = [];
    return true;
  }
  undo() {
    if (!this.past.length) return null;
    this.future.push(this.current);
    return (this.current = this.past.pop());
  }
  redo() {
    if (!this.future.length) return null;
    this.past.push(this.current);
    return (this.current = this.future.pop());
  }
}
function same(a, b) {
  return (
    JSON.stringify(a.buses) === JSON.stringify(b.buses) &&
    a.tracks.length === b.tracks.length &&
    a.tracks.every(
      (t, i) =>
        t.b === b.tracks[i].b &&
        JSON.stringify({ ...t, b: null }) ===
          JSON.stringify({ ...b.tracks[i], b: null }),
    ) &&
    JSON.stringify(a.master) === JSON.stringify(b.master)
  );
}
export function pack(s) {
  let buffers = [],
    ids = new Map();
  return {
    version: 2,
    buses: s.buses,
    master: s.master,
    tracks: s.tracks.map(({ b, ...t }) => {
      if (!ids.has(b)) {
        ids.set(b, buffers.length);
        buffers.push({
          rate: b.sampleRate,
          channels: Array.from(
            { length: Math.min(2, b.numberOfChannels) },
            (_, i) => new Float32Array(b.getChannelData(i)),
          ),
        });
      }
      return { ...t, buffer: ids.get(b) };
    }),
    buffers,
  };
}
export function unpack(p, ctx) {
  if (p.version !== 2) throw Error('지원하지 않는 복구 형식');
  let buffers = p.buffers.map((x) => {
    let b = ctx.createBuffer(x.channels.length, x.channels[0].length, x.rate);
    x.channels.forEach((a, i) => b.copyToChannel(a, i));
    return b;
  });
  return {
    buses: p.buses || [],
    master: p.master,
    tracks: p.tracks.map(({ buffer, ...t }) => ({ ...t, b: buffers[buffer] })),
  };
}
export async function storage(mode, value) {
  let db = await new Promise((resolve, reject) => {
    let r = indexedDB.open('vox-recovery', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('projects');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      let tx = db.transaction(
          'projects',
          mode === 'get' ? 'readonly' : 'readwrite',
        ),
        s = tx.objectStore('projects'),
        r = mode === 'get' ? s.get('latest') : s.put(value, 'latest');
      tx.oncomplete = () => resolve(r.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
