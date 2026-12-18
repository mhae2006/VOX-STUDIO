/* On-device ECAPA-TDNN. Apache-2.0 model: Qwen3-TTS speaker encoder ONNX export by marksverdhei.
 * https://huggingface.co/marksverdhei/Qwen3-Voice-Embedding-12Hz-0.6B-onnx
 * Uses local PCM only; network requests download runtime/model resources, never voice data.
 */
import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort.wasm.bundle.min.mjs';
const CDN='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
const MODEL='https://huggingface.co/marksverdhei/Qwen3-Voice-Embedding-12Hz-0.6B-onnx/resolve/3650ebcd121733b39abeddc9b83615204117beaa/speaker_encoder_fp32.onnx';
ort.env.wasm.numThreads=1;ort.env.wasm.proxy=false;ort.env.wasm.wasmPaths=CDN;ort.env.wasm.initTimeout=60000;
let session=null;
const N=1024,SR=24000,H=256,M=128;
const windowFn=Float64Array.from({length:N},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/N));
function fft(re,im){for(let i=1,j=0;i<N;i++){let bit=N>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}for(let l=2;l<=N;l*=2){let a=-2*Math.PI/l,cr=Math.cos(a),ci=Math.sin(a);for(let i=0;i<N;i+=l){let wr=1,wi=0;for(let j=0;j<l/2;j++){let k=i+j,h=k+l/2,tr=wr*re[h]-wi*im[h],ti=wr*im[h]+wi*re[h];re[h]=re[k]-tr;im[h]=im[k]-ti;re[k]+=tr;im[k]+=ti;let t=wr*cr-wi*ci;wi=wr*ci+wi*cr;wr=t}}}}
// Slaney piecewise-linear/log mel scale and area normalization (librosa defaults).
const logstep=Math.log(6.4)/27,hzToMel=f=>f<1000?f/(200/3):15+Math.log(f/1000)/logstep,melToHz=m=>m<15?m*(200/3):1000*Math.exp(logstep*(m-15));
const melHz=Array.from({length:M+2},(_,i)=>melToHz(hzToMel(SR/2)*i/(M+1)));
const filters=Array.from({length:M},(_,i)=>{
 let [lo,m,hi]=melHz.slice(i,i+3),out=[];
 for(let k=Math.max(0,Math.ceil(lo*N/SR));k<=Math.min(N/2,Math.floor(hi*N/SR));k++){
  let f=k*SR/N,w=Math.max(0,Math.min((f-lo)/(m-lo),(hi-f)/(hi-m)))*2/(hi-lo);
  if(w>0)out.push([k,w]);
 }
 return out;
});
function reflect(x,i){if(i<0)i=-i;else if(i>=x.length)i=2*x.length-2-i;return x[i]||0}
function mel(x){const pad=(N-H)/2,frames=Math.floor((x.length+2*pad-N)/H)+1;if(frames<10)throw Error('Audio too short for embedding');const out=new Float32Array(frames*M),re=new Float64Array(N),im=new Float64Array(N),mag=new Float64Array(N/2+1);for(let t=0;t<frames;t++){
 for(let j=0;j<N;j++){re[j]=reflect(x,t*H+j-pad)*windowFn[j];im[j]=0}fft(re,im);
 for(let k=0;k<=N/2;k++)mag[k]=Math.hypot(re[k],im[k]);
 for(let i=0;i<M;i++){let v=0;for(let [k,w] of filters[i])v+=mag[k]*w;out[t*M+i]=Math.log(Math.max(1e-5,v))}
 }return {out,frames}}
function normalized(a){let n=0;for(let x of a)n+=x*x;if(!Number.isFinite(n)||n<1e-14)throw Error('Invalid AI vector');n=Math.sqrt(n);return Float32Array.from(a,x=>x/n)}
async function init(progress){
 if(session)return session;progress('AI 모델 다운로드 중 · 약 36MB (최초 실행)');
 session=await ort.InferenceSession.create(MODEL,{executionProviders:['wasm'],graphOptimizationLevel:'all'});
 if(!session.inputNames.includes('mel_spectrogram')||!session.outputNames.includes('speaker_embedding'))throw Error('AI model interface mismatch');
 return session;
}
self.onmessage=async e=>{
 const {id,segments}=e.data;
 const progress=message=>self.postMessage({id,type:'progress',message});
 try{
  if(!Array.isArray(segments)||!segments.length||segments.length>2)throw Error('Invalid segments');
  const s=await init(progress),sum=new Float32Array(1024);
  for(let i=0;i<segments.length;i++){
   const x=segments[i];if(!(x instanceof Float32Array)||x.length>SR*4||x.length<SR*.8)throw Error('Invalid PCM');
   progress('AI 음성 특징 추출 중 ('+(i+1)+'/'+segments.length+')');
   const {out,frames}=mel(x),input=new ort.Tensor('float32',out,[1,frames,M]);
   const result=await s.run({mel_spectrogram:input}),y=result.speaker_embedding;
   if(!y||y.data.length!==1024)throw Error('Invalid model output');
   const v=normalized(y.data);for(let j=0;j<sum.length;j++)sum[j]+=v[j];
   input.dispose?.();y.dispose?.();
  }
  const embedding=normalized(sum);self.postMessage({id,type:'embedding',embedding},[embedding.buffer]);
 }catch(err){self.postMessage({id,type:'error',message:err?.message||String(err)})}
};
