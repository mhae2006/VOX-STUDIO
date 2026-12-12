import assert from 'node:assert/strict';
import { chain, process, wav } from './render.mjs';
let src = 'slider1:2<0,4,1>Gain\n@sample\nspl0*=slider1; spl1*=slider1;';
let x = Float32Array.of(0.1, 0.2);
let [l, r] = process(x, x, chain([{ src, values: { slider1: 3 } }], 48000), 2);
assert.ok(Math.abs(l[1] - 0.6) < 1e-6);
assert.deepEqual(l, r);
assert.deepEqual(process(x, x, [], 2)[0], x);
for (let bits of [16, 24, 32]) {
  let a = wav(l, r, 48000, bits);
  assert.equal(a.byteLength, 44 + (4 * bits) / 8);
  assert.equal(new DataView(a).getUint16(34, true), bits);
}
console.log('PASS: gain, stereo, empty chain, WAV 16/24/32 headers');
globalThis.self = globalThis;
let result;
globalThis.postMessage = (data) => {
  result = data;
};
await import('./worker.js');
for (const off of [true, false]) {
  onmessage({
    data: {
      left: x,
      right: x,
      rate: 48000,
      plugins: [{ src, values: { slider1: 3 }, off }],
    },
  });
  assert.equal(result.error, undefined);
  const bytes = Buffer.from(result.out);
  assert.equal(bytes.readUInt16LE(34), 24);
  assert.ok(
    Math.abs(bytes.readIntLE(44, 3) / 8388608 - (off ? 0.1 : 0.3)) < 0.00001,
  );
}
console.log('PASS: bypass and processed WAV');
