import assert from 'node:assert/strict';
import { compile } from './engine.mjs';

const state = '@serialize\nfile_var(0, gain); file_mem(0, 0, 1024); gain=0;\n';
const header = 'slider1:0.5<0,1,0.1>Gain\n@init\ngain=1;\n';
const audio = '@slider\ngain=slider1;\n@sample\nspl0*=gain;spl1*=gain;\n';
for (const src of [
  header + state + audio,
  header + audio + state,
  (header + audio + state + '@gfx 120 40\ngfx_rect(0,0,10,10);').replaceAll(
    '\n',
    '\r\n',
  ),
]) {
  for (const fast of [false, true]) {
    const fx = compile(src, 48000, fast);
    assert.equal(fx.hasSerialize, true);
    assert.deepEqual(fx.sample(1, -1), [0.5, -0.5]);
    fx.set('slider1', 0.25);
    assert.deepEqual(fx.sample(1, -1), [0.25, -0.25]);
  }
}
assert.equal(compile(header + audio).hasSerialize, false);
assert.throws(() => compile(header + state), /@sample required/);
assert.throws(
  () => compile(header + audio + state + '@unknown\nx=1;'),
  /Unsupported section unknown/,
);
assert.throws(
  () => compile(header + state + audio + 'file_var(0, gain);'),
  /Unsupported function/,
);
console.log('PASS: serialize sections, sliders, audio, unsupported DSP calls');
for (const fast of [false, true]) {
  const fx = compile(
    'slider1:1<0,1,1>Enable\n' +
      state +
      '@block\nslider1 ? (slider1=0;sliderchange(1);slider_automate(1););\n@sample\nspl0*=slider1;',
    48000,
    fast,
  );
  fx.block(128);
  assert.deepEqual(fx.sample(1, 1), [0, 1]);
}
console.log('PASS: host notifications in audio sections');
