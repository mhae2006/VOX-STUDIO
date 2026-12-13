import { learn } from './learn.mjs';
import { chain } from './render.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
// Supply a compatible local JSFX. No private plug-in is bundled.
if (!process.argv[2]) {
  console.log('Usage: node noise-test.mjs path/to/plugin.jsfx');
  process.exit(0);
}
const src = readFileSync(process.argv[2], 'utf8'),
  rate = 48000;
const left = Float32Array.from(
  { length: 4800 },
  (_, i) => 0.002 * Math.sin((i * Math.PI) / 24),
);
const values = { slider1: 90, slider3: 1, slider4: 0 };
const profile = learn({ src, left, right: left, rate, values });
const silent = new Float32Array(4800);
assert.throws(
  () => learn({ src, left: silent, right: silent, rate, values }),
  /무음/,
);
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
    fx.processBlock(l, l.slice(), 128);
    if (i >= 8192) for (const x of l) power += x * x;
  }
  if (saved) assert.deepEqual(fx.captureProfile(), saved);
  return power;
}
const wet = output(structuredClone(profile)),
  auto = output();
console.log({ wet, auto });
assert(wet < auto && wet > 0);
