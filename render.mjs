import { compile } from './engine.mjs?v=23';
export function chain(spec, rate, fast = false) {
  return spec
    .filter((f) => !f.off)
    .map((f) => {
      const e = compile(f.src, rate, fast, f.values);
      if (e.supportsNoise) {
        if (f.values?.slider4) e.set('slider4', 0);
        if (f.profile) e.restoreProfile(f.profile);
      }
      if (
        !Number.isInteger(e.latency) ||
        e.latency < 0 ||
        e.latency > rate * 10
      )
        throw Error('Invalid latency');
      // The optional host EQ follows this effect only in processed monitoring.
      if (f.builtin === 'baby' && !f.values?.slider6 && f.bassCut > 0)
        applyBassCut(e, rate, f.bassCut);
      return e;
    });
}
// @block can establish PDC. Execute it exactly once before sizing the tail.
export function begin(fx, total, rate = 96000) {
  let delay = 0;
  for (const e of fx) {
    e.block(Math.min(128, total));
    if (!Number.isInteger(e.latency) || e.latency < 0 || e.latency > rate * 10)
      throw Error('Invalid latency');
    delay += e.latency;
  }
  return delay;
}
export function process(l, r, fx, n) {
  let delay = begin(fx, n),
    L = new Float32Array(n),
    R = new Float32Array(n);
  for (let i = 0; i < n + delay; i++) {
    if ((i > 0 && i % 128 === 0) || (i === n && n < 128))
      fx.forEach((e) => e.block(Math.min(128 - (i % 128), n + delay - i)));
    let a = l[i] || 0,
      b = r[i] || 0;
    for (let e of fx) [a, b] = e.sample(a, b);
    if (i >= delay) {
      L[i - delay] = a;
      R[i - delay] = b;
    }
  }
  return [L, R];
}
export function wav(l, r, rate, bits) {
  let bytes = bits / 8,
    n = l.length,
    a = new ArrayBuffer(44 + n * 2 * bytes),
    v = new DataView(a);
  let str = (p, s) => {
    for (let i = 0; i < s.length; i++) v.setUint8(p + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, a.byteLength - 8, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, bits === 32 ? 3 : 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2 * bytes, true);
  v.setUint16(32, 2 * bytes, true);
  v.setUint16(34, bits, true);
  str(36, 'data');
  v.setUint32(40, n * 2 * bytes, true);
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 2; c++) {
      let x = c ? r[i] : l[i],
        p = 44 + (i * 2 + c) * bytes;
      if (!Number.isFinite(x)) throw Error('Non-finite output');
      if (bits === 32) v.setFloat32(p, x, true);
      else {
        let m = 2 ** (bits - 1),
          q = Math.max(-m, Math.min(m - 1, Math.round(x * m)));
        if (bits === 16) v.setInt16(p, q, true);
        else
          for (let j = 0; j < 3; j++) v.setUint8(p + j, (q >> (8 * j)) & 255);
      }
    }
  return a;
}

// Stereo peaking EQ, shared by the preview and WAV rendering paths.
function applyBassCut(effect, rate, cut) {
  if (!Number.isFinite(cut) || cut > 6) throw Error('Invalid bass cut');
  const w = (2 * Math.PI * 135) / rate,
    a = 10 ** (-cut / 40),
    alpha = Math.sin(w) / (2 * 0.9);
  const norm = 1 / (1 + alpha / a),
    b0 = (1 + alpha * a) * norm,
    b1 = -2 * Math.cos(w) * norm,
    b2 = (1 - alpha * a) * norm,
    a2 = (1 - alpha / a) * norm;
  function channel() {
    let z1 = 0,
      z2 = 0;
    return (x) => {
      const y = b0 * x + z1;
      z1 = b1 * (x - y) + z2;
      z2 = b2 * x - a2 * y;
      return y;
    };
  }
  const left = channel(),
    right = channel();
  const sample = effect.sample.bind(effect),
    block = effect.processBlock.bind(effect);
  effect.sample = (l, r) => {
    const [x, y] = sample(l, r);
    return [left(x), right(y)];
  };
  effect.processBlock = (l, r, n) => {
    block(l, r, n);
    for (let i = 0; i < n; i++) {
      l[i] = left(l[i]);
      r[i] = right(r[i]);
    }
  };
}
