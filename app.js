import {
  instantiate,
  restoreChain,
  searchLibrary,
  libraryStorage,
} from './library.mjs';
import { snapshot, History, pack, unpack, storage } from './history.mjs';
import { splitTrack } from './split.mjs';
import { wav } from './render.mjs';
let previewTrack, previewURL;
const player = document.getElementById('player');
const sourceLabel = document.createElement('small');
player.before(sourceLabel);

function clearPreview() {
  if (!previewURL) return;
  player.pause();
  player.removeAttribute('src');
  player.load();
  URL.revokeObjectURL(previewURL);
  previewURL = previewTrack = null;
  sourceLabel.textContent = '';
}

function preview(track, play = false) {
  if (recording || requesting || worker)
    return status('현재 작업을 먼저 종료하세요');
  stopLive();
  try {
    if (track !== previewTrack) {
      clearPreview();
      const b = track.b;
      const data = wav(
        b.getChannelData(0),
        b.getChannelData(Math.min(1, b.numberOfChannels - 1)),
        b.sampleRate,
        16,
      );
      previewURL = URL.createObjectURL(new Blob([data], { type: 'audio/wav' }));
      previewTrack = track;
      player.src = previewURL;
      sourceLabel.textContent =
        '원본 · ' +
        track.name +
        (url ? ' · WAV 저장은 마지막 렌더링 결과를 저장합니다' : '');
    }
    if (play) {
      player.currentTime = 0;
      playPlayer();
    }
  } catch (e) {
    status('원본 재생 준비 실패 · ' + e.message);
  }
}

async function playPlayer() {
  try {
    await player.play();
  } catch (e) {
    if (e.name !== 'AbortError')
      status('하단 재생 버튼을 눌러주세요 · ' + e.message);
  }
}
player.onplay = () => {
  if (recording || requesting) {
    player.pause();
    return status('녹음을 먼저 종료하세요');
  }
  stopLive();
};
import { clip } from './edit.mjs';
import { validateProject } from './edit.mjs';
import { compile } from './engine.mjs';
const $ = (x) => document.getElementById(x);
var checkpointHook, libraryRefresh;
const makeBuses = (saved = []) =>
  ['A', 'B'].map((letter, i) => ({
    name: '버스 ' + letter,
    fx: saved[i]?.fx || [],
  }));
let playbackId = 0,
  buses = makeBuses(),
  analyserTimer,
  liveTrack,
  live = null;
function selectFx(target) {
  selected = target;
  ui();
  $('target').scrollIntoView({ block: 'start' });
}
function parameterTarget() {
  if (!selected) return -1;
  if (buses.includes(selected)) return -2 - buses.indexOf(selected);
  return liveTrack ? 0 : tracks.indexOf(selected);
}
function audioSpec({ b, ...t }) {
  return {
    ...t,
    offset: Math.round(t.offset * ctx.sampleRate),
    l: b.getChannelData(0),
    r: b.getChannelData(Math.min(1, b.numberOfChannels - 1)),
  };
}
const waveCache = new WeakMap();
function drawWave(p, a) {
  let peaks = waveCache.get(a);
  if (!peaks) {
    peaks = new Float32Array(600);
    for (let x = 0; x < 600; x++) {
      let peak = 0;
      for (
        let i = Math.floor((x * a.length) / 600);
        i < Math.floor(((x + 1) * a.length) / 600);
        i++
      )
        peak = Math.max(peak, Math.abs(a[i]));
      peaks[x] = peak;
    }
    waveCache.set(a, peaks);
  }
  peaks.forEach((peak, x) => {
    p.moveTo(x, 28 - peak * 27);
    p.lineTo(x, 28 + peak * 27);
  });
}
let tracks = [],
  master = [],
  selected = null,
  ctx,
  worker,
  blob,
  url;
