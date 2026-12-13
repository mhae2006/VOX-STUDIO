import assert from 'node:assert/strict';
import { compile } from '../engine.mjs';
const header='desc:Recovery test\n';
for (const rate of [44100,48000,96000]) {
 for (const fast of [false,true]) {
  const cases=[
   ['identity','@sample\nspl0=spl0; spl1=spl1;', x=>x],
   ['gain','@sample\nspl0*=0.5; spl1*=0.5;', x=>x*0.5],
   ['case folding','@init\nA=0.5;\n@sample\nspl0*=a; spl1*=A;',x=>x*0.5],
   ['FFT roundtrip','@init\nb=0;\n@sample\nb[0]=spl0;b[1]=0;b[2]=0;b[3]=0;b[4]=0;b[5]=0;b[6]=0;b[7]=0;fft(b,4);fft_permute(b,4);fft_ipermute(b,4);ifft(b,4);spl0=b[0]/4;spl1=spl0;',x=>x]
  ];
  for(const [name,src,expected] of cases){
   const e=compile(header+src,rate,fast);
   for(const freq of [80,200,1000,8000]){
    const l=Float64Array.from({length:256},(_,i)=>0.1*Math.sin(2*Math.PI*freq*i/rate)),r=l.slice(),orig=l.slice();
    e.block(l.length);e.processBlock(l,r,l.length);
    for(let i=0;i<l.length;i++){assert.ok(Math.abs(l[i]-expected(orig[i]))<1e-7,name+' left');assert.ok(Math.abs(r[i]-l[i])<1e-7,name+' stereo');}
   }
   console.log(rate,fast,name,'PASS');
  }
 }
}
