// Decode ordinary mono/stereo PCM and IEEE float WAV without browser
// resampling or gain changes. Delegate compressed formats to Web Audio.
function chunks(bytes) {
  const v = new DataView(bytes);
  if (
    v.byteLength < 12 ||
    v.getUint32(0) !== 0x52494646 ||
    v.getUint32(8) !== 0x57415645
  )
    return {};
  let fmt, data, size;
  for (let i = 12; i + 8 <= v.byteLength;) {
    const tag = v.getUint32(i),
      n = v.getUint32(i + 4, true);
    if (n > v.byteLength - i - 8) break;
    if (tag === 0x666d7420 && n >= 16) fmt = i + 8;
    if (tag === 0x64617461) {
      data = i + 8;
      size = n;
    }
    if (fmt && data) break;
    i += 8 + n + (n & 1);
  }
  if (!fmt) return {};
  const rate = v.getUint32(fmt + 4, true);
  if (rate < 8000 || rate > 96000) return {};
  return {
    v,
    rate,
    format: v.getUint16(fmt, true),
    channels: v.getUint16(fmt + 2, true),
    stride: v.getUint16(fmt + 12, true),
    bits: v.getUint16(fmt + 14, true),
    data,
    size,
  };
}
export function wavRate(bytes) {
  return chunks(bytes).rate ?? 48000;
}
export function readWav(bytes) {
  const { v, rate, format, channels, stride, bits, data, size } = chunks(bytes);
  if (
    !data ||
    !size ||
    ![1, 2].includes(channels) ||
    stride !== (channels * bits) / 8 ||
    size % stride ||
    !(
      (format === 1 && [16, 24, 32].includes(bits)) ||
      (format === 3 && bits === 32)
    )
  )
    return null;
  const length = size / stride;
  if (length > 300 * rate) throw Error('5분 이하의 파일을 선택하세요.');
  const planes = Array.from(
    { length: channels },
    () => new Float32Array(length),
  );
  for (let c = 0; c < channels; c++) {
    const plane = planes[c];
    for (let i = 0, p = data + c * (bits / 8); i < length; i++, p += stride) {
      if (format === 3) {
        plane[i] = v.getFloat32(p, true);
        if (!Number.isFinite(plane[i])) throw Error('잘못된 WAV 샘플입니다.');
      } else if (bits === 16) plane[i] = v.getInt16(p, true) / 32768;
      else if (bits === 24)
        plane[i] = (v.getUint16(p, true) + (v.getInt8(p + 2) << 16)) / 8388608;
      else plane[i] = v.getInt32(p, true) / 2147483648;
    }
  }
  return {
    sampleRate: rate,
    length,
    duration: length / rate,
    numberOfChannels: channels,
    getChannelData: (c) => planes[c],
  };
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
    const floats = pcm instanceof Float32Array;
    const offset = frame - starts[index];
    const n = Math.min(
      buf.length - written,
      pcm.byteLength / (floats ? 8 : 6) - offset,
      end - frame,
      loop ? last - first - written : Infinity,
    );
    for (let c = 0; c < 2; c++) {
      const samples = channels[c];
      if (floats) {
        for (let i = 0, j = 2 * offset + c; i < n; i++, j += 2)
          samples[written + i] = pcm[j];
        continue;
      }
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

// Read exactly what the transport scheduled, even when one buffer spans
// many explicitly requested loop passes. No gain, summing or conversion.
export function copyOriginal(channels, source, start, first, end) {
  const cycle = end - first;
  if (cycle <= 0 || start < first || start >= end)
    throw Error('잘못된 원음 구간');
  for (let c = 0; c < channels.length; c++) {
    if (c && channels[c] === channels[0]) continue;
    const out = channels[c],
      input = source.getChannelData(Math.min(c, source.numberOfChannels - 1));
    const n = Math.min(out.length, end - start);
    out.set(input.subarray(start, start + n));
    if (n < out.length)
      out.set(
        input.subarray(first, first + Math.min(start - first, out.length - n)),
        n,
      );
    for (let i = cycle; i < out.length; i *= 2) out.copyWithin(i, 0, i);
  }
}
