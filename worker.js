import { chain, wav } from './render.mjs?v=10';

// Keep one chain alive across packets, including delay lines and @block state.
let fx, rate, total, delay, position;
self.onmessage = ({ data }) => {
  const { left, right } = data;
  // Clients predating streaming submit the complete file in one request.
  const init =
    data.init ??
    (Array.isArray(data.plugins)
      ? { rate: data.rate, total: left.length, plugins: data.plugins }
      : null);
  try {
    if (init) {
      if (init.protocol != null && init.protocol !== 2)
        throw Error('앱을 새로고침해 주세요.');
      if (init.plugins != null && !Array.isArray(init.plugins))
        throw Error('플러그인 목록 오류');
      rate = init.rate;
      total = init.total;
      fx = chain(init.plugins ?? [], rate, true);
      delay = fx.reduce((n, e) => n + e.latency, 0);
      position = 0;
    }
    if (!fx || position >= total || position + left.length > total)
      throw Error('렌더링 요청 순서 오류 · 파일을 다시 선택하세요.');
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
    self.postMessage(
      { out, last, protocol: 2, meters: fx.map((e) => e.meters()) },
      [out],
    );
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
