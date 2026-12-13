import assert from 'node:assert/strict';
import { wav } from '../render.mjs';
import { readWav, fill } from '../pcm.mjs';
globalThis.self = globalThis;
let packet;
globalThis.postMessage = (value) => (packet = value);
await import('../worker.js');
for (const rate of [16000, 32000, 44100, 48000, 88200, 96000]) {
  const l = Float32Array.from(
      { length: 25001 },
      (_, i) => [0, 1.25, -1.7, 1e-10, -1e-11, Math.sin(i * 0.015), -1][i % 7],
    ),
    r = l.slice().reverse();
  for (const bits of [16, 24, 32]) {
    const input = wav(l, r, rate, bits),
      decoded = readWav(input);
    assert.equal(decoded.sampleRate, rate);
    assert.deepEqual(
      wav(decoded.getChannelData(0), decoded.getChannelData(1), rate, bits),
      input,
    );
  }
  const packets = [],
    starts = [0, 24576];
  for (const [i, offset] of starts.entries()) {
    onmessage({
      data: {
        left: l.slice(offset, offset + 24576),
        right: r.slice(offset, offset + 24576),
        init: i
          ? null
          : {
              plugins: [{ off: true, src: '@sample\nspl0=0;' }],
              rate,
              total: l.length,
              bits: 32,
              protocol: 2,
            },
      },
    });
    assert.equal(packet.error, undefined);
    assert(packet.overflow);
    packets.push(new Float32Array(packet.out, 44));
  }
  const expected = Buffer.from(wav(l, r, rate, 32), 44);
  assert.deepEqual(
    Buffer.concat(packets.map((a) => Buffer.from(a.buffer, 44))),
    expected,
  );
  for (const loop of [false, true]) {
    const channels = [new Float32Array(l.length), new Float32Array(l.length)];
    fill(
      { length: l.length, getChannelData: (i) => channels[i] },
      loop ? 24573 : 0,
      loop ? 24582 : l.length,
      {
        loop,
        first: 24573,
        last: 24582,
        packetAt: (f) => +(f >= 24576),
        packets,
        starts,
      },
    );
    for (let c = 0; c < 2; c++)
      for (let i = 0; i < l.length; i++)
        assert.equal(channels[c][i], (c ? r : l)[loop ? 24573 + (i % 9) : i]);
  }
  console.log(rate, 'PASS exact samples and loop across packets');
}
// An effect can legitimately produce samples beyond full scale. Float WAV
// should keep them for subsequent editing, even when playback would clip.
for (const bits of [32, 24]) {
  const src = '@sample\nspl0*=2;spl1*=2;';
  const samples = Float32Array.of(0.75, -0.8, 1e-12);
  onmessage({
    data: {
      left: samples,
      right: samples,
      init: { plugins: [{ src }], rate: 48000, bits, total: 3, protocol: 2 },
    },
  });
  assert.equal(packet.overflow, true);
  const rendered = readWav(packet.out).getChannelData(0);
  assert.deepEqual(
    rendered,
    bits === 32
      ? samples.map((x) => 2 * x)
      : Float32Array.of(1 - 1 / 8388608, -1, 0),
  );
}
console.log('PASS gain and full-scale peaks');