const status = (s) => ($('status').textContent = s);
const el = (tag, text) => {
  let x = document.createElement(tag);
  if (text !== undefined) x.textContent = text;
  return x;
};
function btn(text, fn) {
  let b = el('button', text);
  b.onclick = fn;
  return b;
}
function range(parent, name, value, min, max, step, fn) {
  let l = el('label', name + ' ' + value),
    g = el('input');
  Object.assign(g, { type: 'range', min, max, step, value });
  g.oninput = () => {
    fn(+g.value);
    l.textContent = name + ' ' + g.value;
  };
  parent.append(l, g);
}
function ui() {
  if (previewTrack && !tracks.includes(previewTrack)) clearPreview();
  if (typeof libraryRefresh === 'function') libraryRefresh();
  if (typeof checkpointHook === 'function') checkpointHook();
  if (live) stopLive();
  $('tracks').replaceChildren();
  for (let t of tracks) {
    let d = el('section');
    d.append(
      el('h3', t.name),
      btn('▶ 원본 재생', () => preview(t, true)),
      btn('▶ FX 듣기', () => startLive(t)),
      btn('정지', stopPlayback),
      btn('트랙 FX (' + t.fx.length + ')', () => selectFx(t)),
    );
    let c = el('canvas');
    c.width = 600;
    c.height = 56;
    let p = c.getContext('2d'),
      a = t.b.getChannelData(0);
    p.strokeStyle = '#65d6b9';
    p.beginPath();
    drawWave(p, a);
    p.stroke();
    d.append(c);
    const route = el('select');
    ['마스터 직결', '버스 A', '버스 B'].forEach((name, i) =>
      route.add(new Option(name, i - 1)),
    );
    route.value = t.bus ?? -1;
    route.onchange = () => {
      stopLive();
      t.bus = Number(route.value);
    };
    const output = el('label', '출력 ');
    output.append(route);
    const mute = btn(t.mute ? '뮤트 해제' : '뮤트', () => {
      t.mute = !t.mute;
      ui();
    });
    const solo = btn(t.solo ? '솔로 해제' : '솔로', () => {
      t.solo = !t.solo;
      ui();
    });
    mute.classList.toggle('active', !!t.mute);
    solo.classList.toggle('active', !!t.solo);
    d.append(output, mute, solo);
    const edit = el('details');
    edit.append(el('summary', '볼륨 · 팬 · 구간 편집'));
    d.append(edit);
    let cursor = t.trimStart || 0,
      zoom = 1;
    let info = el('small', '파형을 터치하여 분할 위치 선택');
    edit.append(info);
    c.style.touchAction = 'pan-y';
    function redraw() {
      let w = c.width,
        h = c.height,
        span = a.length / zoom;
      p.clearRect(0, 0, w, h);
      p.strokeStyle = '#65d6b9';
      p.beginPath();
      for (let x = 0; x < w; x++) {
        let peak = 0;
        for (
          let j = Math.floor((x * span) / w);
          j < Math.min(a.length, Math.ceil(((x + 1) * span) / w));
          j++
        )
          peak = Math.max(peak, Math.abs(a[j]));
        p.moveTo(x, h / 2 - peak * 27);
        p.lineTo(x, h / 2 + peak * 27);
      }
      p.stroke();
      p.fillStyle = '#ffffff';
      p.fillRect((cursor / t.b.duration) * zoom * w, 0, 2, h);
    }
    c.onpointerdown = (e) => {
      let r = c.getBoundingClientRect();
      cursor = Math.max(
        0,
        Math.min(
          t.b.duration,
          (((e.clientX - r.left) / r.width) * t.b.duration) / zoom,
        ),
      );
      info.textContent = '선택 ' + cursor.toFixed(3) + '초';
      redraw();
    };
    edit.append(
      btn('선택 위치 분할', () => {
        try {
          let parts = splitTrack(t, cursor);
          tracks.splice(tracks.indexOf(t), 1, ...parts);
          if (selected === t) selected = parts[0];
          ui();
        } catch (e) {
          status(e.message);
        }
      }),
    );
    range(edit, '파형 확대', 1, 1, 8, 1, (v) => {
      zoom = v;
      redraw();
    });
    for (const [key, label, max] of [
      ['trimStart', '앞 자르기', t.b.duration],
      ['trimEnd', '끝 위치', t.b.duration],
      ['fadeIn', '페이드 인', t.b.duration],
      ['fadeOut', '페이드 아웃', t.b.duration],
    ]) {
      let q = el('label', label + ' (초)'),
        v = el('input');
      Object.assign(v, {
        type: 'number',
        min: 0,
        max,
        step: 0.01,
        value: t[key] ?? (key === 'trimEnd' ? max : 0),
      });
      v.onchange = () => {
        t[key] = Math.max(0, Math.min(max, +v.value || 0));
        v.value = t[key];
      };
      q.append(v);
      edit.append(q);
    }
    range(edit, '볼륨 dB', t.db, -60, 12, 0.1, (v) => (t.db = v));
    range(edit, '팬', t.pan, -1, 1, 0.01, (v) => (t.pan = v));
    let l = el('label', '시작 위치 (초)'),
      o = el('input');
    Object.assign(o, {
      type: 'number',
      min: 0,
      max: 300,
      step: 0.01,
      value: t.offset,
    });
    o.onchange = () => (t.offset = Math.max(0, Math.min(300, +o.value || 0)));
    l.append(o);
    edit.append(
      l,
      btn('삭제', () => {
        tracks = tracks.filter((x) => x !== t);
        if (selected === t) selected = null;
        ui();
      }),
    );
    $('tracks').append(d);
  }
  buses.forEach((b, i) => {
    $('bus' + i).textContent = b.name + ' FX (' + b.fx.length + ')';
    $('bus' + i).classList.toggle('active', selected === b);
  });
  $('master').classList.toggle('active', !selected);
  $('target').textContent = selected ? selected.name + ' · FX' : '마스터 FX';
  let list = selected ? selected.fx : master;
  $('chain').replaceChildren();
  if (!list.length) $('chain').append(el('small', '추가된 플러그인 없음'));
  list.forEach((f, i) => {
    let d = el('section');
    d.append(el('h3', f.name));
    for (let s of f.sliders)
      range(d, s.name, f.values[s.key], s.min, s.max, s.step || 0.01, (v) => {
        f.values[s.key] = v;
        if (live && !f.off)
          live.port.postMessage({
            type: 'param',
            track: parameterTarget(),
            fx: list.slice(0, i).filter((x) => !x.off).length,
            key: s.key,
            value: v,
          });
      });
    d.append(
      btn('↑', () => {
        if (i) [list[i - 1], list[i]] = [list[i], list[i - 1]];
        ui();
      }),
      btn('↓', () => {
        if (i + 1 < list.length)
          [list[i + 1], list[i]] = [list[i], list[i + 1]];
        ui();
      }),
      btn(f.off ? '활성화' : '바이패스', () => {
        f.off = !f.off;
        ui();
      }),
      btn('삭제', () => {
        list.splice(i, 1);
        ui();
      }),
    );
    $('chain').append(d);
  });
}
$('master').onclick = () => selectFx(null);
buses.forEach((_, i) => ($('bus' + i).onclick = () => selectFx(buses[i])));
$('audio').onchange = async (e) => {
  try {
    if (!e.target.files.length) return;
    ctx ??= new AudioContext();
    for (let f of e.target.files) {
      let b = await ctx.decodeAudioData(await f.arrayBuffer());
      tracks.push({
        name: f.name,
        b,
        db: 0,
        pan: 0,
        offset: 0,
        fx: [],
        mute: false,
        solo: false,
      });
    }
    ui();
    status('음성 추가 완료 · 트랙에서 원본 재생을 누르세요');
    preview(tracks.at(-1));
  } catch (e) {
    ui();
    status(e.message);
  } finally {
    $('audio').value = '';
  }
};
$('fx').onchange = async (e) => {
  let list = selected ? selected.fx : master;
  for (let f of e.target.files) {
    try {
      let src = await f.text(),
        p = compile(src, ctx?.sampleRate || 48000);
      list.push({
        name: f.name,
        src,
        sliders: p.sliders,
        values: Object.fromEntries(p.sliders.map((s) => [s.key, s.value])),
      });
      status('추가: ' + f.name);
    } catch (e) {
      status(f.name + ': ' + e.message);
    }
  }
  $('fx').value = '';
  ui();
};
function busy(b) {
  $('render').disabled = $('dry').disabled = b;
  $('cancel').disabled = !b;
} // Transfer only copies. The original channel data remains available for playback and undo.
async function sendRender(job, settings) {
  const copies = new Map(),
    transfer = [];
  const spec = tracks.map(audioSpec);
  const params = structuredClone(settings);
  const metadata = structuredClone(spec.map(({ l, r, ...t }) => t));
  let lastYield = performance.now();
  for (const [i, t] of spec.entries()) {
    for (const key of ['l', 'r']) {
      const samples = t[key];
      if (!copies.has(samples)) {
        const copy = new Float32Array(samples.length);
        for (let j = 0; j < samples.length; j += 262144) {
          copy.set(samples.subarray(j, j + 262144), j);
          if (performance.now() - lastYield > 8) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            if (job !== worker) return;
            lastYield = performance.now();
          }
        }
        copies.set(samples, copy);
        transfer.push(copy.buffer);
      }
      metadata[i][key] = copies.get(samples);
    }
  }
  job.postMessage({ ...params, tracks: metadata }, transfer);
}
async function render(dry) {
  stopLive();
  player.pause();
  if (!tracks.length) return status('음성을 추가하세요');
  try {
    worker = new Worker('./worker.js', { type: 'module' });
    busy(true);
    $('progress').value = 0;
    status('렌더링 중 · 백그라운드 연산');
    worker.onmessage = ({ data: d }) => {
      if (d.progress !== undefined) $('progress').value = d.progress;
      else {
        if (d.error) status(d.error);
        else {
          clearPreview();
          sourceLabel.textContent = dry ? '원본 합산' : '믹싱 결과';
          blob = new Blob([d.out], { type: 'audio/wav' });
          if (url) URL.revokeObjectURL(url);
          url = URL.createObjectURL(blob);
          $('player').src = url;
          if (dry) playPlayer();
          $('save').disabled = false;
          $('progress').value = 1;
          status(
            '완료 · Peak ' +
              (20 * Math.log10(d.peak)).toFixed(2) +
              ' dBFS' +
              (d.peak > 1 ? ' · 클리핑 주의' : ''),
          );
        }
        worker.terminate();
        worker = null;
        busy(false);
      }
    };
    worker.onerror = (e) => {
      status(e.message || 'Worker 오류');
      worker.terminate();
      worker = null;
      busy(false);
    };
    await sendRender(worker, {
      buses,
      master,
      rate: ctx.sampleRate,
      bits: +$('bits').value,
      dry,
    });
  } catch (e) {
    status(e.message);
    worker?.terminate();
    worker = null;
    busy(false);
  }
}
$('render').onclick = () => render(false);
$('dry').onclick = () => render(true);
$('cancel').onclick = () => {
  worker?.terminate();
  worker = null;
  busy(false);
  status('취소됨');
};
$('save').onclick = () => {
  let a = el('a');
  a.href = url;
  a.download = 'VOX-STUDIO.wav';
  a.click();
};
ui();
if ('serviceWorker' in navigator)
  navigator.serviceWorker.register('./sw.js').catch(() => {});

