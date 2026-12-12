class Capture extends AudioWorkletProcessor {
 constructor(){super();this.active=true;this.n=0;this.buf=new Float32Array(4096);this.port.onmessage=e=>{if(e.data==='stop'){this.active=false;this.flush();this.port.postMessage({done:true})}}}
 flush(){if(this.n){const a=this.buf.slice(0,this.n);this.port.postMessage({pcm:a},[a.buffer]);this.n=0}}
 process(inputs,outputs){if(!this.active)return false;const a=inputs[0]?.[0];if(a)for(const v of a){this.buf[this.n++]=v;if(this.n===4096)this.flush()}return true}
}
registerProcessor('vox-capture',Capture);
