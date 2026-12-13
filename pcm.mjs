// Keep supported WAV rates during Web Audio decoding. Other codecs use 48 kHz.
export function wavRate(bytes) {
  const v = new DataView(bytes);
  if (
    v.byteLength >= 12 &&
    v.getUint32(0) === 0x52494646 &&
    v.getUint32(8) === 0x57415645
  ) {
    for (let i = 12; i + 8 <= v.byteLength;) {
      const n = v.getUint32(i + 4, true);
      if (i + 8 + n > v.byteLength) break;
      if (v.getUint32(i) === 0x666d7420 && n >= 16) {
        const rate = v.getUint32(i + 12, true);
        if ([44100, 48000, 96000].includes(rate)) return rate;
        break;
      }
      i += 8 + n + (n & 1);
    }
  }
  return 48000;
}
export function fill(
  buf,
  start,
  end,
  { loop, first, last, packetAt, packets, starts },
) {
  let written = 0,
    frame = start;
  const channels = [buf.getChannelData(0), buf.getChannelData(1)];
  while (written < buf.length) {
    if (frame === end) frame = first;
    const index = packetAt(frame);
    const pcm = packets[index];
    const offset = frame - starts[index];
    const n = Math.min(
      buf.length - written,
      pcm.byteLength / 6 - offset,
      end - frame,
      loop ? last - first - written : Infinity,
    );
    for (let c = 0; c < 2; c++) {
      const samples = channels[c];
      for (let i = 0, j = offset * 6 + c * 3; i < n; i++, j += 6)
        samples[written + i] =
          ((pcm[j] << 8) | (pcm[j + 1] << 16) | (pcm[j + 2] << 24)) /
          2147483648;
    }
    written += n;
    frame += n;
    if (loop && written === last - first) {
      for (const samples of channels)
        for (let len = written; len < buf.length; len *= 2)
          samples.copyWithin(len, 0, len);
      break;
    }
  }
}