function download(data, name, type) {
  let u = URL.createObjectURL(new Blob([data], { type })),
    a = el('a');
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
}
$('projectSave').onclick = () => {
  try {
    let p = {
      version: 1,
      buses,
      master,
      tracks: tracks.map(({ b, ...t }) => ({
        ...t,
        rate: b.sampleRate,
        channels: Array.from(
          { length: Math.min(2, b.numberOfChannels) },
          (_, i) => Array.from(b.getChannelData(i)),
        ),
      })),
    };
    download(JSON.stringify(p), 'VOX-project.json', 'application/json');
    status('프로젝트 저장 완료');
  } catch (e) {
    status(e.message);
  }
};
$('projectLoad').onchange = async (e) => {
  try {
    if (worker) throw Error('렌더링을 먼저 취소하세요');
    let p = validateProject(JSON.parse(await e.target.files[0].text()));
    ctx ??= new AudioContext();
    await ctx.resume();
    let next = [];
    for (let { channels, rate, ...t } of p.tracks) {
      let b = ctx.createBuffer(channels.length, channels[0].length, rate);
      channels.forEach((a, i) => b.copyToChannel(Float32Array.from(a), i));
      if (rate !== ctx.sampleRate) {
        let oc = new OfflineAudioContext(
            b.numberOfChannels,
            Math.ceil(b.duration * ctx.sampleRate),
            ctx.sampleRate,
          ),
          src = oc.createBufferSource();
        src.buffer = b;
        src.connect(oc.destination);
        src.start();
        b = await oc.startRendering();
      }
      next.push({ ...t, b });
    }
    tracks = next;
    buses = makeBuses(p.buses);
    master = p.master;
    selected = null;
    ui();
    status('프로젝트 복구 완료');
  } catch (e) {
    status(e.message);
  } finally {
    e.target.value = '';
  }
};
$('newProject').onclick = () => {
  if (worker) return status('렌더링을 먼저 취소하세요');
  if (confirm('현재 프로젝트를 비울까요?')) {
    tracks = [];
    buses = makeBuses();
    master = [];
    selected = null;
    ui();
    if (url) URL.revokeObjectURL(url);
    url = blob = null;
    sourceLabel.textContent = '';
    $('player').removeAttribute('src');
    $('player').load();
    $('save').disabled = true;
    status('새 프로젝트');
  }
};
$('loop').onchange = (e) => ($('player').loop = e.target.checked);

