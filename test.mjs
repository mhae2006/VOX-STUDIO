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
      init: {
        total: x.length,
        rate: 48000,
        plugins: [{ src, values: { slider1: 3 }, off }],
      },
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
const delayFx = {
  src: '@init\npdc_delay=2;\n@block\ng+=0.1;\n@sample\nspl0=z;z=y;y=spl1*g;spl1=spl0;',
  values: {},
};
const input = Float32Array.from(
  { length: 55001 },
  (_, i) => Math.sin(i / 50) * 0.01,
);
const init = { plugins: [delayFx], rate: 48000, total: input.length };
const reference = process(
  input,
  input,
  chain(init.plugins, 48000),
  input.length,
);
const parts = [];
for (let i = 0; i < input.length; i += 24576) {
  const left = input.slice(i, i + 24576);
  onmessage({ data: { left, right: left, init: i === 0 ? init : null } });
  parts.push(Buffer.from(result.out, 44));
}
assert.deepEqual(
  Buffer.concat(parts),
  Buffer.from(wav(...reference, 48000, 24), 44),
);
console.log(
  'PASS: streaming matches full render including latency and final block',
);

// A cached single-file client may still post its original top-level fields.
onmessage({ data: { left: x, right: x, rate: 48000, plugins: [] } });
assert.equal(result.last, true);
assert.deepEqual(Buffer.from(result.out), Buffer.from(wav(x, x, 48000, 24)));
onmessage({
  data: {
    left: x,
    right: x,
    init: { protocol: 2, total: x.length, rate: 48000 },
  },
});
assert.equal(result.protocol, 2);
assert.deepEqual(Buffer.from(result.out), Buffer.from(wav(x, x, 48000, 24)));
onmessage({
  data: {
    left: x,
    right: x,
    init: { protocol: 2, total: x.length, rate: 48000, plugins: {} },
  },
});
assert.match(result.error, /플러그인/);
console.log('PASS: old client, empty plugin list and invalid packet handling');

// Compare a multi-plugin chain to the reference across unaligned packets.
const effects = [
  { src: '@block\ng=1/samplesblock;\n@sample\nspl0+=g;spl1-=g;', values: {} },
  {
    src: '@init\nfunction f(x)(x>0?f(x-1):0.75;);\n@sample\nspl0*=f(1);spl1*=.25;',
    values: {},
  },
  { ...delayFx, off: true },
  delayFx,
];
const testSignal = input.slice(0, 635);
const expected = process(
  testSignal,
  testSignal,
  chain(effects, 48000),
  testSignal.length,
);
const output = [];
const modes = [];
globalThis.postMessage = (d) => {
  if (d.error) throw Error(d.error);
  if (d.modes) modes.push(...d.modes);
  if (d.out) output.push(Buffer.from(d.out, 44));
};
for (let i = 0; i < testSignal.length; i += 73) {
  const left = testSignal.slice(i, i + 73);
  onmessage({
    data: {
      left,
      right: left,
      init:
        i === 0
          ? {
              protocol: 2,
              total: testSignal.length,
              rate: 48000,
              plugins: effects,
            }
          : null,
    },
  });
}
assert.deepEqual(modes, ['fast', 'mixed', 'fast']);
assert.deepEqual(
  Buffer.concat(output),
  Buffer.from(wav(...expected, 48000, 24), 44),
);
console.log('PASS: mode reporting and mixed chains across partial blocks');
