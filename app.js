import { panel } from './gfx.mjs?v=18';
const panels = new WeakMap();
let snapshots = [];
function packetAt(frame) {
  let lo = 0,
    hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid] <= frame) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
function displayMeters(frame) {
  const readings = snapshots[packetAt(frame)];
  let active = 0;
  for (const plugin of plugins) {
    if (plugin.off) continue;
    panels.get(plugin)?.meters(readings?.[active]);
    active++;
  }
}
import { wavRate, fill, readWav } from './pcm.mjs?v=18';
import { compile } from './engine.mjs?v=18';
const $ = (id) => document.getElementById(id);
const play = $('play'),
  save = $('save');
let source, job, timer, url, context, contextRate;
const plugins = [];
const status = (text) => ($('status').textContent = text);
const error = (text) => ($('error').textContent = text);
$('open').onclick = () => $('audio').click();
$('add').onclick = () => $('fx').click();

const wave = $('wave'),
  from = $('from'),
  to = $('to'),
  repeat = $('repeat');
let first = 0,
  last = 0,
  loop = false,
  drag = null;
let packets = [],
  starts = [],
  ready = 0,
  cursor = 0,
  playing = false,
  complete = false,
  buffering = false;
const scheduled = [];
const seconds = (frame) => (frame / source.sampleRate).toFixed(3);
let left = 0,
  span = 1,
  overview;
const minSpan = () =>
  Math.min(source.length, Math.round(source.sampleRate * 0.05));
