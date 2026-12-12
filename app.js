import { compile } from './engine.mjs?v=5';
const $ = (id) => document.getElementById(id);
const play = $('play'),
  save = $('save');
let source, job, timer, url, context;
const plugins = [];
const status = (text) => ($('status').textContent = text);
const error = (text) => ($('error').textContent = text);
$('open').onclick = () => $('audio').click();
$('add').onclick = () => $('fx').click();

// Store only one copy of each PCM packet. Decode a small lookahead for playback.
let packets = [],
  cursor = 0,
  playing = false,
  complete = false;
const scheduled = [];
function pause(reset = false) {
  playing = false;
  const first = scheduled[0];
  if (first && !reset) {
    cursor = first.index;
    offset = Math.min(
      first.frames,
      first.offset +
        Math.max(
          0,
          Math.floor((context.currentTime - first.start) * source.sampleRate),
        ),
    );
  }
  for (const item of scheduled) {
    item.node.onended = null;
    item.node.stop();
  }
  scheduled.length = 0;
  if (reset) {
    cursor = 0;
    offset = 0;
  }
  play.textContent = '▶ 재생';
}
let offset = 0,
  buffering = false;
function pump() {
  if (!playing || context?.state !== 'running') return;
  // If DSP falls behind, rebuild a queue instead of playing isolated packets.
  if (buffering && !complete && packets.length - cursor < 8) return;
  buffering = false;
  while (cursor < packets.length && scheduled.length < 4) {
    const pcm = packets[cursor];
    const frames = pcm.byteLength / 6;
    if (offset >= frames) {
      cursor++;
      offset = 0;
      continue;
    }
    const buf = context.createBuffer(2, frames, source.sampleRate);
    for (let c = 0; c < 2; c++) {
      const samples = buf.getChannelData(c);
      for (let i = 0, j = c * 3; i < frames; i++, j += 6)
        samples[i] =
          ((pcm[j] << 8) | (pcm[j + 1] << 16) | (pcm[j + 2] << 24)) /
          2147483648;
    }
    const node = context.createBufferSource();
    node.buffer = buf;
    node.connect(context.destination);
    const start = Math.max(
      context.currentTime + 0.01,
      scheduled.at(-1)?.end ?? 0,
    );
    const item = {
      node,
      index: cursor++,
      frames,
      start,
      offset,
      end: start + (frames - offset) / source.sampleRate,
    };
    scheduled.push(item);
    node.onended = () => {
      const i = scheduled.indexOf(item);
      if (i < 0) return;
      scheduled.splice(i, 1);
      pump();
    };
    node.start(start, offset / source.sampleRate);
    offset = 0;
  }
  if (!scheduled.length && complete) pause(true);
  else if (!scheduled.length && cursor > 0) {
    buffering = true;
    status('FX 처리 대기 중 · 소리가 준비되면 이어서 재생합니다');
  }
}
play.onclick = async () => {
  if (playing) return pause();
  try {
    context ??= new AudioContext({ sampleRate: source.sampleRate });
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
  packets = [];
  buffering = false;
  complete = false;
  play.disabled = true;
  save.removeAttribute('href');
  save.setAttribute('aria-disabled', 'true');
  if (url) URL.revokeObjectURL(url);
  url = null;
}
function render(delay = 0) {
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
      const worker = (job = new Worker('./worker.js?v=5', { type: 'module' }));
      const total = source.length,
        rate = source.sampleRate;
      let sent = 0,
        header;
      function send() {
        const end = Math.min(total, sent + 24576);
        const left = source.getChannelData(0).slice(sent, end);
        const right =
          source.numberOfChannels > 1
            ? source.getChannelData(1).slice(sent, end)
            : left;
        const init = sent === 0 ? { plugins, total, rate, protocol: 2 } : null;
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
      worker.onmessage = ({ data: { out, last, error, protocol } }) => {
        if (job !== worker) return;
        if (error) return fail(error);
        if (protocol !== 2)
          return fail('앱 버전이 일치하지 않습니다. 새로고침해 주세요.');
        const progress = Math.floor((sent / total) * 100);
        if (!last) send();
        if (!header) {
          header = out.slice(0, 44);
          const view = new DataView(header);
          view.setUint32(4, 36 + total * 6, true);
          view.setUint32(40, total * 6, true);
        }
        if (out.byteLength > 44) packets.push(new Uint8Array(out, 44));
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
          plugins.some((p) => !p.off) ? 'FX 적용 완료' : '원본 재생 준비 완료',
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
  source = null;
  invalidate();
  error('');
  status('음성 읽는 중…');
  $('name').textContent = file.name;
  try {
    const decoder = new OfflineAudioContext(2, 1, 48000);
    const buffer = await decoder.decodeAudioData(await file.arrayBuffer());
    if (buffer.duration > 300) throw Error('5분 이하의 파일을 선택하세요.');
    source = buffer;
    save.download = file.name.replace(/\.[^.]+$/, '') + '-VOX.wav';
    render();
  } catch (e) {
    $('name').textContent = '선택한 파일 없음';
    status('파일을 열 수 없습니다. ' + e.message);
  } finally {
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
      const { sliders } = compile(src, 48000);
      added.push({
        src,
        name: file.name,
        sliders,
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
    for (const s of plugin.sliders) {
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
        render(250);
      };
      label.append(value, range);
      card.append(label);
    }
    function sync() {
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
    root.append(card);
  });
}
if ('serviceWorker' in navigator)
  navigator.serviceWorker
    .register('./sw.js', { updateViaCache: 'none' })
    .catch(() => {});
