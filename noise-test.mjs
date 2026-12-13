import { createLearner } from './learn.mjs';
import { chain } from './render.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
// Supply a compatible local JSFX. No private plug-in is bundled.
if (!process.argv[2]) {
  console.log('Usage: node noise-test.mjs path/to/plugin.jsfx');
  process.exit(0);
}
const src = readFileSync(process.argv[2], 'utf8');
for (const rate of [44100, 48000, 96000]) {
  const left = Float32Array.from(
    { length: rate * 0.6 },
    (_, i) => 0.002 * Math.sin((i * Math.PI * 2000) / rate),
  );
  const [probe] = chain([{ src, values: {} }], rate, true);
  for (const mode of probe.liveNoise ? [1, 0] : [1]) {
    const values = { slider1: 90, slider3: mode, slider4: 0 };
    const session = createLearner({ src, rate, values });
    const part = session.feed(left.subarray(0, 735));
    assert.equal(part.frames, 735);
    const progress = session.feed(left.subarray(735));
    assert.equal(progress.frames, left.length);
    assert(!progress.meters.profilelocked);
    const profile = session.stop();
    assert.throws(() => session.feed(left));
    if (probe.candidateNoise) {
      assert(progress && profile['leftnr.frames'] >= progress.required);
      const [other] = chain(
        [{ src, values: { ...values, slider3: 1 - mode }, profile }],
        rate,
        true,
      );
      other.block(128);
      other.sample(0, 0);
      assert.deepEqual(other.captureProfile(), profile);
    }
    const silent = new Float32Array(4800);
    assert.throws(() => {
      const failed = createLearner({ src, rate, values });
      failed.feed(silent);
      failed.stop();
    }, /무음/);
    function output(saved) {
      const [fx] = chain(
        [{ src, values: { ...values, slider2: 5 }, profile: saved }],
        rate,
        true,
      );
      let power = 0;
      for (let i = 0; i < 24064; i += 128) {
        const l = Float64Array.from(
          { length: 128 },
          (_, j) => left[(i + j) % left.length],
        );
        fx.block(128);
        const r = l.slice();
        fx.processBlock(l, r, 128);
        assert.deepEqual(l, r);
        if (i >= 8192) for (const x of l) power += x * x;
      }
      if (saved) assert.deepEqual(fx.captureProfile(), saved);
      return power;
    }
    const wet = output(structuredClone(profile)),
      auto = output();
    console.log({
      mode,
      rate,
      wet,
      auto,
      attenuationDB: 10 * Math.log10(wet / auto),
    });
    assert(wet < auto && wet > 0);

    assert.throws(
      () =>
        chain([{ src, values, profile }], rate === 48000 ? 44100 : 48000, true),
      /프로필/,
    );
    const [dry] = chain(
      [{ src, values: { ...values, slider6: 2 }, profile }],
      rate,
      true,
    );
    dry.block(128);
    const delay = dry.latency;
    assert(mode ? delay > 0 : delay === 0);
    for (let i = 0; i < delay + 128; i++) {
      if (i && i % 128 === 0) dry.block(128);
      const [a, b] = dry.sample(i === 0 ? 0.5 : 0, i === 1 ? -0.25 : 0);
      assert.equal(a, i === delay ? 0.5 : 0);
      assert.equal(b, i === delay + 1 ? -0.25 : 0);
    }
  }
}
