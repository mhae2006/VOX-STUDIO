import { compile } from './engine.mjs';
const $ = (id) => document.getElementById(id);
const player = $('player'),
  play = $('play'),
  save = $('save');
let source, job, timer, url;
const plugins = [];
const status = (text) => ($('status').textContent = text);
const error = (text) => ($('error').textContent = text);
$('open').onclick = () => $('audio').click();
$('add').onclick = () => $('fx').click();

// Invalidate playback and download together whenever the signal changes.
function invalidate() {
  clearTimeout(timer);
  job?.terminate();
  job = null;
  player.pause();
  play.disabled = true;
  save.removeAttribute('href');
  save.setAttribute('aria-disabled', 'true');
  if (url) {
    player.removeAttribute('src');
    player.load();
    URL.revokeObjectURL(url);
    url = null;
  }
}
function render(delay = 0) {
  invalidate();
  if (!source) return;
  status('렌더링 중…');
  timer = setTimeout(() => {
    try {
      const worker = new Worker('./worker.js', { type: 'module' });
      job = worker;
      function finish({ out, error }) {
        if (job !== worker) return;
        worker.terminate();
        job = null;
        if (error) return status('렌더링 실패 · ' + error);
        url = URL.createObjectURL(new Blob([out], { type: 'audio/wav' }));
        player.src = url;
        play.disabled = false;
        save.href = url;
        save.setAttribute('aria-disabled', 'false');
        status(
          plugins.some((p) => !p.off) ? 'FX 적용 완료' : '원본 재생 준비 완료',
        );
      }
      worker.onmessage = (e) => finish(e.data);
      worker.onerror = (e) => finish({ error: e.message || '처리 오류' });
      const left = source.getChannelData(0).slice();
      const right =
        source.numberOfChannels > 1 ? source.getChannelData(1).slice() : left;
      worker.postMessage(
        { left, right, rate: source.sampleRate, plugins },
        left === right ? [left.buffer] : [left.buffer, right.buffer],
      );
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
play.onclick = async () => {
  if (!player.paused) {
    player.pause();
    return;
  }
  try {
    await player.play();
  } catch (e) {
    if (e.name !== 'AbortError') status('재생 실패 · ' + e.message);
  }
};
player.onplay = () => (play.textContent = 'Ⅱ 일시정지');
player.onpause = () => (play.textContent = '▶ 재생');
player.onended = () => (play.textContent = '▶ 재생');
if ('serviceWorker' in navigator)
  navigator.serviceWorker.register('./sw.js').catch(() => {});
