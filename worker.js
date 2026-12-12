import { clip } from './edit.mjs';
import { chain, process, wav } from './render.mjs';

self.onmessage = ({
  data: { tracks, master, buses = [], rate, bits, dry },
}) => {
  try {
    const solo = tracks.some((t) => t.solo);
    const groups = new Map();
    let n = 0;
    for (const raw of tracks) {
      const t = clip(raw, rate);
      n = Math.max(n, t.offset + t.l.length);
      if (t.mute || (solo && !t.solo)) continue;
      const route = !dry && buses[t.bus]?.fx.some((f) => !f.off) ? t.bus : -1;
      if (!groups.has(route)) groups.set(route, []);
      groups.get(route).push(t);
    }
    if (n > rate * 300) throw Error('프로젝트 5분 제한');
    const L = new Float32Array(n),
      R = new Float32Array(n);
    let done = 0;
    function apply(l, r, fx) {
      const engines = dry ? [] : chain(fx, rate);
      return engines.length ? process(l, r, engines, l.length) : [l, r];
    }
    for (const [route, inputs] of groups) {
      const left = route === -1 ? L : new Float32Array(n),
        right = route === -1 ? R : new Float32Array(n);
      for (const t of inputs) {
        const [l, r] = apply(t.l, t.r, t.fx);
        const g = 10 ** (t.db / 20),
          a = g * Math.min(1, 1 - t.pan),
          b = g * Math.min(1, 1 + t.pan);
        for (let i = 0; i < l.length; i++) {
          left[t.offset + i] += l[i] * a;
          right[t.offset + i] += r[i] * b;
        }
        postMessage({ progress: ++done / (tracks.length + 1) });
      }
      if (route !== -1) {
        const [l, r] = apply(left, right, buses[route].fx);
        for (let i = 0; i < n; i++) {
          L[i] += l[i];
          R[i] += r[i];
        }
      }
    }
    const [l, r] = apply(L, R, master);
    let peak = 0;
    for (let i = 0; i < n; i++)
      peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
    const out = wav(l, r, rate, bits);
    postMessage({ out, peak }, [out]);
  } catch (e) {
    postMessage({ error: e.message });
  }
};
