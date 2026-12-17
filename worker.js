import { chain, wav, begin } from './render.mjs?v=23';

// Keep one chain alive across packets, including delay lines and @block state.
let fx, rate, total, delay, position, bits;
const quantum = 128;
// Keep double precision between effects and allocate scratch space once.
const workL = new Float64Array(quantum),
  workR = new Float64Array(quantum);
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
      bits = init.bits === 32 ? 32 : 24;
      rate = init.rate;
      total = init.total;
      fx = chain(init.plugins ?? [], rate, true);
      delay = begin(fx, total, rate);
      position = 0;
      if (init.protocol === 2)
        self.postMessage({ protocol: 2, modes: fx.map((e) => e.execution) });
    }
    if (!fx || position >= total || position + left.length > total)
      throw Error('렌더링 요청 순서 오류 · 파일을 다시 선택하세요.');
    const frames = left.length;
    const last = position + frames === total;
    const count = frames + (last ? delay : 0);
    const size = Math.max(0, position + count - Math.max(delay, position));
    const l = new Float32Array(size),
      r = new Float32Array(size);
    for (let i = 0, j = 0; i < count;) {
      const phase = position % quantum;
      const n = Math.min(
        count - i,
        quantum - phase,
        total < quantum && position < total ? total - position : Infinity,
      );
      for (let k = 0; k < n; k++) {
        workL[k] = left[i + k] ?? 0;
        workR[k] = right[i + k] ?? 0;
      }
      for (const effect of fx) {
        if (position && (!phase || (total < quantum && position === total)))
          effect.block(Math.min(quantum - phase, total + delay - position));
        effect.processBlock(workL, workR, n);
      }
      for (let k = Math.max(0, delay - position); k < n; k++) {
        l[j] = workL[k];
        r[j++] = workR[k];
      }
      position += n;
      i += n;
    }
    const out = wav(l, r, rate, bits);
    let overflow = false;
    for (let i = 0; i < size; i++)
      if (l[i] > 1 || l[i] < -1 || r[i] > 1 || r[i] < -1) {
        overflow = true;
        break;
      }
    self.postMessage(
      { out, last, overflow, protocol: 2, meters: fx.map((e) => e.meters()) },
      [out],
    );
    if (last) fx = null;
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
