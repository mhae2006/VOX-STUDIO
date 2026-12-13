import {compile} from './engine.mjs?v=18';
let fx, total=0, rate=0, lastReport=0;
const left=new Float64Array(128),right=new Float64Array(128);
self.onmessage=({data})=>{
 try{
  if(data.type==='start'){
   rate=data.rate; total=lastReport=0;
   fx=compile(data.src,rate,true,{...data.values,slider4:0});
   if(!fx.supportsNoise)throw Error('이 플러그인의 학습 형식은 지원하지 않습니다.');
   if(!fx.liveNoise)fx.set('slider3',1);
   fx.set('slider4',1);
   return;
  }
  if(!fx)throw Error('학습 세션이 시작되지 않았습니다.');
  if(data.type==='audio'){
   for(let i=0;i<data.left.length;i+=128){
    const n=Math.min(128,data.left.length-i);
    for(let j=0;j<n;j++){left[j]=data.left[i+j];right[j]=data.right[i+j];}
    fx.block(n);fx.processBlock(left,right,n);total+=n;
   }
   if(total-lastReport>=rate/10){lastReport=total;self.postMessage({progress:fx.noiseProgress()});}
   return;
  }
  if(data.type==='stop'){
   const state=fx.noiseProgress();
   if(state.accepted<state.required)throw Error('유효 잡음 부족 · 기존 프로파일 유지');
   fx.set('slider4',0);fx.block(1);fx.sample(0,0);
   const profile=fx.captureProfile();fx.restoreProfile(profile);
   self.postMessage({profile});fx=null;
  }
 }catch(e){fx=null;self.postMessage({error:e.message});}
};