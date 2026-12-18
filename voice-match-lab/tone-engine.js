/* Voice Match Lab 1.0 — acoustic tone comparison. No audio upload.
 * All features are acoustic proxies, not physiological or identity measurements.
 */
(function(root){
'use strict';
const SR=24000,HOP=600,N=1024,edges=[80,250,500,1000,2000,4000,8000,11000];
const clip=(x,a,b)=>Math.max(a,Math.min(b,x)),mean=x=>x.length?x.reduce((s,v)=>s+v,0)/x.length:0;
function med(x){const a=x.filter(Number.isFinite).sort((a,b)=>a-b);if(!a.length)return NaN;const i=a.length>>1;return a.length%2?a[i]:(a[i-1]+a[i])*.5}
const db=x=>10*Math.log10(Math.max(1e-18,x));
const ratio=(a,b)=>db(a)-db(b);
const similarity=(d,t)=>Number.isFinite(d)?100*Math.exp(-.5*(d/t)**2):NaN;
function fft(re,im){for(let i=1,j=0;i<re.length;i++){let bit=re.length>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}for(let l=2;l<=re.length;l*=2){let a=-2*Math.PI/l,cr=Math.cos(a),ci=Math.sin(a);for(let i=0;i<re.length;i+=l){let wr=1,wi=0;for(let j=0;j<l/2;j++){let k=i+j,h=k+l/2,tr=wr*re[h]-wi*im[h],ti=wr*im[h]+wi*re[h];re[h]=re[k]-tr;im[h]=im[k]-ti;re[k]+=tr;im[k]+=ti;let t=wr*cr-wi*ci;wi=wr*ci+wi*cr;wr=t}}}}
const centers=edges.slice(1).map((v,i)=>Math.sqrt(v*edges[i]));
// Downsample to 12 kHz, pre-emphasize, autocorrelation LPC; then undo pre-emphasis
// in the spectral envelope, which is used only to estimate resonance influence.
const LPCN=360,ORDER=14,lpcWin=Float64Array.from({length:LPCN},(_,i)=>.54-.46*Math.cos(2*Math.PI*i/(LPCN-1)));
function lpc(x,c){
 const y=new Float64Array(LPCN);let last=0,mu=0;
 for(let i=0;i<LPCN;i++){let t=c+(i-LPCN/2)*2,v=((x[t-2]||0)+4*(x[t-1]||0)+6*(x[t]||0)+4*(x[t+1]||0)+(x[t+2]||0))/16; y[i]=i?v-.96*last:0;last=v;mu+=y[i]}
 mu/=LPCN;for(let i=0;i<LPCN;i++)y[i]=(y[i]-mu)*lpcWin[i];
 const r=new Float64Array(ORDER+1);for(let k=0;k<=ORDER;k++)for(let i=k;i<LPCN;i++)r[k]+=y[i]*y[i-k];
 if(r[0]<1e-9)return null;r[0]*=1.001;
 let a=new Float64Array(ORDER+1);a[0]=1;let err=r[0];
 for(let k=1;k<=ORDER;k++){let s=r[k];for(let j=1;j<k;j++)s+=a[j]*r[k-j];let g=clip(-s/Math.max(err,1e-12),-.98,.98),b=a.slice();for(let j=1;j<k;j++)b[j]=a[j]+g*a[k-j];b[k]=g;a=b;err*=1-g*g}
 return a;
}
function envelope(a,hz,unemphasize=true){
 let w=2*Math.PI*hz/12000,cs=Math.cos(w),sn=Math.sin(w),r=1,i=0,wr=1,wi=0;
 for(let j=1;j<a.length;j++){let next=wr*cs-wi*sn;wi=wr*sn+wi*cs;wr=next;r+=a[j]*wr;i+=a[j]*wi}
 let e=-db(r*r+i*i);return unemphasize?e-db(1+.96*.96-1.92*cs):e;
}
function formants(a,f0){
 if(f0>390)return [];
 const step=30,vals=[];for(let hz=150;hz<=4500;hz+=step)vals.push(envelope(a,hz,false));
 const peaks=[];for(let i=3;i<vals.length-3;i++){if(vals[i]<=vals[i-1]||vals[i]<vals[i+1])continue;let prominence=vals[i]-Math.max(Math.min(...vals.slice(Math.max(0,i-6),i)),Math.min(...vals.slice(i+1,i+7)));let hz=150+i*step;if(prominence>=.65&&hz>=200)peaks.push({hz,p:prominence})}
 const picked=[];for(let p of peaks){if(picked.length&&p.hz-picked.at(-1).hz<220){if(p.p>picked.at(-1).p)picked[picked.length-1]=p;continue}picked.push(p)}
 return picked.slice(0,3).map(p=>p.hz);
}
function harmonic(re,im,f){const k=f*N/SR,lo=Math.max(1,Math.round(k)-1),hi=Math.min(N/2-1,Math.round(k)+1);let p=1e-18;for(let i=lo;i<=hi;i++)p=Math.max(p,re[i]*re[i]+im[i]*im[i]);return db(p)}
function cepstralProminence(re,im,f0){
 const a=new Float64Array(N),b=new Float64Array(N);for(let k=0;k<N;k++)a[k]=db(re[k]*re[k]+im[k]*im[k]);
 fft(a,b);const q0=SR/f0,l=Math.max(2,Math.floor(q0*.84)),h=Math.min(N/2-1,Math.ceil(q0*1.16));let peak=-Infinity,px=l;
 const cp=i=>db((a[i]*a[i]+b[i]*b[i])/(N*N));
 for(let j=l;j<=h;j++){let v=cp(j);if(v>peak){peak=v;px=j}}
 let sx=0,sy=0,sxx=0,sxy=0,n=0;
 for(let j=24;j<=Math.min(450,N/2-1);j++){if(Math.abs(j-px)<Math.max(5,q0*.12))continue;let v=cp(j);sx+=j;sy+=v;sxx+=j*j;sxy+=j*v;n++}
 const beta=(n*sxy-sx*sy)/Math.max(1,n*sxx-sx*sx),base=(sy-beta*sx)/Math.max(1,n)+beta*px;
 return clip(peak-base,0,45);
}
function extract(re,im,f0,harm,x,c){
 if(!(f0>=65&&f0<=540&&harm>=.67))return null;
 const a=lpc(x,c);if(!a)return null;
 const h=Array.from({length:8},(_,i)=>harmonic(re,im,(i+1)*f0));
 const residual=(i,j)=>(h[i]-h[j])-clip(envelope(a,(i+1)*f0)-envelope(a,(j+1)*f0),-16,16);
 const env=[300,450,650,900,1250,1750,2400,3300,4300].map(f=>envelope(a,f));const m=mean(env);return {
  harmonics:h,source:[residual(0,1),residual(1,3)],formants:formants(a,f0),env:env.map(v=>v-m),
  hnr:10*Math.log10(clip(harm,.01,.995)/(1-clip(harm,.01,.995))),cpp:cepstralProminence(re,im,f0)
 };
}
function channelAt(mic,f){if(f<=centers[0])return mic[0];for(let i=1;i<centers.length;i++)if(f<=centers[i]){let t=Math.log(f/centers[i-1])/Math.log(centers[i]/centers[i-1]);return mic[i-1]+t*(mic[i]-mic[i-1])}return mic.at(-1)}
function collect(a,b,al){
 let voiced=[],unvoiced=[],last=-1;
 for(let i=b.start;i<=b.end;i++){
  const j=clip(Math.round(al.b2a(i)),a.start,a.end),x=a.frames[j],y=b.frames[i];
  if(j===last||!x||!y||x.rms<=a.gate+2||y.rms<=b.gate+2||Math.abs(al.a2b(j)-i)>4)continue;
  last=j;
  if(x.tone&&y.tone)voiced.push({x,y});
  else if(!x.f0&&!y.f0&&x.rms>a.gate+5&&y.rms>b.gate+5)unvoiced.push({x,y});
 }
 return {voiced,unvoiced};
}
function channelEstimate(v,u){
 let mic=Array(7).fill(0);
 if(v.length<12||u.length<8)return mic;
 let diffs=p=>p.x.v.map((x,k)=>clip(x,-75,0)-clip(p.y.v[k],-75,0));
 const vv=v.map(diffs),uu=u.map(diffs);
 // A common bias present in BOTH voiced and unvoiced aligned speech is more
 // plausibly channel coloration than vowel resonance. Never match everything.
 for(let k=0;k<7;k++){
  const a=med(vv.map(z=>z[k])),b=med(uu.map(z=>z[k]));if(a*b<=0)continue;
  const dev=med(vv.map(z=>Math.abs(z[k]-a)))+med(uu.map(z=>Math.abs(z[k]-b)));
  const rel=clip(1-dev/20,.18,1);
  mic[k]=Math.sign(a)*Math.min(Math.abs(a),Math.abs(b),7)*.78*rel;
 }
 mic=mic.map((d,i)=>.65*d+.175*(mic[Math.max(0,i-1)]+mic[Math.min(6,i+1)]));
 let offset=mean(mic.slice(2,4));return mic.map(d=>clip(d-offset,-5,5));
}
const blend=(x,y,w=.5)=>x*w+y*(1-w);
function robustDelta(ds){const a=ds.filter(Number.isFinite);if(!a.length)return NaN;return .65*Math.abs(med(a))+.35*med(a.map(Math.abs))}
function acoustic(a,b,alignment){
 const {voiced:v,unvoiced:u}=collect(a,b,alignment);if(v.length<12)return {score:null,reason:'비교할 안정적인 유성음 부족',pairs:v.length};
 const mic=channelEstimate(v,u),micActive=mic.some(x=>Math.abs(x)>.35);
 const body=[],lowH=[],bright=[],res=[],fdelta=[[],[],[]],source1=[],source2=[],hnr=[],cpp=[];
 for(let {x,y} of v){
  const d=x.v.map((z,k)=>z-y.v[k]-mic[k]),mid=mean(d.slice(2,4));body.push(mean(d.slice(0,2))-mid);
  const h=x.tone.harmonics.map((z,k)=>z-y.tone.harmonics[k]-channelAt(mic,(k+1)*Math.sqrt(x.f0*y.f0)));
  lowH.push(mean(h.slice(0,3))-mean(h.slice(3,7)));
  // Compare presence only when BOTH captures have useful energy in that band.
  let bh=[4,5].filter(k=>Math.max(x.v[k],y.v[k])>-65&&Math.min(x.v[k],y.v[k])>-75);
  if(bh.length)bright.push(mean(bh.map(k=>d[k]))-mid);
  let es=x.tone.env.map((z,k)=>z-y.tone.env[k]-channelAt(mic,[300,450,650,900,1250,1750,2400,3300,4300][k]));
  const bias=mean(es);res.push(es.map(z=>z-bias));
  const xf=x.tone.formants,yf=y.tone.formants;
  if(xf.length===3&&yf.length===3)for(let k=0;k<3;k++){let s=12*Math.log2(xf[k]/yf[k]);if(Math.abs(s)<10)fdelta[k].push(s)}
  source1.push(x.tone.source[0]-y.tone.source[0]-channelAt(mic,Math.sqrt(x.f0*y.f0))+channelAt(mic,2*Math.sqrt(x.f0*y.f0)));
  source2.push(x.tone.source[1]-y.tone.source[1]-channelAt(mic,2*Math.sqrt(x.f0*y.f0))+channelAt(mic,4*Math.sqrt(x.f0*y.f0)));
  hnr.push(x.tone.hnr-y.tone.hnr);cpp.push(x.tone.cpp-y.tone.cpp);
 }
 let envDelta=mean(res[0].map((_,i)=>Math.abs(med(res.map(r=>r[i])))));
 let fs=fdelta.filter(xs=>xs.length>=8).map(xs=>Math.abs(med(xs)));
 let resonance=similarity(envDelta,7);if(fs.length>=2)resonance=blend(resonance,similarity(mean(fs),4.5),.65);
 const low=blend(similarity(robustDelta(body),8),similarity(robustDelta(lowH),10),.62);
 const brightScore=bright.length>=6?similarity(robustDelta(bright),10):similarity(robustDelta(v.map(({x,y})=>(x.v[4]-y.v[4]-mic[4])-mean([x.v[2]-y.v[2]-mic[2],x.v[3]-y.v[3]-mic[3]]))),13);
 const source=blend(similarity(robustDelta(source1),9),similarity(robustDelta(source2),11));
 const texture=blend(similarity(robustDelta(hnr),8),similarity(robustDelta(cpp),11));
 const parts=[low,resonance,brightScore,source,texture];
 if(!parts.every(Number.isFinite))return {score:null,reason:'음색 특징 계산 불가',pairs:v.length};
 return {score:clip(mean(parts),0,100),parts,pairs:v.length,unvoiced:u.length,mic,micActive,formants:fs.length>=2,bodyDelta:med(body),brightDelta:med(bright)};
}
const embeddings=new WeakMap();let worker=null,sequence=0,waiting=null;
function resetWorker(){if(worker)worker.terminate();worker=null}
function infer(segments,onProgress){
 return new Promise((resolve,reject)=>{
  const id=++sequence;let timer;
  const cleanup=()=>{clearTimeout(timer);if(waiting===id)waiting=null};
  const fail=e=>{cleanup();resetWorker();reject(e instanceof Error?e:new Error(String(e)))};
  if(waiting!==null){reject(new Error('AI worker busy'));return}
  try{
   if(!worker){worker=new Worker(new URL('tone-ai-worker.js?v=11',document.baseURI),{type:'module'})}
   waiting=id;
   worker.onmessage=e=>{let m=e.data;if(m.id!==id)return;if(m.type==='progress'){onProgress(m.message);return}if(m.type==='error'){fail(new Error(m.message));return}if(m.type==='embedding'){cleanup();resolve(m.embedding)}};
   worker.onerror=e=>fail(new Error(e.message||'AI worker load failed'));
   timer=setTimeout(()=>fail(new Error('AI 다운로드/추론 시간 초과')),150000);
   worker.postMessage({id,segments},segments.map(s=>s.buffer));
  }catch(e){fail(e)}
 });
}
function choose(f){
 const x=f.drySignal;if(!x)return [];
 const start=Math.max(0,f.start*HOP),end=Math.min(x.length,(f.end+1)*HOP);
 if(end-start<SR*.85||f.toneCount<12)return [];
 const duration=Math.min(SR*3.4,end-start),step=SR*.35,candidates=[];
 for(let t=start;t<=end-duration+step;t+=step){
  t=Math.min(t,end-duration);let lo=Math.round(t/HOP),hi=Math.min(f.frames.length,Math.floor((t+duration)/HOP)),good=0,active=0;
  for(let i=lo;i<hi;i++){const z=f.frames[i];if(z.rms>f.gate){active++;if(z.f0&&z.harm>.65)good++}}
  let n=Math.max(1,hi-lo);if(active/n<.48||good/n<.18)continue;
  candidates.push({t,score:good/n+.45*active/n});if(t===end-duration)break;
 }
 candidates.sort((a,b)=>b.score-a.score);
 let selected=[];for(let c of candidates){if(selected.every(o=>Math.abs(o.t-c.t)>=duration*.77)){selected.push(c);if(selected.length>=2)break}}
 return selected.map(({t})=>{const z=x.slice(Math.round(t),Math.round(t+duration));let sum=0,peak=0;for(let v of z){sum+=v*v;peak=Math.max(peak,Math.abs(v))}let gain=Math.min(8,.075/Math.sqrt(Math.max(1e-12,sum/z.length)),.96/Math.max(peak,1e-8));for(let i=0;i<z.length;i++)z[i]*=gain;return z});
}
function cosine(a,b){if(!a||!b||a.length!==b.length||!a.length)return null;let aa=0,bb=0,ab=0;for(let i=0;i<a.length;i++){aa+=a[i]*a[i];bb+=b[i]*b[i];ab+=a[i]*b[i]}let c=ab/Math.sqrt(aa*bb);return Number.isFinite(c)?clip(c,-1,1):null}
async function embedding(f,onProgress){if(embeddings.has(f))return embeddings.get(f);let seg=choose(f);if(!seg.length)throw new Error('AI에 필요한 유성 발화가 부족합니다.');const result=await infer(seg,onProgress);if(!result||result.length!==1024||!result.every(Number.isFinite))throw new Error('AI embedding invalid');embeddings.set(f,result);return result}
async function compare(a,b,alignment,onProgress=()=>{},useAI=true){
 const r=acoustic(a,b,alignment);
 if(r.score===null)return {...r,engine:'1.0-acoustic',ai:false};
 if(!useAI)return {...r,score:Math.round(r.score),engine:'1.0-acoustic',ai:false};
 try{onProgress('AI 음성 모델 준비 중 · 첫 실행 다운로드');const ea=await embedding(a,onProgress);onProgress('내 음성 AI 특징 추출 중');const eb=await embedding(b,onProgress);const cos=cosine(ea,eb);if(cos===null)throw Error('AI 유사도 계산 실패');
  return {...r,score:Math.round(clip(.70*r.score+.30*100*clip(cos,0,1),0,100)),engine:'1.0-hybrid',ai:true,cos};
 }catch(e){console.warn('VML AI unavailable:',e.message);return {...r,score:Math.round(r.score),engine:'1.0-acoustic',ai:false,reason:'AI 모델 사용 불가 · 정밀 음향 전용'}}
}
root.VMLTone={extract,acoustic,compare,cosine,choose,channelEstimate};
})(typeof window!=='undefined'?window:globalThis);