const percent = (frame) => (100 * (frame - left)) / span + '%';
function setView(size, anchor, fraction = 0.5) {
  if (drag) return;
  span = Math.min(source.length, Math.max(minSpan(), Math.round(size)));
  left = Math.max(
    0,
    Math.min(source.length - span, Math.round(anchor - fraction * span)),
  );
  const pan = $('pan');
  pan.max = source.length - span;
  pan.value = left;
  $('navigation').hidden = span === source.length;
  $('zoomOut').disabled = $('full').disabled = span === source.length;
  $('zoomIn').disabled = span === minSpan();
  $('scale').textContent = seconds(left) + ' – ' + seconds(left + span) + '초';
  drawWave();
  showRange();
  updateHead();
}
function zoom(factor) {
  const target = loop ? (first + last) / 2 : position();
  setView(
    span * factor,
    target >= left && target <= left + span ? target : left + span / 2,
  );
}
$('zoomIn').onclick = () => zoom(0.5);
$('zoomOut').onclick = () => zoom(2);
$('full').onclick = () => setView(source.length, 0);
$('fit').onclick = () => setView((last - first) * 1.25, (first + last) / 2);
$('pan').oninput = (e) => setView(span, e.target.valueAsNumber, 0);
$('back').onclick = () => setView(span, left - span * 0.4, 0);
$('next').onclick = () => setView(span, left + span * 0.4, 0);
function position() {
  if (!scheduled.length) return cursor;
  const now = context.currentTime;
  const item = scheduled.find((s) => s.end > now);
  if (!item) return cursor;
  const frame =
    item.frame +
    Math.max(0, Math.floor((now - item.start) * source.sampleRate));
  return loop
    ? first + ((frame - first) % (last - first))
    : Math.min(frame, source.length);
}
function updateHead() {
  if (!source) return;
  captureTraining();
  const frame = position();
  displayMeters(frame);
  $('head').style.left = percent(frame);
  $('clock').textContent =
    seconds(frame) + ' / ' + seconds(source.length) + '초';
}
function showRange(a = first, b = last, active = loop) {
  from.value = seconds(a);
  to.value = seconds(b);
  $('region').style.left = percent(a);
  $('region').style.width = (100 * (b - a)) / span + '%';
  $('region').hidden = !active || b <= left || a >= left + span;
  $('fit').disabled = first === 0 && last === source.length;
  repeat.setAttribute('aria-pressed', String(active));
  repeat.textContent = active ? '↻ 반복 켜짐' : '↻ 구간 반복';
}
function setupWave() {
  first = 0;
  last = source.length;
  loop = false;
  drag = null;
  $('selection').hidden = false;
  from.max = to.max = Math.ceil(source.duration * 1000) / 1000;
  // Cache coarse peaks once. At high zoom read the actual source samples.
  overview = new Float32Array(Math.ceil(source.length / 256));
  for (let c = 0; c < Math.min(2, source.numberOfChannels); c++) {
    const data = source.getChannelData(c);
    for (let i = 0; i < data.length; i++)
      overview[i >> 8] = Math.max(overview[i >> 8], Math.abs(data[i]));
  }
  setView(source.length, 0);
}
function drawWave() {
  const canvas = $('peaks'),
    ctx = canvas.getContext('2d');
  const step = span >= canvas.width * 256 ? 256 : 1;
  const channels =
    step === 256
      ? [overview]
      : Array.from({ length: Math.min(2, source.numberOfChannels) }, (_, i) =>
          source.getChannelData(i),
        );
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#83c9c1';
  for (let x = 0; x < canvas.width; x += 3) {
    const a = Math.floor((left + (x * span) / canvas.width) / step);
    const b = Math.ceil((left + ((x + 3) * span) / canvas.width) / step);
    let peak = 0;
    for (const ch of channels)
      for (let j = a; j < b; j++) peak = Math.max(peak, Math.abs(ch[j]));
    // Compress the display scale so low-level room tone stays visible.
    const h = Math.min(
      78,
      Math.max(1, (Math.log1p(peak * 1000) / Math.log(1001)) * 78),
    );
    ctx.fillRect(x, 80 - h, 2, 2 * h);
  }
}
function select(a, b, active, frame) {
  const resume = playing;
  pause();
  first = a;
  last = b;
  loop = active;
  cursor = Math.max(0, Math.min(source.length - 1, frame));
  buffering = false;
  showRange();
  updateHead();
  if (resume) {
    playing = true;
    play.textContent = 'Ⅱ 일시정지';
    pump();
  }
}
repeat.onclick = () => select(first, last, !loop, loop ? position() : first);
$('reset').onclick = () => {
  select(0, source.length, false, 0);
  setView(source.length, 0);
};
function changeRange() {
  const a = Math.round(from.valueAsNumber * source.sampleRate);
  const b = Math.min(
    source.length,
    Math.round(to.valueAsNumber * source.sampleRate),
  );
  if (!(a >= 0 && a < b && to.valueAsNumber <= Number(to.max))) {
    showRange();
    $('hint').textContent =
      '시작은 끝보다 작게, 끝은 음성 길이 이내로 입력하세요.';
    return;
  }
  $('hint').textContent = hint;
  select(a, b, true, a);
}
const hint = $('hint').textContent;
from.onchange = to.onchange = changeRange;
function fraction(x) {
  const rect = wave.getBoundingClientRect();
  return Math.min(1, Math.max(0, (x - rect.left) / rect.width));
}
const frameAt = (e) => left + Math.round(span * fraction(e.clientX));
// Keep the viewport fixed during selection. A second finger cancels the
// preview without changing the committed loop or playback position.
function cancelSelection() {
  if (!drag) return;
  drag = null;
  showRange();
}
wave.onpointerdown = (e) => {
  if (e.button !== 0 || !source) return;
  if (!e.isPrimary || drag) return cancelSelection();
  wave.setPointerCapture(e.pointerId);
  drag = { id: e.pointerId, anchor: frameAt(e), x: e.clientX };
};
wave.onpointermove = (e) => {
  if (drag?.id !== e.pointerId) return;
  const a = drag.anchor,
    b = frameAt(e);
  showRange(Math.min(a, b), Math.max(a, b), true);
};
wave.onpointerup = (e) => {
  if (drag?.id !== e.pointerId) return;
  const { anchor: a, x } = drag,
    b = frameAt(e);
  drag = null;
  if (Math.abs(e.clientX - x) < 3 || a === b)
    select(first, last, loop && b >= first && b < last, b);
  else select(Math.min(a, b), Math.max(a, b), true, Math.min(a, b));
};
wave.onpointercancel = wave.onlostpointercapture = (e) => {
  if (drag?.id === e.pointerId) cancelSelection();
};

