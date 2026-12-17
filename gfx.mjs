import { compile } from './engine.mjs?v=23';

// Only the interpreter invokes these canvas operations. Audio state lives
// in the worker, so display code cannot directly modify its sample buffers.
function canvasAPI(ctx, env) {
  let height = 14;
  ctx.textBaseline = 'top';
  ctx.font = '14px sans-serif';
  function path(draw, fill = false) {
    ctx.beginPath();
    draw();
    fill ? ctx.fill() : ctx.stroke();
    return 0;
  }
  return {
    gfx_set(r, g, b, a = 1) {
      ctx.fillStyle = ctx.strokeStyle =
        'rgba(' + [r * 255, g * 255, b * 255, a].join(',') + ')';
      return 0;
    },
    gfx_rect(x, y, w, h, fill = 1) {
      fill ? ctx.fillRect(x, y, w, h) : ctx.strokeRect(x, y, w, h);
      return 0;
    },
    gfx_line(x, y, u, v) {
      return path(() => {
        ctx.moveTo(x, y);
        ctx.lineTo(u, v);
      });
    },
    gfx_circle(x, y, r, fill = 0) {
      return path(() => ctx.arc(x, y, r, 0, Math.PI * 2), fill);
    },
    gfx_arc(x, y, r, a, b) {
      return path(() => ctx.arc(x, y, r, a - Math.PI / 2, b - Math.PI / 2));
    },
    gfx_setfont(slot, name, size, flags) {
      height = Math.min(256, Math.max(1, size || 14));
      const font = /^[\w -]+$/.test(name) ? name : 'sans-serif';
      ctx.font =
        (flags === 98 ? 'bold ' : '') + height + 'px ' + font + ',sans-serif';
      return slot;
    },
    gfx_drawstr(s) {
      ctx.fillText(String(s), env.gfx_x, env.gfx_y);
      env.gfx_x += ctx.measureText(String(s)).width;
      return 0;
    },
    gfx_printf(format, ...args) {
      return this.gfx_drawstr(this.sprintf(format, ...args));
    },
    gfx_measurestr(s) {
      return [ctx.measureText(String(s)).width, height];
    },
    sprintf(fmt, ...values) {
      let i = 0;
      return String(fmt)
        .replace(/%%|%([+]?)(?:\.(\d+))?([fds])/g, (m, sign, n, type) => {
          if (m === '%%') return '%';
          const x = values[i++];
          if (type === 's') return String(x);
          return (
            (sign && x >= 0 ? '+' : '') +
            (type === 'd'
              ? Math.trunc(x)
              : Number(x).toFixed(Math.min(12, Number(n ?? 6))))
          );
        })
        .slice(0, 4096);
    },
    time_precise: () => performance.now() / 1000,
  };
}
export function panel(plugin, changed, fallback, rate = 48000, initial) {
  const match = /^@gfx(?:[ \t]+(\d+)[ \t]+(\d+))?/m.exec(plugin.src);
  if (!match) return null;
  const w = Math.min(1600, Number(match[1]) || 480),
    h = Math.min(1200, Number(match[2]) || 270);
  const canvas = document.createElement('canvas');
  canvas.width = w * 2;
  canvas.height = h * 2;
  canvas.className = 'plugin-ui';
  canvas.setAttribute('aria-label', plugin.name + ' JSFX');
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  const engine = initial ?? compile(plugin.src, rate, false, plugin.values);
  const paint = engine.graphics((env) => canvasAPI(ctx, env));
  const input = { gfx_w: w, gfx_h: h, mouse_x: -1, mouse_y: -1, mouse_cap: 0 };
  let pointer = null,
    failed = false,
    lastMeters = null;
  function redraw(meters = lastMeters) {
    if (failed) return;
    lastMeters = meters;
    try {
      ctx.clearRect(0, 0, w, h);
      const next = paint(
        { ...input, gfx_x: 0, gfx_y: 0 },
        plugin.values,
        plugin.supportsNoise
          ? {
              ...meters,
              profilelocked: Number(!!plugin.profile),
              profilesrate: plugin.profile?.profilesrate ?? rate,
              ...(plugin.liveNoise
                ? {
                    learning: plugin.values.slider4,
                    mode: plugin.values.slider3,
                  }
                : {}),
            }
          : meters,
      );
      if (
        pointer !== null &&
        !plugin.off &&
        Object.keys(next).some((k) => next[k] !== plugin.values[k])
      ) {
        // During a take, only accept the plug-in's own stop gesture.
        if (plugin.supportsNoise && plugin.values.slider4) {
          if (next.slider4) return;
          plugin.values.slider4 = 0;
          changed();
          return;
        }
        Object.assign(plugin.values, next);
        for (const [key, v] of Object.entries(next)) engine.set(key, v);
        changed();
      }
    } catch (e) {
      failed = true;
      canvas.hidden = true;
      fallback();
    }
  }
  function event(e, down) {
    const rect = canvas.getBoundingClientRect();
    input.mouse_x = ((e.clientX - rect.left) * w) / rect.width;
    input.mouse_y = ((e.clientY - rect.top) * h) / rect.height;
    input.mouse_cap = down ? 1 : 0;
    redraw();
  }
  canvas.onpointerdown = (e) => {
    if (plugin.off || pointer !== null || e.button !== 0) return;
    pointer = e.pointerId;
    canvas.setPointerCapture(pointer);
    event(e, true);
  };
  canvas.onpointermove = (e) => {
    if (e.pointerId === pointer) event(e, true);
  };
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      (e) => {
        if (e.pointerId !== pointer) return;
        event(e, false);
        pointer = null;
      };
  redraw();
  return {
    canvas,
    redraw,
    meters(data) {
      if ((data ?? null) !== lastMeters && pointer === null)
        redraw(data ?? null);
    },
  };
}
