import { Loudness } from './loudness.mjs';

import { LiveMixer } from './live.mjs';
class VoxLive extends AudioWorkletProcessor {
  constructor() {
    super();
    this.count = 0;
    this.peak = 0;
    this.sum = 0;
    this.port.onmessage = ({ data: d }) => {
      try {
        if (d.type === 'stop') {
          this.mix = null;
          this.stopped = true;
          return;
        }
        if (d.type === 'start') {
          this.loud = d.analysis && new Loudness(sampleRate);
          this.mix = new LiveMixer(d.tracks, d.master, sampleRate, d.buses);
          this.port.postMessage({
            latency: (this.mix.delay / sampleRate) * 1000,
          });
        }
        if (d.type === 'param') this.mix?.update(d.track, d.fx, d.key, d.value);
      } catch (e) {
        this.mix = null;
        this.port.postMessage({ error: e.message });
      }
    };
  }
  process(inputs, outputs) {
    let [l, r] = outputs[0];
    if (!this.mix) return !this.stopped;
    try {
      let more = this.mix.block(l, r);
      if (this.loud) this.loud.push(l, r);
      this.peak = Math.max(this.peak, this.mix.peak);
      this.sum += this.mix.rms ** 2 * l.length;
      this.count += l.length;
      if (this.count >= sampleRate / 5 || !more) {
        this.port.postMessage({
          meter: true,
          dspLoad: this.mix.load,
          loudness: this.loud ? this.loud.read() : null,
          rate: sampleRate,
          peak: this.peak,
          rms: Math.sqrt(this.sum / this.count),
        });
        this.count = this.peak = this.sum = 0;
      }
      if (!more) {
        this.mix = null;
        this.port.postMessage({ done: true });
        return false;
      }
    } catch (e) {
      l.fill(0);
      r.fill(0);
      this.mix = null;
      this.port.postMessage({ error: e.message });
      return false;
    }
    return true;
  }
}
registerProcessor('vox-live', VoxLive);
