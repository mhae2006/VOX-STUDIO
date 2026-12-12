import { chain, process, wav } from './render.mjs';
self.onmessage = ({ data: { left, right, rate, plugins } }) => {
  try {
    const fx = chain(plugins, rate);
    const [l, r] = fx.length
      ? process(left, right, fx, left.length)
      : [left, right];
    const out = wav(l, r, rate, 24);
    self.postMessage({ out }, [out]);
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
