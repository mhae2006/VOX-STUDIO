import assert from 'node:assert/strict';
import { LiveMixer } from './live.mjs';
import { snapshot, pack, unpack } from './history.mjs';
const square = { src: '@sample\nspl0*=spl0;spl1*=spl1;', values: {} };
const gain = {
  src: 'slider1:1<0,2,0.1>Gain\n@sample\nspl0*=slider1;spl1*=slider1;',
  values: { slider1: 2 },
};
const buses = [{ fx: [square] }, { fx: [gain] }];
const a = Float32Array.of(0.25, 0.25);
const t = { l: a, r: a, offset: 0, db: 0, pan: 0, fx: [], bus: 0 };
const tracks = [
  t,
  t,
  { ...t, bus: 1 },
  { ...t, bus: -1 },
  { ...t, mute: true },
];
const m = new LiveMixer(tracks, [], 48000, buses);
const l = new Float32Array(1),
  r = new Float32Array(1);
m.block(l, r);
assert.equal(l[0], 1);
m.update(-3, 0, 'slider1', 1);
m.block(l, r);
assert.equal(l[0], 0.75);
assert.deepEqual(unpack(pack(snapshot([], [], buses)), {}).buses, buses);
globalThis.self = globalThis;
let out;
globalThis.postMessage = (d) => {
  if (d.error) throw Error(d.error);
  if (d.out) out = new DataView(d.out);
};
await import('./worker.js');
for (const dry of [false, true]) {
  onmessage({
    data: {
      tracks: tracks.slice(0, 3),
      master: [gain],
      buses,
      rate: 48000,
      bits: 32,
      dry,
    },
  });
  assert.equal(out.getFloat32(44, true), dry ? 0.75 : 1.5);
}
console.log(
  'Bus routing, shared FX, live parameters, recovery, wet and dry render PASS',
);
const delayed = {
  src: '@init\npdc_delay=2;\n@sample\na=spl0;b=spl1;spl0=x;spl1=y;x=z;y=w;z=a;w=b;',
  values: {},
};
const aligned = new LiveMixer(
  [t, { ...t, bus: -1 }, { ...t, bus: 1 }],
  [],
  48000,
  [{ fx: [delayed] }, { fx: [] }],
);
const audio = new Float32Array(5);
aligned.block(audio, new Float32Array(5));
assert.deepEqual([...audio], [0, 0, 0.75, 0.75, 0]);
