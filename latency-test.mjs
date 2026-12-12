import assert from 'node:assert/strict';import {LiveMixer} from './live.mjs';
const src='@init\npdc_delay=2;\n@sample\na=spl0;b=spl1;spl0=x;spl1=y;x=z;y=w;z=a;w=b;';
const t={l:Float32Array.of(1,0,0),r:Float32Array.of(1,0,0),offset:0,db:0,pan:0,fx:[]};
let m=new LiveMixer([t,{...t,fx:[{src,values:{}}]}],[],48000),l=new Float32Array(8),r=new Float32Array(8);assert.equal(m.delay,2);assert.equal(m.block(l,r),false);assert.deepEqual([...l],[0,0,2,0,0,0,0,0]);assert.deepEqual(l,r);assert.equal(m.peak,2);assert.equal(m.rms,Math.sqrt(.5));console.log('PASS: track latency alignment, end padding, peak and RMS');
