import assert from 'node:assert/strict';
import { compile } from '../engine.mjs';
import { wav, chain, process as bounce } from '../render.mjs';
import { wavRate, fill } from '../pcm.mjs';
const close = (x, y, t = 1e-10) => assert(Math.abs(x - y) < t, x + ' vs ' + y);
const rates = [44100, 48000, 96000];
const delay = {
  src: '@block\npdc_delay=3; blocks+=1;\n@sample\nspl0in=spl0;spl1in=spl1;spl0=b[i];spl1=b[i+3];b[i]=spl0in;b[i+3]=spl1in;i=(i+1)%3;',
};
const filter =
  '@init\nfunction pole(x) instance(z) (z+=a*(x-z);z;);function channel(x) instance(stage) (stage.pole(x););a=1-exp(-2*$pi*200/srate);\n@sample\nspl0=L.channel(spl0);spl1=R.channel(spl1);';
globalThis.self = globalThis;
let result;
globalThis.postMessage = (m) => (result = m);
await import('../worker.js');
for (const rate of rates) {
  const len = 4099,
    dt = (2 * Math.PI) / rate;
  const inputs = [
    new Float32Array(len),
    Float32Array.from({ length: len }, (_, i) => +(i === 0 || i === len - 1)),
    ...[40, 80, 200, 350, 1000, 8000].map((f) =>
      Float32Array.from({ length: len }, (_, i) => 0.2 * Math.sin(dt * i * f)),
    ),
    Float32Array.from(
      { length: len },
      (_, i) => 0.1 * Math.sin(dt * i * (20 + (9000 * i) / len)),
    ),
  ];
  for (const fast of [false, true]) {
    const make = (src) => {
      const e = compile(src, rate, fast);
      assert.equal(e.accelerated, fast);
      return e;
    };
    const local = make(
      '@init\nfunction count() local(v)(v+=1;);x=count();function f(x)(this.v+=x;);\n@sample\nspl0=count();spl1=A.f(spl1)+B.f(0);',
    );
    assert.deepEqual(local.sample(0, 3), [1, 3]);
    assert.deepEqual(local.sample(0, 2), [2, 5]);
    const mem = make(
      '@sample\n131072[(i+=1)]=123; spl0=i; spl1=131072[1]+(-5.9%3.1);',
    );
    assert.deepEqual(mem.sample(0, 0), [1, 125]);
    assert.deepEqual(
      make('@sample\nspl0=1||0&&0;spl1=2*5%3;').sample(0, 0),
      [0, 4],
    );
    const init = chain(
      [
        {
          src: 'slider1:0<0,1,0.01>gain\n@init\nx=slider1;\n@sample\nspl0=x;',
          values: { slider1: 0.4 },
        },
      ],
      rate,
      fast,
    )[0];
    close(init.sample(0, 0)[0], 0.4);
    // Complex impulse at time 1 has analytic phase in every bin.
    for (const n of [16, 32, 2048, 32768]) {
      const e = make(
        '@init\nb=131072;b[2]=1;fft(b,' +
          n +
          ');raw=b[2];fft_permute(b,' +
          n +
          ');\n@sample\nspl0=b[2*i];spl1=b[2*i+1];i+=1;i>' +
          n +
          '?(spl0=raw;fft_ipermute(b,' +
          n +
          ');ifft(b,' +
          n +
          ');spl1=b[2]/' +
          n +
          ';);',
      );
      for (let i = 0; i < n; i++) {
        const [x, y] = e.sample(0, 0);
        close(x, Math.cos((dt * rate * i) / n));
        close(y, -Math.sin((dt * rate * i) / n));
      }
      const [x, y] = e.sample(0, 0);
      close(x, -1);
      close(y, 1);
    }
    for (const input of inputs) {
      const e = make(filter),
        l = Float64Array.from(input),
        r = new Float64Array(len);
      e.block(len);
      e.processBlock(l, r, len);
      let y = 0;
      for (let i = 0; i < len; i++) {
        y += (1 - Math.exp(-dt * 200)) * (input[i] - y);
        close(l[i], y);
        close(r[i], 0);
      }
      const [a, b] = bounce(input, input, chain([delay], rate, fast), len);
      assert.deepEqual(a, input);
      assert.deepEqual(b, input);
    }
  }
  for (const l of inputs) {
    const r = l.slice().reverse(),
      packets = [],
      starts = [];
    let ready = 0;
    for (let i = 0; i < len; i += 137) {
      onmessage({
        data: {
          left: l.slice(i, i + 137),
          right: r.slice(i, i + 137),
          init: i ? null : { plugins: [delay], rate, total: len, protocol: 2 },
        },
      });
      assert(!result.error, result.error);
      assert.equal(wavRate(result.out), rate);
      const bytes = new Uint8Array(result.out, 44);
      starts.push(ready);
      packets.push(bytes);
      ready += bytes.length / 6;
    }
    assert.equal(ready, len);
    assert.deepEqual(
      Buffer.concat(packets),
      Buffer.from(wav(l, r, rate, 24), 44),
    );
    for (const loop of [false, true]) {
      const channels = [new Float32Array(len), new Float32Array(len)],
        first = 130,
        last = 165;
      fill(
        { length: len, getChannelData: (i) => channels[i] },
        loop ? 150 : 0,
        loop ? last : len,
        {
          loop,
          first,
          last,
          packetAt: (f) => starts.findLastIndex((v) => v <= f),
          packets,
          starts,
        },
      );
      for (let i = 0; i < len; i++) {
        const j = loop ? first + ((20 + i) % (last - first)) : i;
        const pcm = (x) => Math.min(8388607, Math.round(x * 8388608)) / 8388608;
        close(channels[0][i], pcm(l[j]));
        close(channels[1][i], pcm(r[j]));
      }
    }
  }
  console.log(
    rate,
    'PASS signals, filters, stereo, memory, FFT, PDC, worker, loop and PCM24',
  );
}
