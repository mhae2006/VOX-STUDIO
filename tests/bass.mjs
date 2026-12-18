import assert from 'node:assert/strict';
import { chain } from '../render.mjs';
const spec = {
  src: '@sample\nspl0=spl0; spl1=spl1;',
  values: {},
  builtin: 'baby',
  bassCut: 3,
};
for (const rate of [44100, 48000, 96000]) {
  const [fx] = chain([spec], rate, true);
  const [scalar] = chain([spec], rate, true);
  let a = 0,
    b = 0;
  for (let i = 0; i < rate / 2; i += 128) {
    const x = Float64Array.from({ length: 128 }, (_, j) =>
      Math.sin((2 * Math.PI * 135 * (i + j)) / rate),
    );
    const l = x.slice(),
      r = new Float64Array(128);
    fx.processBlock(l, r, 128);
    for (let j = 0; j < 128; j++) {
      assert.deepEqual(scalar.sample(x[j], 0), [l[j], r[j]]);
      assert.equal(r[j], 0);
      if (i > rate / 4) {
        a += l[j] ** 2;
        b += x[j] ** 2;
      }
    }
  }
  assert.ok(Math.abs(10 * Math.log10(a / b) + 3) < 0.01);
  for (const extra of [
    { bassCut: 0 },
    { builtin: 'restore' },
    { values: { slider6: 2 } },
    { values: { slider6: 1 } },
  ]) {
    assert.deepEqual(
      chain([{ ...spec, ...extra }], rate, true)[0].sample(0.2, -0.4),
      [0.2, -0.4],
    );
  }
}
console.log('PASS optional stereo bass EQ and monitor isolation');
