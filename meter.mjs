// Streaming spectrum and sample peak; no claim of true peak or BS.1770 compliance.
export class Spectrum {
 constructor(rate,n=1024){this.rate=rate;this.n=n;this.buf=new Float64Array(n);this.re=new Float64Array(n);this.im=new Float64Array(n);this.pos=0;this.window=Float64Array.from({length:n},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/n));}
 push(l,r){for(let i=0;i<l.length;i++){this.buf[this.pos]=(l[i]+r[i])*.5;this.pos=(this.pos+1)%this.n;}}
 read(){let n=this.n,a=this.re,b=this.im;for(let i=0,j=0;i<n;i++){a[j]=this.buf[(this.pos+i)%n]*this.window[i];b[j]=0;let k=n>>1;while(k&&(j&k)){j^=k;k>>=1}j^=k;}for(let len=2;len<=n;len*=2)for(let j=0;j<len/2;j++){let c=Math.cos(-2*Math.PI*j/len),s=Math.sin(-2*Math.PI*j/len);for(let i=j;i<n;i+=len){let k=i+len/2,x=a[k]*c-b[k]*s,y=a[k]*s+b[k]*c;a[k]=a[i]-x;b[k]=b[i]-y;a[i]+=x;b[i]+=y;}}return Array.from({length:n/2},(_,i)=>20*Math.log10(Math.max(1e-8,Math.hypot(a[i],b[i])*(i?4:2)/n)));}
}
