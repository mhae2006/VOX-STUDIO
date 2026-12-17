import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '../engine.mjs';
const src = readFileSync(
  new URL('../plugins/BABYRESTORE.jsfx', import.meta.url),
  'utf8',
);
for (const fast of [false, true]) {
  const loop = compile(
    '@sample\ni=0;while(i<3)(i+=1;);while(0)(i=7;);spl0=i;',
    48000,
    fast,
  );
  assert.equal(loop.accelerated, fast);
  assert.deepEqual(loop.sample(0, 0), [3, 0]);
}
for (const [rate, delay] of [
  [44100, 1677],
  [48000, 1712],
  [96000, 3424],
]) {
  for (const mode of [0, 1]) {
    const fx = compile(src, rate, true, { slider1: 0, slider2: mode });
    assert.equal(fx.execution, 'fast');
    assert.equal(fx.latency, delay);
    for (let i = 0; i < delay + 128; i++) {
      if (i % 128 === 0) fx.block(128);
      assert.deepEqual(fx.sample(i === 0 ? 0.2 : 0, i === 1 ? -0.3 : 0), [
        i === delay ? 0.2 : 0,
        i === delay + 1 ? -0.3 : 0,
      ]);
    }
  }
}
console.log('PASS pre-test while, BABYRESTORE latency and zero-amount stereo');
