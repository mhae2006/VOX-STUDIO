import { compile } from './engine.mjs?v=19';

// One VM per take. Only the caller's transport can supply input or commit.
// A fresh candidate cannot overwrite the host's last successful profile.
export function createLearner({ src, values, rate }) {
  const fx = compile(src, rate, true, { ...values, slider4: 0 });
  if (!fx.supportsNoise) throw Error('지원하지 않는 학습 형식입니다.');
  if (!fx.liveNoise) fx.set('slider3', 1);
  fx.set('slider4', 1);
  let frames = 0,
    finished = false;
  const l = new Float64Array(128),
    r = new Float64Array(128);
  return {
    feed(left, right = left) {
      if (finished || !left.length || left.length !== right.length)
        throw Error('잘못된 학습 데이터');
      for (let i = 0; i < left.length;) {
        const n = Math.min(128, left.length - i, 128 - (frames % 128));
        for (let j = 0; j < n; j++) {
          l[j] = left[i + j];
          r[j] = right[i + j];
        }
        if (frames % 128 === 0) fx.block(128);
        fx.processBlock(l, r, n);
        frames += n;
        i += n;
      }
      return { frames, ...fx.noiseProgress(), meters: fx.meters() };
    },
    stop() {
      if (finished || !frames) throw Error('재생된 원음이 없습니다.');
      finished = true;
      // The stop transition runs at @block or at the start of @sample.
      // It closes the candidate before reading the control tick's input.
      fx.set('slider4', 0);
      fx.block(1);
      fx.sample(0, 0);
      const profile = fx.captureProfile();
      fx.restoreProfile(profile);
      return profile;
    },
  };
}
if (
  typeof WorkerGlobalScope !== 'undefined' &&
  self instanceof WorkerGlobalScope
) {
  let learner;
  self.onmessage = ({ data }) => {
    try {
      if (data.type === 'start') {
        learner = createLearner(data);
        self.postMessage({ type: 'ready' });
      } else if (data.type === 'audio' && learner) {
        self.postMessage({
          type: 'progress',
          ...learner.feed(data.left, data.right),
        });
      } else if (data.type === 'stop' && learner) {
        const profile = learner.stop();
        learner = null;
        self.postMessage({ type: 'done', profile });
      } else throw Error('학습 엔진 버전이 맞지 않습니다. 새로고침해 주세요.');
    } catch (e) {
      learner = null;
      self.postMessage({ type: 'error', error: e.message });
    }
  };
}
