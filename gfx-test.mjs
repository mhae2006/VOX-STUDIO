import assert from 'node:assert/strict';
import { compile } from './engine.mjs';
const src = `slider1:0<0,100,1>Gain
@sample
level=abs(spl0); spl0*=slider1;
@gfx 320 100
(mouse_cap & 1) ? slider1=mouse_x;
sprintf(#label,"%.1f %%",slider1);
gfx_measurestr(#label,w,h);
gfx_drawstr(#label);
gfx_rect(0,0,w,h);
gfx_drawstr("Level");
gfx_drawstr(level);`;
const fx = compile(src, 48000, true);
fx.sample(0.125, 0);
const lines = [];
const ui = compile(src);
const paint = ui.graphics(() => ({
  sprintf: (fmt, x) => x.toFixed(1) + ' %',
  gfx_drawstr: (x) => lines.push(x),
  gfx_measurestr: (s) => [s.length * 6, 10],
  gfx_rect: (...args) => lines.push(args),
}));
assert.deepEqual(
  paint({ mouse_cap: 1, mouse_x: 38 }, { slider1: 0 }, fx.meters()),
  { slider1: 38 },
);
assert.deepEqual(lines, ['38.0 %', [0, 0, 36, 10], 'Level', 0.125]);
assert.deepEqual(fx.sample(1, 0), [0, 0]);
assert.throws(
  () =>
    compile('@sample\nspl0=0;\n@gfx\ngfx_unsupported(0);').graphics(() => ({})),
  /Unsupported/,
);
console.log(
  'PASS: UI input, labels, worker snapshot, audio isolation, unsupported graphics',
);
