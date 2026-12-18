import { panel } from './gfx.mjs?v=23';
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
import { wavRate, fill, readWav, copyOriginal } from './pcm.mjs?v=23';
import { compile } from './engine.mjs?v=23';
const $ = (id) => document.getElementById(id);
const play = $('play'),
  save = $('save');
let source, job, timer, url, context, contextRate;
const plugins = [];
const initialPanels = new WeakMap();
let idleWorker,
  idleTimer,
  loadingFX = false;
function releaseWorker() {
  clearTimeout(idleTimer);
  idleWorker?.terminate();
  idleWorker = null;
}
function renderWorker() {
  clearTimeout(idleTimer);
  const worker =
    idleWorker ?? new Worker('./worker.js?v=24', { type: 'module' });
  idleWorker = null;
  return worker;
}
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
function elapsedFrames(item, now) {
  return Math.min(
    item.count,
    Math.max(0, Math.floor((now - item.start) * source.sampleRate + 1e-6)),
  );
}
function position(now = context?.currentTime ?? 0) {
  if (!scheduled.length) return cursor;
  const item = scheduled.find((s) => s.end > now);
  if (!item) return cursor;
  const frame = item.frame + elapsedFrames(item, now);
  return loop
    ? first + ((frame - first) % (last - first))
    : Math.min(frame, source.length);
}
function updateHead() {
  if (!source) return;
  const frame = position();
  if (training) {
    collectPlayed();
    describeTake();
  } else displayMeters(frame);
  $('head').style.left = percent(frame);
  $('clock').textContent =
    seconds(frame) + ' / ' + seconds(source.length) + '초';
}
function showRange(a = first, b = last, active = loop) {
  from.value = seconds(a);
  to.value = seconds(b);
  $('region').style.left = percent(a);
  $('region').style.width = (100 * (b - a)) / span + '%';
  $('region').hidden =
    (!active && !training?.bound) || b <= left || a >= left + span;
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
function select(a, b, active, frame, explicit = false) {
  if (training?.stopping) return;
  const resume = playing;
  pause();
  first = a;
  last = b;
  if (training) training.bound = active;
  loop = active && (!training || explicit);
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
repeat.onclick = () =>
  select(first, last, !loop, loop ? position() : first, true);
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
    select(
      first,
      last,
      (loop || training?.bound) && b >= first && b < last,
      b,
      loop,
    );
  else select(Math.min(a, b), Math.max(a, b), true, Math.min(a, b));
};
wave.onpointercancel = wave.onlostpointercapture = (e) => {
  if (drag?.id === e.pointerId) cancelSelection();
};

let clockTimer;
function pause(reset = false) {
  const now = context?.currentTime ?? 0;
  collectPlayed(now);
  cursor = reset ? (loop || training?.bound ? first : 0) : position(now);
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
  const end = loop || training?.bound ? last : source.length;
  // Build a reserve before scheduling processed audio. Original learning
  // playback and fully buffered loop regions never wait for offline DSP.
  if (
    !scheduled.length &&
    !complete &&
    ready < Math.min(end, cursor + source.sampleRate * 0.75)
  ) {
    status('재생 버퍼 준비 중…');
    return;
  }
  if (
    buffering &&
    !complete &&
    ready < Math.min(end, cursor + 4 * source.sampleRate)
  )
    return;
  buffering = false;
  while (cursor < Math.min(ready, end) && scheduled.length < 4) {
    const count =
      loop && ready >= last
        ? 24576
        : Math.min(24576, ready - cursor, end - cursor);
    const buf = context.createBuffer(2, count, source.sampleRate);
    if (training)
      copyOriginal(
        [buf.getChannelData(0), buf.getChannelData(1)],
        source,
        cursor,
        loop ? first : 0,
        end,
      );
    else
      fill(buf, cursor, end, { loop, first, last, packetAt, packets, starts });
    const node = context.createBufferSource();
    node.buffer = buf;
    node.connect(context.destination);
    const previous = scheduled[scheduled.length - 1];
    // Keep adjacent buffers on one timeline, including callbacks that
    // arrive in the last 10 ms of a playing buffer.
    const start =
      previous && previous.end >= context.currentTime
        ? previous.end
        : context.currentTime + 0.015;
    const item = {
      node,
      frame: cursor,
      first: loop ? first : 0,
      limit: end,
      count,
      sent: 0,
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
      collectPlayed(Math.max(context.currentTime, item.end));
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
  if (play.disabled || loadingFX || !complete) return;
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
  clearTimeout(training.timeout);
  training.plugin.values.slider4 = 0;
  training = null;
  $('restore').disabled = $('baby').disabled = $('add').disabled = false;
  $('bits').disabled = false;
}
function describeTake() {
  const t = training;
  if (!t) return;
  const p = t.progress;
  const label = t.stopping
    ? '학습 확정 중'
    : playing
      ? '원음 학습 중'
      : '학습 일시정지';
  status(
    label +
      ' · 재생 ' +
      seconds(t.played) +
      '초 · 분석 ' +
      seconds(p?.frames ?? 0) +
      '초' +
      (p ? ' · 유효 ' + p.accepted + ' / ' + p.required + ' 프레임' : ''),
  );
}
// Queue source offsets rather than copies. At most one audio message is
// in flight. Played ranges are immutable across seeks and loop changes.
function dispatchTake() {
  const t = training;
  if (!t || t.busy) return;
  const span = t.queue[0];
  if (!span && !t.stopping) return;
  t.busy = true;
  t.watch();
  if (!span) {
    t.worker.postMessage({ type: 'stop' });
    return;
  }
  const n = Math.min(span.count, 8192);
  const left = new Float32Array(n),
    right = source.numberOfChannels === 1 ? left : new Float32Array(n);
  copyOriginal([left, right], source, span.start, span.first, span.end);
  span.count -= n;
  if (!span.count) t.queue.shift();
  else
    span.start =
      span.first + ((span.start - span.first + n) % (span.end - span.first));
  t.worker.postMessage(
    { type: 'audio', left, right },
    left === right ? [left.buffer] : [left.buffer, right.buffer],
  );
}
function collectPlayed(through = context?.currentTime ?? 0) {
  const t = training;
  if (!t || t.stopping || !context) return;
  for (const item of scheduled) {
    const played = elapsedFrames(item, through);
    if (played <= item.sent) continue;
    const start =
      item.first +
      ((item.frame - item.first + item.sent) % (item.limit - item.first));
    const count = played - item.sent;
    const prev = t.queue[t.queue.length - 1];
    if (
      prev &&
      prev.first === item.first &&
      prev.end === item.limit &&
      prev.first +
        ((prev.start - prev.first + prev.count) % (prev.end - prev.first)) ===
        start
    )
      prev.count += count;
    else t.queue.push({ start, count, first: item.first, end: item.limit });
    item.sent = played;
    t.played += count;
  }
  dispatchTake();
}
function stopLearning() {
  const t = training;
  if (!t || t.stopping) return;
  pause();
  t.stopping = true;
  play.disabled = true;
  panels.get(t.plugin).canvas.inert = true;
  describeTake();
  dispatchTake();
}
function train(plugin) {
  plugin.values.slider4 = 0;
  if (loadingFX) return;
  error('');
  if (!source) {
    error('먼저 음성을 불러오세요.');
    draw();
    return;
  }
  const start = position();
  invalidate();
  cursor = start >= source.length ? 0 : start;
  const rate = source.sampleRate;
  // Range selection normally enables looping. Learning starts with one
  // pass. Only an explicit repeat tap during this take can repeat audio.
  const bound = loop && cursor >= first && cursor < last;
  loop = false;
  showRange();
  let t;
  function finish(profile, reason) {
    if (t !== training) return;
    if (t) {
      t.stopping = true;
      pause();
    }
    endTraining();
    if (profile) {
      plugin.profile = profile;
      plugin.learnedRange = seconds(t.played) + '초';
      if (!plugin.liveNoise) plugin.values.slider3 = 1;
    } else
      error(
        '학습 실패 · ' +
          reason +
          (plugin.profile ? ' 기존 프로필을 유지합니다.' : ''),
      );
    draw();
    render();
  }
  try {
    const worker = new Worker('./learn.mjs?v=23', { type: 'module' });
    t = training = {
      worker,
      plugin,
      queue: [],
      busy: true,
      stopping: false,
      played: 0,
      bound,
      watch() {
        clearTimeout(t.timeout);
        t.timeout = setTimeout(
          () => finish(null, '분석 응답 시간 초과'),
          60000,
        );
      },
    };
    plugin.values.slider4 = 1;
    $('restore').disabled = $('baby').disabled = $('add').disabled = true;
    $('bits').disabled = true;
    ready = source.length;
    complete = true;
    play.disabled = false;
    worker.onmessage = ({ data }) => {
      if (training !== t) return;
      clearTimeout(t.timeout);
      if (data.type === 'error') return finish(null, data.error);
      if (data.type === 'done' && t.stopping) return finish(data.profile);
      if (data.type === 'progress') {
        t.progress = data;
        panels.get(plugin)?.meters(data.meters);
      } else if (data.type !== 'ready')
        return finish(null, '학습 엔진을 새로고침하세요.');
      t.busy = false;
      describeTake();
      dispatchTake();
    };
    worker.onmessageerror = worker.onerror = () =>
      finish(null, '학습 엔진을 실행할 수 없습니다.');
    t.watch();
    worker.postMessage({
      type: 'start',
      src: plugin.src,
      values: plugin.values,
      rate,
    });
    draw();
    play.onclick();
  } catch (e) {
    if (!t) {
      error(e.message);
      draw();
      render();
    } else finish(null, e.message);
  }
}
$('bits').onchange = () => render();
function render(delay = 0) {
  if (training) return;
  invalidate();
  if (!source) return;
  status('FX 처리 중…');
  timer = setTimeout(() => {
    try {
      const worker = (job = renderWorker());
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
      worker.onmessageerror = () => fail('렌더링 데이터를 읽을 수 없습니다.');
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
        if (overload && bits === 24)
          return fail(
            '24비트 범위를 초과했습니다. 32비트 Float를 선택하거나 FX 출력을 낮춰 주세요.',
          );
        if (last && ready !== total) return fail('WAV 길이가 원본과 다릅니다.');
        if (!last) {
          status('FX 처리 중… ' + progress + '%');
          return;
        }
        job = null;
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        idleWorker = worker;
        idleTimer = setTimeout(releaseWorker, 45000);
        url = URL.createObjectURL(
          new Blob([header, ...packets], { type: 'audio/wav' }),
        );
        complete = true;
        play.disabled = loadingFX;
        save.href = url;
        save.setAttribute('aria-disabled', 'false');
        status(
          overload
            ? '피크 초과 · WAV에는 보존되지만 재생 시 소리가 깨질 수 있습니다.'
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
  releaseWorker();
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
  return addPlugins(files);
};
const builtins = [
  ['baby', 'BABYONE', /^desc:BABY ONE\s*$/m],
  ['restore', 'BABYRESTORE', /^desc:BABY RESTORE\b/m],
];
for (const [id, name, description] of builtins) {
  $(id).onclick = () =>
    addPlugins([
      {
        name: name + '.jsfx',
        builtin: id,
        async text() {
          const response = await fetch('./plugins/' + name + '.jsfx?v=23');
          if (!response.ok) throw Error('내장 파일을 불러오지 못했습니다.');
          const src = await response.text();
          if (!description.test(src)) throw Error('내장 파일을 확인해 주세요.');
          return src;
        },
      },
    ]);
}
async function addPlugins(files) {
  if (!files.length || loadingFX || training) return;
  if (playing) pause();
  loadingFX = true;
  play.disabled = true;
  $('restore').disabled = $('baby').disabled = $('add').disabled = true;
  const errors = [],
    added = [];
  for (const file of files) {
    try {
      const src = await file.text();
      const engine = compile(src, source?.sampleRate ?? 48000);
      const { sliders, hasSerialize, supportsNoise, liveNoise } = engine;
      added.push({
        src,
        name: file.name,
        builtin: file.builtin,
        sliders,
        hasSerialize,
        supportsNoise,
        liveNoise,
        values: Object.fromEntries(sliders.map((s) => [s.key, s.value])),
        off: false,
      });
      initialPanels.set(added[added.length - 1], engine);
    } catch (e) {
      errors.push(file.name + ' · ' + e.message);
    }
  }
  $('restore').disabled = $('baby').disabled = $('add').disabled = false;
  loadingFX = false;
  play.disabled = !complete;
  error(errors.join(' / '));
  if (added.length) {
    plugins.push(...added);
    draw();
    render();
  }
}
function draw() {
  for (const [id] of builtins)
    $(id).hidden = plugins.some((p) => p.builtin === id);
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
          ? '원음 재생 · STOP LEARN으로 확정'
          : plugin.profile
            ? '학습 완료 · ' +
              plugin.learnedRange +
              (plugin.values.slider3
                ? ' · HQ'
                : plugin.liveNoise
                  ? ' · Live'
                  : ' · Live에서는 적용 안 됨')
            : '';
      if (note.textContent) card.append(note);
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
    const mode = plugin.values.slider3;
    function syncValues() {
      if (plugin.supportsNoise) {
        if (training?.plugin === plugin && !plugin.values.slider4) {
          stopLearning();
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
      const initial = initialPanels.get(plugin);
      initialPanels.delete(plugin);
      view = panel(
        plugin,
        syncValues,
        fallback,
        source?.sampleRate ?? 48000,
        initial,
      );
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
    if (plugin.builtin === 'baby') {
      const label = document.createElement('label'),
        range = document.createElement('input'),
        value = document.createElement('output');
      label.textContent = '저음 울림 줄이기';
      Object.assign(range, {
        type: 'range',
        min: 0,
        max: 6,
        step: 0.5,
        value: plugin.bassCut ?? 0,
      });
      const update = () => {
        value.textContent = plugin.bassCut
          ? '−' + plugin.bassCut + ' dB'
          : '끔';
      };
      range.oninput = () => {
        plugin.bassCut = range.valueAsNumber;
        update();
        render(250);
      };
      update();
      label.append(value, range);
      label.inert = !!training;
      card.append(label);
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