let clockTimer;
function pause(reset = false) {
  captureTraining();
  cursor = reset ? (loop ? first : 0) : position();
  playing = false;
  clearInterval(clockTimer);
  clockTimer = null;
  for (const item of scheduled) {
    item.node.onended = null;
    item.node.stop();
  }
  scheduled.length = 0;
  play.textContent = '▶ 재생';
  updateHead();
}
// Decode selected PCM into bounded blocks. Short loops repeat inside the
// block, avoiding one browser callback per pass.
function pump() {
  if (!playing || context?.state !== 'running') return;
  if (!clockTimer) clockTimer = setInterval(updateHead, 60);
  const end = loop ? last : source.length;
  if (
    buffering &&
    !complete &&
    ready < Math.min(end, cursor + 4 * source.sampleRate)
  )
    return;
  buffering = false;
  while (cursor < ready && scheduled.length < 4) {
    const count =
      loop && ready >= last ? 24576 : Math.min(24576, ready - cursor);
    const buf = context.createBuffer(2, count, source.sampleRate);
    fill(buf, cursor, end, { loop, first, last, packetAt, packets, starts });
    const node = context.createBufferSource();
    node.buffer = buf;
    node.connect(context.destination);
    const start = Math.max(
      context.currentTime + 0.01,
      scheduled[scheduled.length - 1]?.end ?? 0,
    );
    const item = {
      node,
      frame: cursor,
      count, loop, first, last,
      start,
      end: start + count / source.sampleRate,
    };
    scheduled.push(item);
    cursor = loop
      ? first + ((cursor - first + count) % (last - first))
      : cursor + count;
    node.onended = () => {
      const i = scheduled.indexOf(item);
      if (i < 0) return;
      captureTraining();
      scheduled.splice(i, 1);
      pump();
    };
    node.start(start);
  }
  if (!scheduled.length && complete) pause(true);
  else if (!scheduled.length && cursor > 0) {
    buffering = true;
    status('선택한 위치까지 FX 처리 중…');
  }
}
play.onclick = async () => {
  if (playing) return pause();
  try {
    if (
      context &&
      context.state !== 'closed' &&
      contextRate !== source.sampleRate
    ) {
      context.onstatechange = null;
      context.close().catch(() => {});
      context = null;
    }
    if (!context || context.state === 'closed') {
      contextRate = source.sampleRate;
      try {
        context = new AudioContext({ sampleRate: source.sampleRate });
      } catch {
        context = new AudioContext();
      }
    }
    context.onstatechange = () => {
      if (context.state === 'running' && playing) pump();
    };
    playing = true;
    play.textContent = 'Ⅱ 일시정지';
    await context.resume();
    pump();
  } catch (e) {
    pause(true);
    status('재생 실패 · ' + e.message);
  }
};
function invalidate() {
  clearTimeout(timer);
  job?.terminate();
  job = null;
  pause(true);
  document.querySelectorAll('.engine-mode').forEach((el) => el.remove());
  snapshots = [];
  packets = [];
  starts = [];
  ready = 0;
  buffering = false;
  complete = false;
  play.disabled = true;
  save.removeAttribute('href');
  save.setAttribute('aria-disabled', 'true');
  if (url) URL.revokeObjectURL(url);
  url = null;
}
let training;
function endTraining() {
  if (!training) return;
  training.worker.terminate();
  training.plugin.values.slider4 = 0;
  training = null;
}
// Feed only source frames whose scheduled playback time has elapsed.
// Seeking or pausing does not accidentally learn the skipped audio.
function captureTraining() {
  const t = training;
  if (!t || t.stopping || !source || !context || context.state !== 'running') return;
  const rate = source.sampleRate, now = context.currentTime;
  const a = source.getChannelData(0);
  const b = source.numberOfChannels > 1 ? source.getChannelData(1) : a;
  for (const item of scheduled) {
    const start = Math.min(item.count, Math.max(0, Math.floor((t.started - item.start) * rate)));
    const from = Math.max(start, t.offsets.get(item) || 0);
    const until = Math.min(item.count, Math.max(0, Math.floor((now - item.start) * rate)));
    if (until <= from) continue;
    const l = new Float32Array(until-from), r = new Float32Array(until-from);
    for (let j=from;j<until;j++) {
      let k=item.frame+j;
      if (item.loop) k=item.first+((k-item.first)%(item.last-item.first));
      l[j-from]=a[k]||0; r[j-from]=b[k]||0;
    }
    t.offsets.set(item,until);
    t.samples += l.length;
    t.worker.postMessage({type:'audio',left:l,right:r},[l.buffer,r.buffer]);
  }
}
function stopTraining() {
  if (!training || training.stopping) return;
  captureTraining();
  training.stopping = true;
  status('학습 데이터 확정 중…');
  training.worker.postMessage({type:'stop'});
}
function train(plugin) {
  plugin.values.slider4 = 0;
  error('');
  if (!source) { error('먼저 음성 파일을 불러오세요.'); draw(); return; }
  const rate=source.sampleRate;
  try {
    const worker=new Worker('./learn-session.mjs?v=19',{type:'module'});
    training={worker,plugin,started:context?.currentTime||0,offsets:new WeakMap(),samples:0,stopping:false};
    plugin.values.slider4=1;
    const finish=({profile,error:reason})=>{
      if(training?.worker!==worker)return;
      const seconds=(training.samples/rate).toFixed(2);
      const resume=playing;
      endTraining();
      if(profile){
        plugin.profile=profile;
        plugin.learnedRange='재생 '+seconds+'초';
        if(!plugin.liveNoise)plugin.values.slider3=1;
      }else error(reason||'학습 실패 · 기존 프로파일 유지');
      draw();
      if(profile)render();
      else if(resume)pump();
    };
    worker.onmessage=({data})=>{
      if(training?.worker!==worker)return;
      if(data.progress){
        const {accepted,required,wait}=data.progress;
        status('학습 중 · 유효 소음 '+accepted+' / '+required+' 프레임 · STOP으로 완료');
        panels.get(plugin)?.meters({learning:1,learnwait:wait,'leftnr.candidateframes':accepted,'rightnr.candidateframes':accepted});
      }else finish(data);
    };
    worker.onerror=()=>finish({error:'학습 엔진 오류 · 기존 프로파일 유지'});
    worker.postMessage({type:'start',src:plugin.src,values:plugin.values,rate});
    status('LEARN 시작 · 재생한 구간만 학습 · STOP으로 완료');
    draw();
  }catch(e){endTraining();error(e.message);draw();}
}

