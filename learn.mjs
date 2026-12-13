import { compile } from './engine.mjs?v=14';
export function learn({ src, values, left, right, rate }) {
  const fx = compile(src, rate, true);
  if (!fx.supportsNoise || !left.length || left.length !== right.length)
    throw Error('학습 구간을 확인하세요.');
  for (const k in values) fx.set(k, values[k]);
  fx.set('slider3', 1);
  fx.set('slider4', 1);
  const l = new Float64Array(128),
    r = new Float64Array(128);
  // Repeat only the selected samples through FFT warmup and acquisition.
  const total = Math.max(left.length, Math.ceil(rate / 2));
  for (let i = 0; i < total; i += 128) {
    const n = Math.min(128, total - i);
    for (let j = 0; j < n; j++) {
      const pos = (i + j) % left.length;
      l[j] = left[pos];
      r[j] = right[pos];
    }
    fx.block(n);
    fx.processBlock(l, r, n);
  }
  fx.set('slider4', 0);
  fx.block(1);
  fx.sample(0, 0);
  const profile = fx.captureProfile();
  fx.restoreProfile(profile);
  return profile;
}
if (typeof self !== 'undefined')
  self.onmessage = ({ data }) => {
    try {
      self.postMessage({ profile: learn(data) });
    } catch (e) {
      self.postMessage({ error: e.message });
    }
  };
