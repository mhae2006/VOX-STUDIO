import assert from 'node:assert/strict';
import { compile } from './engine.mjs';

const fixtures = [
  `@init
b=32;i=0;
@sample
b[i]=spl0;spl1=b[(i+7)%8];i=(i+1)%8;`,
  `slider1:0.5<0,1,0.1>Gain
@init
function filter(x) instance(z) local(y) (y=(z+x)*slider1;z=x;y;);
@block
blocks+=1;
@sample
spl0=left.filter(spl0)+blocks*.001;
spl1=right.filter(spl1);`,
  `@init
base=131060;
@sample
i=0;loop(32,base[i]+=(spl0-base[i])*.01;i+=1;);
spl1=base[24];spl0=base[4];`,
  `@sample
b=0;b[0]=spl0;b[1]=spl1;fft(b,8);ifft(b,8);spl0=b[0]/8;spl1=b[1]/8;`,
  `@sample
i=0;while(i<4?(i+=1;1):0);x=1;x+=(x=2);spl0=(spl0>0 && spl1<=0)?x^2:i; spl1=abs(spl1)<.2?0:sin(spl1);`,
  `@sample
constructor=1;window.alert=constructor;globalThis.test=window.alert;spl0+=globalThis.test;`,
];
for (const src of fixtures) {
  const original = compile(src),
    fast = compile(src, 48000, true);
  assert.ok(fast.accelerated);
  for (let i = 0; i < 512; i++) {
    if (i % 128 === 0) {
      original.block(128);
      fast.block(128);
    }
    if (i === 180 && fast.sliders.length) {
      original.set('slider1', 0.8);
      fast.set('slider1', 0.8);
    }
    const a = Math.sin(i * 0.4),
      b = Math.cos(i * 0.05);
    assert.deepEqual(fast.sample(a, b), original.sample(a, b));
  }
}
assert.equal(globalThis.test, undefined);
for (const [src, error] of [
  ['b=8388608;b[0]=1;', /bounds/],
  ['loop(2000001,x+=1;);', /limit/],
  ['spl0=1/0;', /Non-finite/],
]) {
  const fx = compile('@sample\n' + src, 48000, true);
  assert.ok(fx.accelerated);
  assert.throws(() => fx.sample(0, 0), error);
}
const recursive = compile(
  '@init\nfunction f(x)(x>0?f(x-1):1;);\n@sample\nspl0=f(3);',
  48000,
  true,
);
assert.equal(recursive.accelerated, false);
assert.equal(recursive.sample(0, 0)[0], 1);
console.log(
  'PASS: equivalent samples, memory, FFT, budgets, recursion fallback',
);
const statefulWrite = compile('@sample\nb[(i+=1)]=spl0;', 48000, true);
assert.equal(statefulWrite.accelerated, false);
