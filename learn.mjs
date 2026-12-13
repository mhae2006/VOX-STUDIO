import { compile } from './engine.mjs?v=16';
export function learn({ src, values, left, right, rate }, report = () => {}) {
  const fx = compile(src, rate, true, { ...values, slider4: 0 });
  if (!fx.supportsNoise || !left.length || left.length !== right.length)
    throw Error('학습 구간을 확인하세요.');

  if (
    !left.some((x) => x !== 0) &&
    (right === left || !right.some((x) => x !== 0))
  )
    throw Error('무음은 학습할 수 없습니다. 배경 소음을 선택하세요.');
  if (!fx.liveNoise) fx.set('slider3', 1);
  fx.set('slider4', 1);
  const l = new Float64Array(128),
    r = new Float64Array(128);
  // Repeat only the selected samples through FFT warmup and acquisition.
  // Always scan the full selection. Bound extra passes for rejected audio.
  const limit = fx.candidateNoise
    ? Math.max(left.length, rate * 2)
    : Math.max(left.length, Math.ceil(rate / 2));
  let pos = 0,
    nextReport = 0;
  for (let i = 0; i < limit;) {
    const n = Math.min(128, limit - i);
    for (let j = 0; j < n; j++) {
      l[j] = left[pos];
      r[j] = right[pos];
      if (++pos === left.length) pos = 0;
    }
    fx.block(n);
    fx.processBlock(l, r, n);
    i += n;
    if (!fx.candidateNoise) continue;
    const state = fx.noiseProgress();
    if (i >= nextReport) {
      report(state);
      nextReport = i + rate / 10;
    }
    if (i >= left.length && state.accepted >= state.required) break;
    if (i === limit)
      throw Error(
        '유효 소음 프레임 부족 (' +
          state.accepted +
          '/' +
          state.required +
          '). 말소리와 큰 소리가 없는 일정한 배경음을 선택하세요.',
      );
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
      self.postMessage({
        profile: learn(data, (progress) => self.postMessage({ progress })),
      });
    } catch (e) {
      self.postMessage({ error: e.message });
    }
  };
