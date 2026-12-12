import { chain, wav } from './render.mjs';

// Keep one chain alive across packets, including delay lines and @block state.
let fx, rate, total, delay, position;
self.onmessage = ({ data: { left, right, init } }) => {
  try {
    if (init) {
      rate = init.rate;
      total = init.total;
      fx = chain(init.plugins, rate, true);
      delay = fx.reduce((n, e) => n + e.latency, 0);
      position = 0;
    }
    const frames = left.length;
    const last = position + frames === total;
    const count = frames + (last ? delay : 0);
    const size = Math.max(0, position + count - Math.max(delay, position));
    const l = new Float32Array(size),
      r = new Float32Array(size);
    let j = 0;
    for (let i = 0; i < count; i++, position++) {
      if (position % 128 === 0)
        for (const e of fx) e.block(Math.min(128, total + delay - position));
      let a = left[i] ?? 0,
        b = right[i] ?? 0;
      for (const e of fx) [a, b] = e.sample(a, b);
      if (position >= delay) {
        l[j] = a;
        r[j++] = b;
      }
    }
    const out = wav(l, r, rate, 24);
    self.postMessage({ out, last }, [out]);
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
