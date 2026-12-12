export function clip(t, rate) {
  const n = t.l.length,
    start = Math.max(0, Math.min(n - 1, Math.round((t.trimStart || 0) * rate))),
    end = Math.max(
      start + 1,
      Math.min(n, Math.round((t.trimEnd ?? n / rate) * rate)),
    );
  if (!start && end === n && !t.fadeIn && !t.fadeOut) return t;
  let l = t.l.slice(start, end),
    r = t.r.slice(start, end);
  let fi = Math.max(0, Math.round((t.fadeIn || 0) * rate)),
    fo = Math.max(0, Math.round((t.fadeOut || 0) * rate));
  for (let i = 0; i < l.length; i++) {
    let g = Math.min(1, fi ? i / fi : 1, fo ? (l.length - 1 - i) / fo : 1);
    l[i] *= g;
    r[i] *= g;
  }
  return { ...t, l, r };
}
export function validateProject(p) {
  if (
    p?.buses !== undefined &&
    (!Array.isArray(p.buses) ||
      p.buses.length !== 2 ||
      p.buses.some((b) => !Array.isArray(b?.fx)))
  )
    throw Error('버스 형식 오류');
  if (
    p?.version !== 1 ||
    !Array.isArray(p.tracks) ||
    !Array.isArray(p.master) ||
    p.tracks.length > 32
  )
    throw Error('지원하지 않는 프로젝트');
  for (const t of p.tracks) {
    if (
      !Array.isArray(t.channels) ||
      t.channels.length < 1 ||
      t.channels.length > 2 ||
      !Number.isInteger(t.rate) ||
      t.rate < 8000 ||
      t.rate > 192000 ||
      !Array.isArray(t.fx)
    )
      throw Error('잘못된 트랙');
  }
  return p;
}