function stopLive() {
  playbackId++;
  clearInterval(analyserTimer);
  liveTrack = null;
  if (live) {
    live.port.postMessage({ type: 'stop' });
    live.disconnect();
    live.port.close();
    live = null;
  }
  $('liveStart').disabled = false;
}
function stopPlayback() {
  stopLive();
  player.pause();
  if (player.src) player.currentTime = 0;
}
$('liveStop').onclick = stopPlayback;
$('liveStart').onclick = () => startLive();
async function startLive(track = null) {
  try {
    if (recording || requesting || worker)
      return status('녹음 또는 렌더링을 먼저 종료하세요');
    if (!tracks.length) throw Error('음성을 추가하세요');
    stopLive();
    const id = playbackId;
    $('player').pause();
    ctx ??= new AudioContext();
    await ctx.resume();
    await ctx.audioWorklet.addModule('./live-worklet.js');
    if (id !== playbackId) return;
    liveTrack = track;
    const spec = (track ? [track] : tracks).map((t) =>
      clip(audioSpec(t), ctx.sampleRate),
    );
    if (track) Object.assign(spec[0], { offset: 0, mute: false, solo: false });
    $('loudness').textContent = $('measure').checked
      ? '측정 중'
      : 'LUFS 측정 꺼짐';
    live = new AudioWorkletNode(ctx, 'vox-live', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    live.port.onmessage = ({ data: d }) => {
      if (id !== playbackId) return;
      if (d.meter) {
        $('cpu').textContent = Number.isFinite(d.dspLoad)
          ? `DSP 블록 부하 ${d.dspLoad.toFixed(1)}% (최근 블록)`
          : 'DSP 부하 측정 불가';
        if (d.loudness) {
          let q = d.loudness,
            fmt = (x) => (Number.isFinite(x) ? x.toFixed(1) : '−∞');
          $('loudness').textContent =
            `LUFS-I ${fmt(q.integrated)} · S ${fmt(q.short)} · M ${fmt(q.momentary)} · 추정 TP ${fmt(q.truePeak)} dBTP`;
        }
        const db = (x) => (x > 0 ? (20 * Math.log10(x)).toFixed(1) : '−∞');
        $('meter').textContent =
          'Peak ' +
          db(d.peak) +
          ' dBFS · RMS ' +
          db(d.rms) +
          ' dBFS' +
          (d.peak > 1 ? ' · 클리핑 주의' : '');
        return;
      }
      if (d.latency !== undefined) {
        status(
          (track ? track.name + ' · FX 듣기' : '전체 듣기') +
            ' · 지연 ' +
            d.latency.toFixed(2) +
            ' ms',
        );
        return;
      }
      stopLive();
      status(d.error || '실시간 재생 완료');
    };
    live.onprocessorerror = () => {
      stopLive();
      status('실시간 처리 오류 · FX를 확인하세요');
    };
    live.port.postMessage({
      type: 'start',
      tracks: spec,
      master,
      buses,
      analysis: $('measure').checked,
    });
    live.connect(ctx.destination);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    const bins = new Float32Array(analyser.frequencyBinCount);
    live.connect(analyser);
    analyserTimer = setInterval(() => {
      if (!$('analysis').open || document.hidden) return;
      analyser.getFloatFrequencyData(bins);
      drawSpectrum(bins, ctx.sampleRate);
    }, 125);
    $('liveStart').disabled = true;
    status('실시간 시험 재생 · FX 슬라이더 조절 가능 · 트랙 지연 정렬');
  } catch (e) {
    stopLive();
    status(e.message);
  }
}

function drawSpectrum(a, rate) {
  let c = $('spectrum'),
    g = c.getContext('2d'),
    w = c.width,
    h = c.height;
  g.clearRect(0, 0, w, h);
  g.strokeStyle = '#344656';
  for (let db of [-20, -40, -60, -80]) {
    let y = (-db * h) / 100;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(w, y);
    g.stroke();
    g.fillStyle = '#9aafbd';
    g.fillText(db + ' dB', 2, y - 2);
  }
  g.strokeStyle = '#65d6b9';
  g.beginPath();
  for (let x = 0; x < w; x++) {
    let hz = 20 * 1000 ** (x / (w - 1)),
      k = (hz * 2 * a.length) / rate;
    if (k >= a.length - 1) break;
    let i = Math.floor(k),
      v = a[i] + (a[i + 1] - a[i]) * (k - i),
      y = Number.isFinite(v) ? Math.max(0, Math.min(h, (-v * h) / 100)) : h;
    if (x === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.stroke();
}

// PCM capture, mono, no monitoring.
let recording = null,
  requesting = false;
function releaseCapture(r) {
  clearInterval(r.timer);
  r.source?.disconnect();
  r.node?.disconnect();
  r.node?.port.close();
  r.stream.getTracks().forEach((t) => t.stop());
}
function recUI(active) {
  $('recStart').disabled = active;
  $('recStop').disabled = !active;
}
function finish(r) {
  if (recording !== r) return;
  releaseCapture(r);
  recording = null;
  recUI(false);
  try {
    if (!r.count) throw Error('녹음 데이터 없음');
    let b = ctx.createBuffer(1, r.count, ctx.sampleRate),
      a = b.getChannelData(0),
      pos = 0;
    for (let c of r.chunks) {
      a.set(c, pos);
      pos += c.length;
    }
    tracks.push({
      name: 'PCM 녹음 ' + new Date().toLocaleTimeString('ko-KR'),
      b,
      db: 0,
      pan: 0,
      offset: 0,
      fx: [],
      mute: false,
      solo: false,
    });
    ui();
    status('PCM 녹음 완료 · 원본 재생을 누르세요');
    preview(tracks.at(-1));
  } catch (e) {
    status(e.message);
  }
}
function stopRec() {
  let r = recording;
  if (!r || r.stopping) return;
  r.stopping = true;
  $('recStop').disabled = true;
  r.node.port.postMessage('stop');
  r.timer = setTimeout(() => finish(r), 2000);
}
$('recStart').onclick = async () => {
  if (recording || requesting) return;
  requesting = true;
  $('recStart').disabled = true;
  let stream;
  try {
    if (worker) throw Error('렌더링을 먼저 종료하세요');
    stopLive();
    $('player').pause();
    ctx ??= new AudioContext();
    await ctx.resume();
    await ctx.audioWorklet.addModule('./capture-worklet.js');
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    let source = ctx.createMediaStreamSource(stream),
      node = new AudioWorkletNode(ctx, 'vox-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
    let r = { stream, source, node, chunks: [], count: 0 };
    recording = r;
    node.port.onmessage = ({ data: d }) => {
      if (recording !== r) return;
      if (d.done) return finish(r);
      if (d.pcm) {
        let a = d.pcm.subarray(
          0,
          Math.max(0, Math.min(d.pcm.length, ctx.sampleRate * 300 - r.count)),
        );
        r.chunks.push(a);
        r.count += a.length;
        let peak = 0;
        for (let v of a) peak = Math.max(peak, Math.abs(v));
        $('recLevel').value = Math.min(1, peak);
        $('recMeter').textContent =
          (r.count / ctx.sampleRate).toFixed(1) +
          '초 · Peak ' +
          (20 * Math.log10(peak)).toFixed(1) +
          ' dBFS';
        if (r.count >= ctx.sampleRate * 300) stopRec();
      }
    };
    source.connect(node);
    node.connect(ctx.destination);
    recUI(true);
    status('PCM 녹음 중');
  } catch (e) {
    stream?.getTracks().forEach((t) => t.stop());
    recording = null;
    recUI(false);
    status(e.message);
  } finally {
    requesting = false;
  }
};
$('recStop').onclick = stopRec;
for (const id of ['newProject', 'projectLoad', 'liveStart', 'render', 'dry']) {
  const node = $(id);
  node.addEventListener(
    id === 'projectLoad' ? 'change' : 'click',
    (e) => {
      if (recording || requesting) {
        e.stopImmediatePropagation();
        if (id === 'projectLoad') node.value = '';
        status('녹음을 먼저 종료하세요');
      }
    },
    true,
  );
}

const history = new History();
let restoring = false,
  timer = null,
  writing = false,
  pending = null,
  ready = false;
function buttons() {
  $('undo').disabled = !history.past.length;
  $('redo').disabled = !history.future.length;
}
function queueSave(s) {
  pending = s;
  clearTimeout(timer);
  timer = setTimeout(flush, 700);
  $('recoveryStatus').textContent = '자동 저장 대기';
}
async function flush() {
  if (writing || !pending) return;
  writing = true;
  let s = pending;
  pending = null;
  try {
    await storage('put', pack(s));
    $('recoveryStatus').textContent = '자동 저장 완료';
  } catch (e) {
    $('recoveryStatus').textContent = '자동 저장 실패: ' + e.message;
  } finally {
    writing = false;
    if (pending) flush();
  }
}
function checkpoint() {
  if (!ready || restoring) return;
  if (history.commit(snapshot(tracks, master, buses)))
    queueSave(history.current);
  buttons();
}
checkpointHook = checkpoint;
function apply(s) {
  if (!s) return;
  restoring = true;
  stopLive();
  let next = snapshot(s.tracks, s.master, s.buses);
  buses = makeBuses(next.buses);
  tracks = next.tracks;
  master = next.master;
  selected = null;
  ui();
  restoring = false;
  buttons();
  queueSave(s);
}
$('undo').onclick = () => {
  if (recording || requesting || worker)
    return status('현재 작업을 먼저 종료하세요');
  checkpoint();
  apply(history.undo());
};
$('redo').onclick = () => {
  if (recording || requesting || worker)
    return status('현재 작업을 먼저 종료하세요');
  apply(history.redo());
};
document.addEventListener('change', () => checkpoint());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    checkpoint();
    flush();
  }
});
$('recover').onclick = async () => {
  if (recording || requesting || worker)
    return status('현재 작업을 먼저 종료하세요');
  try {
    let p = await storage('get');
    if (!p) return status('복구 데이터 없음');
    ctx ??= new AudioContext({ sampleRate: p.buffers[0]?.rate || 48000 });
    if (p.buffers.some((b) => b.rate !== ctx.sampleRate))
      throw Error('복구 샘플레이트 불일치');
    let s = unpack(p, ctx);
    history.commit(s);
    apply(s);
    status('자동 저장 프로젝트 복구 완료');
  } catch (e) {
    status(e.message);
  }
};
history.commit(snapshot(tracks, master, buses));
ready = true;
buttons();
let library = { items: [], presets: [] },
  clipboard = null,
  libReady = false,
  saveQueue = Promise.resolve();
const libStatus = (s) => ($('libStatus').textContent = s),
  currentChain = () => (selected ? selected.fx : master),
  rate = () => ctx?.sampleRate || 48000;
function persistLibrary() {
  let data = structuredClone(library);
  saveQueue = saveQueue
    .catch(() => {})
    .then(() => libraryStorage('put', data))
    .then(
      () => libStatus('라이브러리 저장 완료'),
      (e) => libStatus('저장 실패: ' + e.message),
    );
}
function refreshLibrary() {
  let root = $('libItems');
  root.replaceChildren();
  for (let item of searchLibrary(
    library.items,
    $('libSearch').value,
    $('libFav').checked,
  )) {
    let d = el('section');
    d.append(
      el('strong', item.name),
      btn(item.favorite ? '★' : '☆', () => {
        item.favorite = !item.favorite;
        persistLibrary();
        refreshLibrary();
      }),
    );
    let cat = el('input');
    cat.placeholder = '분류';
    cat.value = item.category || '';
    cat.onchange = () => {
      item.category = cat.value;
      persistLibrary();
      refreshLibrary();
    };
    d.append(
      cat,
      btn('FX 추가', () => {
        try {
          currentChain().push(instantiate(item.name, item.src, rate()));
          ui();
          libStatus('FX 추가 완료');
        } catch (e) {
          libStatus(e.message);
        }
      }),
      btn('삭제', () => {
        library.items = library.items.filter((x) => x !== item);
        persistLibrary();
        refreshLibrary();
      }),
    );
    root.append(d);
  }
  let pick = $('singlePick'),
    old = pick.value;
  pick.replaceChildren();
  currentChain().forEach((f, i) => {
    let o = el('option', f.name);
    o.value = i;
    pick.append(o);
  });
  if ([...pick.options].some((o) => o.value === old)) pick.value = old;
  let pr = $('presets');
  pr.replaceChildren();
  for (let p of library.presets) {
    let d = el('section');
    d.append(
      el('strong', p.name),
      el('small', ' · ' + p.chain.length + ' FX'),
      btn('추가', () => {
        try {
          currentChain().push(...restoreChain(p.chain, rate()));
          ui();
        } catch (e) {
          libStatus(e.message);
        }
      }),
      btn('교체', () => {
        if (!confirm('현재 FX 체인을 교체할까요?')) return;
        try {
          let next = restoreChain(p.chain, rate());
          currentChain().splice(0, Infinity, ...next);
          ui();
        } catch (e) {
          libStatus(e.message);
        }
      }),
      btn('삭제', () => {
        library.presets = library.presets.filter((x) => x !== p);
        persistLibrary();
        refreshLibrary();
      }),
    );
    pr.append(d);
  }
}
libraryRefresh = refreshLibrary;
$('libSearch').oninput = refreshLibrary;
$('libFav').onchange = refreshLibrary;
$('libImport').onchange = async (e) => {
  if (!libReady) {
    e.target.value = '';
    return libStatus('라이브러리 초기화 중 또는 저장소 접근 실패');
  }
  let messages = [];
  for (let f of e.target.files) {
    try {
      if (f.size > 2 * 1024 * 1024) throw Error('2MB 초과');
      let src = await f.text();
      instantiate(f.name, src, rate());
      if (library.items.some((x) => x.src === src)) throw Error('이미 등록됨');
      library.items.push({ name: f.name, src, category: '', favorite: false });
      messages.push(f.name + ' 기초 검사 통과');
    } catch (err) {
      messages.push(f.name + ': ' + err.message);
    }
  }
  e.target.value = '';
  persistLibrary();
  refreshLibrary();
  status(messages.join(' / '));
};
function savePreset(single) {
  if (!libReady) return libStatus('저장소 준비 안 됨');
  let name = $('presetName').value.trim(),
    chain = single
      ? [currentChain()[Number($('singlePick').value)]].filter(Boolean)
      : currentChain();
  if (!name || !chain.length) return libStatus('이름과 FX를 선택하세요');
  library.presets.push({ name, chain: structuredClone(chain) });
  persistLibrary();
  refreshLibrary();
}
$('presetSave').onclick = () => savePreset(false);
$('singleSave').onclick = () => savePreset(true);
$('copyChain').onclick = () => {
  clipboard = structuredClone(currentChain());
  libStatus('체인 복사 완료');
};
$('pasteChain').onclick = () => {
  if (!clipboard) return libStatus('복사한 체인 없음');
  try {
    currentChain().push(...restoreChain(clipboard, rate()));
    ui();
  } catch (e) {
    libStatus(e.message);
  }
};
libraryStorage('get')
  .then((data) => {
    if (data) library = data;
    libReady = true;
    refreshLibrary();
  })
  .catch((e) => libStatus('라이브러리 접근 실패: ' + e.message));
