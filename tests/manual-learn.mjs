import assert from 'node:assert/strict';
import { createLearner } from '../learn.mjs';
import { copyOriginal } from '../pcm.mjs';
import { compile } from '../engine.mjs';

// Small counter fixture. Rejected samples simulate the plug-in's own gate.
const fields = [
  'profilelocked',
  'leftnr.frames',
  'rightnr.frames',
  'leftnr.autoframes',
  'rightnr.autoframes',
  'profilesrate',
];
const src = `slider3:1<0,1,1>Mode
slider4:0<0,1,1>Learn noise
@init
n=2048;nl=4096;nnr=8192;profilesrate=srate;learnmin=10;
function live_profile_map()(0;);
@serialize
${fields.map((x) => 'file_var(0,' + x + ');').join('')}
file_mem(0,nl,n);file_mem(0,nnr,n);
@block
!slider3?live_profile_map();
@sample
slider4?(learning=1;spl0>0?leftnr.candidateframes+=1;nl[0]+=spl0;nnr[0]+=spl1;):
(learning=0;leftnr.frames=leftnr.candidateframes;profilelocked=leftnr.frames>=learnmin;);
@gfx
learning;profilelocked;leftnr.candidateframes;
`;
for (const slider3 of [0, 1]) {
  const options = { src, rate: 48000, values: { slider3 } };
  const a = createLearner(options);
  const accepted = Float32Array.from({ length: 11 }, () => 1);
  const first = a.feed(accepted);
  assert.equal(first.accepted, 11);
  assert.equal(first.meters.learning, 1);
  assert.equal(first.meters.profilelocked ?? 0, 0);
  const more = a.feed(Float32Array.of(-1, 1, 1), Float32Array.of(2, 3, 4));
  assert.equal(more.frames, 14);
  assert.equal(more.accepted, 13);
  const profile = a.stop();
  assert.equal(profile.nl[0], 12);
  assert.equal(profile.nnr[0], 20);
  assert.throws(() => a.stop());
  assert.throws(() => a.feed(accepted));
  const b = createLearner(options);
  b.feed(accepted.slice(0, 9));
  assert.throws(() => b.stop());
  const c = createLearner(options);
  assert.throws(() => c.stop());
}
const samples = Float32Array.from({ length: 20 }, (_, i) => i);
const source = { numberOfChannels: 1, getChannelData: () => samples };
for (const size of [1, 2, 3, 7, 512, 8192]) {
  const l = new Float32Array(size),
    r = l.slice();
  copyOriginal([l, r], source, 8, 5, 10);
  assert.deepEqual(
    l,
    Float32Array.from(l, (_, i) => 5 + ((3 + i) % 5)),
  );
  assert.deepEqual(l, r);
}
for (const fast of [true, false]) {
  const e = compile('@sample\nspl0=2^3^2;spl1=1==2<3;', 48000, fast);
  assert.deepEqual(e.sample(0, 0), [64, 1]);
  const m = compile(
    '@init\nb=8;b[0]=.1;b[1]=.2;memcpy(9,8,2);\n@sample\nspl0=b[1];spl1=b[2];',
    48000,
    fast,
  );
  assert.deepEqual(m.sample(0, 0), [0.1, 0.2]);
}
console.log(
  'PASS manual stop only, plug-in gate, chunk continuity, loop, precedence and memory',
);