$('bits').onchange = () => render();
function render(delay = 0) {
  if (training) return;
  const resume = playing;
  invalidate();
  if (!source) return;
  if (resume) {
    playing = true;
    play.textContent = 'Ⅱ 일시정지';
    play.disabled = false;
  }
  status('FX 처리 중…');
  timer = setTimeout(() => {
    try {
      const worker = (job = new Worker('./worker.js?v=18', { type: 'module' }));
      const total = source.length,
        rate = source.sampleRate;
      const bits = Number($('bits').value),
        frameBytes = bits / 4;
      let overload = false;
      let sent = 0,
        header;
      function send() {
        const end = Math.min(total, sent + 24576);
        const left = source.getChannelData(0).slice(sent, end);
        const right =
          source.numberOfChannels > 1
            ? source.getChannelData(1).slice(sent, end)
            : left;
        const init =
          sent === 0 ? { plugins, total, rate, bits, protocol: 2 } : null;
        sent = end;
        worker.postMessage(
          { left, right, init },
          left === right ? [left.buffer] : [left.buffer, right.buffer],
        );
      }
      function fail(message) {
        if (job !== worker) return;
        invalidate();
        status('렌더링 실패 · ' + message);
      }
      worker.onerror = (e) => fail(e.message || '처리 오류');
      worker.onmessage = ({
        data: { out, last, error, protocol, meters, modes, overflow },
      }) => {
        if (job !== worker) return;
        if (error) return fail(error);
        if (protocol !== 2)
          return fail('앱 버전이 일치하지 않습니다. 새로고침해 주세요.');
        if (modes) {
          let i = 0;
          plugins.forEach((plugin, index) => {
            if (plugin.off) return;
            const mode = modes[i++];
            if (mode === 'fast') return;
            const note = document.createElement('small');
            note.className = 'engine-mode';
            note.textContent =
              mode === 'mixed'
                ? '일부 수식만 호환 모드로 처리합니다.'
                : '호환 모드 · 이 플러그인은 렌더링이 오래 걸릴 수 있습니다.';
            $('chain').children[index]?.append(note);
          });
          return;
        }
        const progress = Math.floor((sent / total) * 100);
        if (!last) send();
        overload ||= overflow;
        if (!header) {
          header = out.slice(0, 44);
          const view = new DataView(header);
          if (view.getUint16(34, true) !== bits)
            return fail('새로고침 후 다시 시도하세요.');
          view.setUint32(4, 36 + total * frameBytes, true);
          view.setUint32(40, total * frameBytes, true);
        }
        if (out.byteLength > 44) {
          snapshots.push(meters);
          starts.push(ready);
          ready += (out.byteLength - 44) / frameBytes;
          packets.push(
            bits === 32 ? new Float32Array(out, 44) : new Uint8Array(out, 44),
          );
        }
        if (last && ready !== total) return fail('WAV 길이가 원본과 다릅니다.');
        if (packets.length) {
          play.disabled = false;
          if (!last)
            status(
              (buffering ? 'FX 처리 대기 중 · ' : '재생 가능 · ') +
                'WAV 준비 ' +
                progress +
                '%',
            );
        }
        complete = last;
        pump();
        if (!last) return;
        worker.terminate();
        job = null;
        url = URL.createObjectURL(
          new Blob([header, ...packets], { type: 'audio/wav' }),
        );
        save.href = url;
        save.setAttribute('aria-disabled', 'false');
        status(
          overload
            ? bits === 32
              ? '피크 초과 · WAV에는 보존되지만 재생 시 소리가 깨질 수 있습니다.'
              : '피크 초과 · 32비트 Float로 바꾸거나 FX 출력을 낮춰 주세요.'
            : plugins.some((p) => !p.off)
              ? 'FX 적용 완료'
              : '원본 재생 준비 완료',
        );
      };
      send();
    } catch (e) {
      invalidate();
      status('렌더링 실패 · ' + e.message);
    }
  }, delay);
}
$('audio').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = '';
  $('open').disabled = true;
  $('selection').hidden = true;
  loop = false;
  drag = null;
  overview = null;
  endTraining();
  for (const p of plugins) {
    delete p.profile;
    delete p.learnedRange;
  }
  source = null;
  draw();
  invalidate();
  error('');
  status('음성 읽는 중…');
  $('name').textContent = file.name;
  try {
    const bytes = await file.arrayBuffer();
    const rate = wavRate(bytes);
    let buffer = readWav(bytes);
    if (!buffer)
      try {
        buffer = await new OfflineAudioContext(2, 1, rate).decodeAudioData(
          bytes,
        );
      } catch (e) {
        if (rate === 48000) throw e;
        buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(
          await file.arrayBuffer(),
        );
        $('name').textContent += ' · 48 kHz 변환';
      }
    if (buffer.duration > 300) throw Error('5분 이하의 파일을 선택하세요.');
    if (buffer.numberOfChannels > 2)
      throw Error(
        '채널 손실 방지를 위해 모노 또는 스테레오 파일을 선택하세요.',
      );
    source = buffer;
    $('name').textContent += ' · ' + buffer.sampleRate + ' Hz';
    setupWave();
    save.download = file.name.replace(/\.[^.]+$/, '') + '-VOX.wav';
    render();
  } catch (e) {
    $('name').textContent = '선택한 파일 없음';
    status('파일을 열 수 없습니다. ' + e.message);
  } finally {
    if (source && source.sampleRate !== 48000) draw();
    $('open').disabled = false;
  }
};
$('fx').onchange = async (e) => {
  const files = Array.from(e.target.files);
  e.target.value = '';
  $('add').disabled = true;
  const errors = [],
    added = [];
  for (const file of files) {
    try {
      const src = await file.text();
      const { sliders, hasSerialize, supportsNoise, liveNoise } = compile(
        src,
        source?.sampleRate ?? 48000,
      );
      added.push({
        src,
        name: file.name,
        sliders,
        hasSerialize,
        supportsNoise,
        liveNoise,
        values: Object.fromEntries(sliders.map((s) => [s.key, s.value])),
        off: false,
      });
    } catch (e) {
      errors.push(file.name + ' · ' + e.message);
    }
  }
  $('add').disabled = false;
  error(errors.join(' / '));
  if (added.length) {
    plugins.push(...added);
    draw();
    render();
  }
};
function draw() {
  const root = $('chain');
  root.replaceChildren();
  if (!plugins.length) {
    const empty = document.createElement('p');
    empty.textContent = '추가된 플러그인 없음';
    root.append(empty);
  }
  plugins.forEach((plugin, index) => {
    const card = document.createElement('article'),
      row = document.createElement('div');
    row.className = 'row';
    const title = document.createElement('strong'),
      toggle = document.createElement('button'),
      remove = document.createElement('button');
    title.textContent = plugin.name;
    toggle.setAttribute('aria-label', plugin.name + ' 바이패스');
    remove.textContent = '삭제';
    remove.onclick = () => {
      plugins.splice(index, 1);
      draw();
      render();
    };
    row.append(title, toggle, remove);
    card.append(row);
    if (plugin.supportsNoise) {
      const note = document.createElement('p');
      note.textContent =
        training?.plugin === plugin
          ? '노이즈 학습 중'
          : plugin.profile
            ? '학습 완료 · ' +
              plugin.learnedRange +
              (plugin.values.slider3
                ? ' · HQ'
                : plugin.liveNoise
                  ? ' · Live'
                  : ' · Live에서는 적용 안 됨')
            : 'LEARN NR을 누르고 재생하세요. STOP LEARN으로 학습을 확정합니다.';
      card.append(note);
      if (plugin.profile) {
        const clear = document.createElement('button');
        clear.textContent = '학습 초기화';
        clear.disabled = !!training;
        clear.onclick = () => {
          delete plugin.profile;
          delete plugin.learnedRange;
          draw();
          render();
        };
        card.append(clear);
      }
    } else if (plugin.hasSerialize) {
      const note = document.createElement('small');
      note.textContent = '플러그인 내부 상태는 저장하거나 복원하지 않습니다.';
      card.append(note);
    }
    const controls = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = '슬라이더 조절';
    controls.append(summary);
    const inputs = new Map();
    let mode = plugin.values.slider3;
    function syncValues() {
      if (plugin.supportsNoise) {
        if (training?.plugin === plugin && !plugin.values.slider4) {
          stopTraining();
          return;
        }
        if (training?.plugin === plugin && mode !== plugin.values.slider3) {
          plugin.values.slider3 = mode;
          draw();
          return;
        }
        if (!training && plugin.values.slider4) {
          train(plugin);
          return;
        }
        if (mode !== plugin.values.slider3) {
          draw();
          render();
          return;
        }
      }
      for (const [key, { range, value }] of inputs) {
        range.value = plugin.values[key];
        value.textContent = plugin.values[key];
      }
      render(250);
    }
    let view;
    function fallback() {
      controls.open = true;
      summary.textContent = '기본 슬라이더 · 지원하지 않는 플러그인 화면';
    }
    try {
      view = panel(plugin, syncValues, fallback, source?.sampleRate ?? 48000);
    } catch {
      fallback();
    }
    if (view) {
      panels.set(plugin, view);
      card.append(view.canvas);
    } else panels.delete(plugin);
    if (!view && !controls.open) {
      controls.open = true;
      summary.hidden = true;
    }
    for (const s of plugin.sliders) {
      if (plugin.supportsNoise && s.key === 'slider4') continue;
      const label = document.createElement('label'),
        range = document.createElement('input'),
        value = document.createElement('output');
      label.textContent = s.name || s.key;
      value.textContent = plugin.values[s.key];
      Object.assign(range, {
        type: 'range',
        min: s.min,
        max: s.max,
        step: s.step || 'any',
        value: plugin.values[s.key],
      });
      range.oninput = () => {
        value.textContent = range.value;
        plugin.values[s.key] = range.valueAsNumber;
        syncValues();
        view?.redraw();
      };
      label.append(value, range);
      inputs.set(s.key, { range, value });
      controls.append(label);
    }
    if (inputs.size) card.append(controls);
    function sync() {
      if (view) view.canvas.classList.toggle('bypassed', plugin.off);
      toggle.textContent = plugin.off ? '바이패스 중' : 'FX 적용 중';
      toggle.setAttribute('aria-pressed', String(plugin.off));
      card
        .querySelectorAll('input')
        .forEach((input) => (input.disabled = plugin.off));
    }
    toggle.onclick = () => {
      plugin.off = !plugin.off;
      sync();
      render();
    };
    sync();
    if (training) {
      toggle.disabled = remove.disabled = true;
      controls.inert = true;
      if (view && training.plugin !== plugin) view.canvas.inert = true;
    }
    root.append(card);
  });
}
if ('serviceWorker' in navigator)
  navigator.serviceWorker
    .register('./sw.js', { updateViaCache: 'none' })
    .catch(() => {});
