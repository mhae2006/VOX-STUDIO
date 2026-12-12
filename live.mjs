import { chain } from './render.mjs';
const latency = (eng) => eng.reduce((n, e) => n + e.latency, 0);
class Delay {
  constructor(n) {
    this.l = new Float32Array(n);
    this.r = new Float32Array(n);
    this.i = 0;
  }
  push(a, b) {
    if (!this.l.length) return [a, b];
    let i = this.i,
      x = this.l[i],
      y = this.r[i];
    this.l[i] = a;
    this.r[i] = b;
    this.i = (i + 1) % this.l.length;
    return [x, y];
  }
}
export class LiveMixer {
  constructor(tracks, master, rate, buses = []) {
    this.rate = rate;
    this.pos = 0;
    this.tracks = tracks.map((t) => ({ ...t, eng: chain(t.fx, rate) }));
    this.master = chain(master, rate);
    this.trackDelay = Math.max(0, ...this.tracks.map((t) => latency(t.eng)));
    this.solo = tracks.some((t) => t.solo);
    this.buses = buses.map((bus, i) => {
      const active = tracks.some(
        (t) => t.bus === i && !t.mute && (!this.solo || t.solo),
      );
      return { eng: active ? chain(bus.fx, rate) : [], l: 0, r: 0 };
    });
    const busDelay = Math.max(0, ...this.buses.map((b) => latency(b.eng)));
    for (const b of this.buses) b.align = new Delay(busDelay - latency(b.eng));
    this.delay = this.trackDelay + busDelay + latency(this.master);
    this.length =
      Math.max(0, ...tracks.map((t) => t.offset + t.l.length)) + this.delay;
    for (let t of this.tracks) {
      let g = 10 ** (t.db / 20);
      t.gl = g * Math.min(1, 1 - t.pan);
      t.gr = g * Math.min(1, 1 + t.pan);
      t.destination = this.buses[t.bus];
      t.align = new Delay(
        this.trackDelay - latency(t.eng) + (t.destination ? 0 : busDelay),
      );
    }
    this.peak = 0;
    this.rms = 0;
  }
  update(track, fx, key, value) {
    let e = (
      track === -1
        ? this.master
        : track <= -2
          ? this.buses[-2 - track]?.eng
          : this.tracks[track]?.eng
    )?.[fx];
    if (e) {
      let old = e.latency;
      e.set(key, value);
      if (old !== e.latency)
        throw Error('레이턴시 변경: 재생을 다시 시작하세요');
    }
  }
  block(l, r) {
    let started = globalThis.performance?.now() ?? 0,
      n = l.length,
      peak = 0,
      sum = 0;
    for (let t of this.tracks) for (let e of t.eng) e.block(n);
    for (const b of this.buses) for (const e of b.eng) e.block(n);
    for (let e of this.master) e.block(n);
    for (let i = 0; i < n; i++, this.pos++) {
      let a = 0,
        b = 0;
      if (this.pos < this.length) {
        for (let t of this.tracks) {
          if (t.mute || (this.solo && !t.solo) || this.pos < t.offset) continue;
          let j = this.pos - t.offset,
            x = t.l[j] || 0,
            y = t.r[j] || 0;
          for (let e of t.eng) [x, y] = e.sample(x, y);
          if (t.align.l.length) [x, y] = t.align.push(x, y);
          if (t.destination) {
            t.destination.l += x * t.gl;
            t.destination.r += y * t.gr;
          } else {
            a += x * t.gl;
            b += y * t.gr;
          }
        }
        for (const bus of this.buses) {
          let x = bus.l,
            y = bus.r;
          bus.l = bus.r = 0;
          for (const e of bus.eng) [x, y] = e.sample(x, y);
          if (bus.align.l.length) [x, y] = bus.align.push(x, y);
          a += x;
          b += y;
        }
        for (let e of this.master) [a, b] = e.sample(a, b);
      }
      if (
        !Number.isFinite(a) ||
        !Number.isFinite(b) ||
        Math.abs(a) > 1e6 ||
        Math.abs(b) > 1e6
      )
        throw Error('비정상 DSP 출력');
      l[i] = a;
      r[i] = b;
      peak = Math.max(peak, Math.abs(a), Math.abs(b));
      sum += a * a + b * b;
    }
    this.load = (globalThis.performance?.now() ?? started) - started;
    this.load = (this.load * this.rate) / n / 10;
    this.peak = peak;
    this.rms = Math.sqrt(sum / (2 * n));
    return this.pos < this.length;
  }
}
