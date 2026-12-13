// Experimental EEL subset; bounded interpreter with optional worker specialization.
export function compile(source, rate = 48000, fast = false) {
  const env = Object.assign(Object.create(null), {
    srate: rate,
    $pi: Math.PI,
    $e: Math.E,
    pi: Math.PI,
  });
  const low = fast ? new Float64Array(131072) : null;
  const pages = new Map(),
    mem = {
      get(i) {
        if (low && i < 131072) return low[i];
        return pages.get(i >>> 12)?.[i & 4095] ?? 0;
      },
      set(i, v) {
        if (low && i < 131072) {
          low[i] = v;
          return;
        }
        let k = i >>> 12,
          p = pages.get(k);
        if (!p) {
          p = new Float64Array(4096);
          pages.set(k, p);
        }
        p[i & 4095] = v;
      },
    },
    defs = new Map(),
    sliders = [],
    aliases = {};
  let budget = 0,
    frame = null,
    depth = 0;
  source = source
    .replace(/\r/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  if (/^\s*(import|filename\d*:)/m.test(source))
    throw Error('외부 파일 미지원');
  for (const line of source.split('\n').filter((x) => /^slider\d+:/.test(x))) {
    const m =
      /^slider(\d+):\s*(?:(\w+)=)?\s*([-+\d.eE]+)<([-+\d.eE]+),([-+\d.eE]+),([-+\d.eE]+)(?:\{[^}]*\})?>\s*(.*)$/.exec(
        line,
      );
    if (!m) throw Error('Unsupported slider: ' + line);
    let key = 'slider' + m[1];
    if (m[2]) aliases[m[2].toLowerCase()] = key;
    env[key] = +m[3];
    sliders.push({
      key,
      value: +m[3],
      min: +m[4],
      max: +m[5],
      step: +m[6],
      name: m[7],
    });
  }
  const sections = {};
  for (const m of source.matchAll(
    /^@(\w+)[^\n]*\n([\s\S]*?)(?=^@\w+|(?![\s\S]))/gm,
  ))
    sections[m[1]] = m[2];
  // @serialize runs on project save/restore, never during offline rendering.
  // Leave its host-only file_* calls out of both DSP execution paths.
  const hasSerialize = Object.hasOwn(sections, 'serialize');
  // Only recognize the stereo NR layout. Never execute file operations.
  const fields = [
    'profilelocked',
    'leftnr.frames',
    'rightnr.frames',
    'leftnr.autoframes',
    'rightnr.autoframes',
    'profilesrate',
  ];
  const banks = ['nl', 'nnr'];
  const layout = [
    ...fields.map((k) => 'file_var(0,' + k + ');'),
    ...banks.map((k) => 'file_mem(0,' + k + ',n);'),
  ].join('');
  const supportsNoise =
    hasSerialize &&
    sections.serialize.toLowerCase().replace(/\s/g, '') === layout &&
    /^slider4:.*learn noise/im.test(source);
  function checkBanks() {
    if (
      !supportsNoise ||
      env.n !== 2048 ||
      banks.some(
        (k) => !Number.isInteger(env[k]) || env[k] < 0 || env[k] > 129024,
      )
    )
      throw Error('지원하지 않는 노이즈 프로필');
  }
  delete sections.serialize;
  if (!sections.sample) throw Error('@sample required');
  for (const k of Object.keys(sections))
    if (!['init', 'slider', 'block', 'sample', 'gfx'].includes(k))
      throw Error('Unsupported section ' + k);
  const fn = {
    // Offline DSP keeps slider assignments but has no DAW automation lane.
    sliderchange: () => 0,
    slider_automate: () => 0,
    abs: Math.abs,
    min: Math.min,
    max: Math.max,
    sqrt: Math.sqrt,
    pow: Math.pow,
    exp: Math.exp,
    log: Math.log,
    log10: Math.log10,
    sin: Math.sin,
    cos: Math.cos,
    tan: Math.tan,
    atan: Math.atan,
    atan2: Math.atan2,
    tanh: Math.tanh,
    floor: Math.floor,
    ceil: Math.ceil,
    sign: Math.sign,
    asin: Math.asin,
    acos: Math.acos,
    sinh: Math.sinh,
    cosh: Math.cosh,
    exp2: (x) => 2 ** x,
    log2: Math.log2,
  };
  function get(x) {
    return frame?.keys.has(x)
      ? (frame.values[x] ?? 0)
      : frame?.instances.has(x)
        ? (env[frame.prefix + x] ?? 0)
        : (env[x] ?? 0);
  }
  function put(x, v) {
    if (frame?.keys.has(x)) frame.values[x] = v;
    else env[frame?.instances.has(x) ? frame.prefix + x : x] = v;
    return v;
  }
  // An FFT plan is reusable for every window of the same length.
  const fftScratch = new Map();
  function planFFT(n) {
    const cos = new Float64Array(n / 2),
      sin = new Float64Array(n / 2);
    for (let j = 0; j < n / 2; j++) {
      const angle = (2 * Math.PI * j) / n;
      cos[j] = Math.cos(angle);
      sin[j] = Math.sin(angle);
    }
    const swap = [];
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) swap.push(2 * i, 2 * j);
    }
    return {
      a: new Float64Array(2 * n),
      cos,
      sin,
      swap: Uint16Array.from(swap),
    };
  }
  function fft(base, n, inverse) {
    if (
      !Number.isInteger(base) ||
      !Number.isInteger(n) ||
      n < 2 ||
      n > 32768 ||
      n & (n - 1) ||
      base < 0 ||
      base + 2 * n > 8388608
    )
      throw Error('FFT bounds');
    if (!fftScratch.has(n)) fftScratch.set(n, planFFT(n));
    const { a, cos, sin, swap } = fftScratch.get(n);
    for (let i = 0; i < 2 * n; i++) a[i] = mem.get(base + i) || 0;
    for (let i = 0; i < swap.length; i += 2) {
      const x = swap[i],
        y = swap[i + 1];
      const re = a[x],
        im = a[x + 1];
      a[x] = a[y];
      a[x + 1] = a[y + 1];
      a[y] = re;
      a[y + 1] = im;
    }
    for (let len = 2; len <= n; len *= 2) {
      const stride = n / len;
      for (let j = 0; j < len / 2; j++) {
        const c = cos[j * stride],
          s = inverse ? sin[j * stride] : -sin[j * stride];
        for (let i = j; i < n; i += len) {
          let k = i + len / 2,
            r = a[2 * k] * c - a[2 * k + 1] * s,
            m = a[2 * k] * s + a[2 * k + 1] * c;
          a[2 * k] = a[2 * i] - r;
          a[2 * k + 1] = a[2 * i + 1] - m;
          a[2 * i] += r;
          a[2 * i + 1] += m;
        }
      }
    }
    for (let i = 0; i < 2 * n; i++) mem.set(base + i, a[i]);
    return 0;
  }
  Object.assign(fn, {
    memcpy: (dst, src, n) => {
      dst = Math.trunc(dst);
      src = Math.trunc(src);
      n = Math.trunc(n);
      if (
        ![dst, src, n].every(Number.isFinite) ||
        Math.min(dst, src, n) < 0 ||
        Math.max(dst, src) + n > 8388608
      )
        throw Error('Memory bounds');
      if (dst > src && dst < src + n) {
        for (let i = n - 1; i >= 0; i--) {
          tick();
          mem.set(dst + i, mem.get(src + i) ?? 0);
        }
      } else
        for (let i = 0; i < n; i++) {
          tick();
          mem.set(dst + i, mem.get(src + i) ?? 0);
        }
      return dst;
    },
    fft: (b, n) => fft(b, n, false),
    ifft: (b, n) => fft(b, n, true),
    fft_permute: () => 0,
    fft_ipermute: () => 0,
    memset: (b, v, n) => {
      b = Math.trunc(b);
      n = Math.trunc(n);
      if (
        !Number.isFinite(b) ||
        !Number.isFinite(n) ||
        b < 0 ||
        n < 0 ||
        b + n > 8388608
      )
        throw Error('Memory bounds');
      for (let i = 0; i < n; i++) {
        tick();
        mem.set(b + i, v);
      }
      return b;
    },
  });
  const val = (f) => f();
  const truth = (x) => Math.abs(x) >= 1e-5;
  const tick = () => {
    if (--budget < 0) throw Error('DSP operation limit');
  };
  // Specialize the already validated sample expression. Plugin identifiers only
  // index Maps. Generated code uses numeric slots and fixed operator templates.
  function specialize(statements) {
    const slow = [];

    const slots = new Map(),
      calls = new Map(),
      bodies = [],
      builtins = [],
      pending = new Set();
    let nextFunction = 0;
    const variable = (name) => {
      if (!slots.has(name)) slots.set(name, slots.size);
      return 'v[' + slots.get(name) + ']';
    };
    const value = (code) => ({ code });
    const argsOf = (a) => a.map((x) => x.code).join(',');
    function scope(def, prefix = '') {
      const locals = new Map();
      if (def) for (const k of def.keys) locals.set(k, 'p' + locals.size);
      return {
        number: (n) => ({ code: String(Number(n)), simple: true }),
        seq: (a) =>
          value(
            a.length ? '(' + 'cost(' + a.length + '),' + argsOf(a) + ')' : '0',
          ),
        unary(op, x) {
          return value(
            op === '!'
              ? '(+!truth(' + x.code + '))'
              : op === '-'
                ? '(-(' + x.code + '))'
                : x.code,
          );
        },
        conditional: (c, y, z) =>
          value('(truth(' + c.code + ')?' + y.code + ':' + z.code + ')'),
        ref(name, index) {
          const base =
            locals.get(name) ??
            variable(def?.instances.has(name) ? prefix + name : name);
          if (!index)
            return {
              code: base,
              simple: true,
              assign: (op, y) =>
                op === '='
                  ? '(' + base + '=' + y + ')'
                  : '(tmp=' + y + ',' + base + op + 'tmp)',
            };
          const addr = base + '+' + index.code;
          return {
            code: 'read(' + addr + ')',
            assign: (op, y) => {
              // Match the interpreter: RHS first, then read address, then
              // write address. Only a literal or bare variable can skip re-evaluation.
              const mode = ['=', '+=', '-=', '*=', '/='].indexOf(op);
              if (index.simple)
                return 'store(' + y + ',' + addr + ',' + mode + ')';
              if (addr.length > 8192) throw Error('Interpreter required');
              return (
                'write(' + y + ',read(' + addr + '),' + addr + ',' + mode + ')'
              );
            },
          };
        },
        binary(op, a, b) {
          const x = a.code,
            y = b.code;
          if (['=', '+=', '-=', '*=', '/='].includes(op))
            return value(a.assign(op, y));
          if (op === '&') return value('(' + x + '&' + y + ')');
          if (op === '^') return value('Math.pow(' + x + ',' + y + ')');
          if (op === '==' || op === '!=')
            return value(
              '(' +
                (op === '==' ? '+!' : '+') +
                'truth(' +
                x +
                '-(' +
                y +
                ')))',
            );
          if (op === '&&' || op === '||')
            return value('+(truth(' + x + ')' + op + 'truth(' + y + '))');
          if (['+', '-', '*', '/', '%'].includes(op))
            return value('(' + x + op + '(' + y + '))');
          if (['===', '!==', '<', '>', '<=', '>='].includes(op))
            return value('(+(' + x + op + y + '))');
          throw Error('Interpreter required');
        },
        call(x, a) {
          if (x === 'while')
            return value(
              '(()=>{let r;do{tick();r=' +
                a[0].code +
                '}while(truth(r));return r})()',
            );
          if (x === 'loop')
            return value(
              '(()=>{let r=0,n=Math.max(0,Math.floor(' +
                a[0].code +
                '));while(n--){tick();r=' +
                a[1].code +
                '}return r})()',
            );
          if (Object.hasOwn(fn, x)) {
            if (!builtins.includes(fn[x])) builtins.push(fn[x]);
            return value('f' + builtins.indexOf(fn[x]) + '(' + argsOf(a) + ')');
          }
          const dot = x.lastIndexOf('.'),
            name = x.slice(dot + 1),
            d = defs.get(name);
          const ns = dot < 0 ? prefix : x.slice(0, dot + 1);
          const key = ns + name;
          if (pending.has(key))
            throw Error('Recursive function requires interpreter');
          if (!calls.has(key)) {
            pending.add(key);
            if (
              nextFunction >= 256 ||
              new Set(d.params).size !== d.params.length ||
              pending.size > 128
            )
              throw Error('Interpreter required');
            const id = nextFunction++;
            calls.set(key, id);
            const inner = scope(d, ns);
            const body = parse(d.source, inner).code;
            pending.delete(key);
            const params = d.params.map((_, i) => 'p' + i + '=0').join(',');
            let init = 'let tmp;';
            for (let i = d.params.length; i < d.keys.size; i++)
              init += 'let p' + i + '=0;';
            bodies.push(
              'function g' +
                id +
                '(' +
                params +
                '){' +
                init +
                'return ' +
                body +
                '}',
            );
          }
          return value('g' + calls.get(key) + '(' + argsOf(a) + ')');
        },
      };
    }
    // Reuse the validated interpreter's statement boundaries. If a statement
    // cannot be emitted, retain its original closure and continue compiling.
    // The env accessors below keep both paths on the same numeric slots.
    const root = scope();
    const fallback = {
      statements,
      recover(statement) {
        for (const key of pending) calls.delete(key);
        pending.clear();
        // Do not recycle function IDs after discarding nested definitions.
        slow.push(statement.run);
        return value('slow[' + (slow.length - 1) + ']()');
      },
    };
    const expr = parse(sections.sample, root, false, fallback).code;
    if (slow.length && slow.length === statements.length) return null;
    const leftSlot = variable('spl0'),
      rightSlot = variable('spl1');

    const vars = new Float64Array(slots.size);

    const cost = (n) => {
      if ((budget -= n) < 0) throw Error('DSP operation limit');
    };
    const helpers = `
      "use strict";
      function address(x){
        const i=Math.trunc(x+.00001);if(!(i>=0&&i<8388608))throw Error('Memory bounds');return i
      }
      function read(x){
        const i=(x+.00001)|0;return x>=0&&x<131071?low[i]:mem.get(address(x))
      }
      function store(y,x,op){
        const i=x>=0&&x<131071?(x+.00001)|0:address(x)
        const a=i<131072?low[i]:mem.get(i)
        const r=op===0?y:op===1?a+y:op===2?a-y:op===3?a*y:a/y
        if(i<131072)low[i]=r
        else mem.set(i,r)
        return r
      }
      function write(y,a,x,op){
        const i=x>=0&&x<131071?(x+.00001)|0:address(x)
        const r=op===0?y:op===1?a+y:op===2?a-y:op===3?a*y:a/y
        if(i<131072)low[i]=r
        else mem.set(i,r)
        return r
      }
    `;
    const build = new Function(
      'v',
      'mem',
      'low',
      'cost',
      'truth',
      'tick',
      'slow',
      ...builtins.map((_, i) => 'f' + i),
      helpers +
        bodies.join('\n') +
        ';function sample(){let tmp;return ' +
        expr +
        '}' +
        'return {sample,process(left,right,n,reset){for(let i=0;i<n;i++){' +
        leftSlot +
        '=left[i];' +
        rightSlot +
        '=right[i];reset();sample();' +
        'left[i]=' +
        leftSlot +
        ';right[i]=' +
        rightSlot +
        ';' +
        'if(!Number.isFinite(left[i])||!Number.isFinite(right[i]))throw Error("Non-finite DSP");}}}',
    );
    const accelerated = build(
      vars,
      mem,
      low,
      cost,
      truth,
      tick,
      slow,
      ...builtins,
    );
    for (const [name, i] of slots) {
      vars[i] = env[name] ?? 0;
      Object.defineProperty(env, name, {
        get: () => vars[i],
        set: (x) => {
          vars[i] = x;
        },
      });
    }
    return { ...accelerated, slow: slow.length };
  }
  function parse(s, emit, graphics = false, plan = null) {
    let t = [],
      re =
        /\s*(?:(\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|([a-z_$][\w.$]*)|(===|!==|==|!=|<=|>=|&&|\|\||\+=|-=|\*=|\/=|[=+\-*/%^(),;?:!<>\[\]]))/iy,
      p = 0;
    while (s.slice(p).trim()) {
      if (graphics) {
        const match = /^\s*("(?:[^"\\]|\\.)*"|'[^']{1,4}'|#\w+|&(?!&))/.exec(
          s.slice(p),
        );
        if (match) {
          const token = match[1];
          if (token.startsWith('"')) t.push({ text: JSON.parse(token) });
          else if (token.startsWith("'"))
            t.push(
              [...token.slice(1, -1)].reduce(
                (v, c) => v * 256 + c.charCodeAt(0),
                0,
              ),
            );
          else t.push(token.toLowerCase());
          p += match[0].length;
          continue;
        }
      }
      re.lastIndex = p;
      let m = re.exec(s);
      if (!m) throw Error('Unsupported syntax: ' + s.slice(p, p + 30));
      t.push(m[1] ? Number(m[1]) : (m[2] || m[3]).toLowerCase());
      p = re.lastIndex;
    }
    let i = 0;
    const take = (x) => {
      if (t[i] === x) {
        i++;
        return true;
      }
      return false;
    };
    const need = (x) => {
      if (!take(x)) throw Error('Expected ' + x + ' near ' + t[i]);
    };
    function seq(end) {
      let a = [];
      while (i < t.length && t[i] !== end) {
        if (take(';')) continue;
        if (plan && end === undefined) {
          if (emit) {
            const statement = plan.statements[a.length];
            try {
              a.push(expr(0));
            } catch (e) {
              if (
                ![
                  'Recursive function requires interpreter',
                  'Interpreter required',
                ].includes(e.message)
              )
                throw e;
              i = statement.end;
              a.push(plan.recover(statement));
            }
          } else {
            const run = expr(0);
            plan.statements.push({ run, end: i });
            a.push(run);
          }
        } else a.push(expr(0));
        if (t[i] !== end && i < t.length) need(';');
      }
      if (emit) return emit.seq(a);
      return () => {
        let r = 0;
        for (const f of a) {
          tick();
          r = f();
        }
        return r;
      };
    }
    function atom() {
      let x = t[i++];
      if (graphics && typeof x === 'object') return () => x.text;
      if (typeof x === 'number') return emit ? emit.number(x) : () => x;
      if (x === '(') {
        let f = seq(')');
        need(')');
        return f;
      }
      if (['-', '+', '!'].includes(x)) {
        let f = atom();
        if (emit) return emit.unary(x, f);
        return () => (x === '-' ? -f() : x === '!' ? +!truth(f()) : f());
      }
      if (typeof x !== 'string' || !/^[$#a-z_]/.test(x))
        throw Error('Expected expression');
      if (take('(')) {
        let a = [];
        if (!take(')')) {
          do {
            if (
              (x === 'loop' && a.length === 1) ||
              (x === 'while' && a.length === 0)
            ) {
              a.push(seq(')'));
              break;
            }
            a.push(expr(0));
          } while (take(','));
          need(')');
        }
        if (graphics && x === 'gfx_measurestr' && a.length === 3)
          return () => {
            const [w, h] = fn.gfx_measurestr(a[0]());
            a[1].set(w);
            a[2].set(h);
            return w;
          };
        if (graphics && x === 'sprintf' && a.length >= 2)
          return () => a[0].set(fn.sprintf(...a.slice(1).map(val)));
        if (emit) return emit.call(x, a);
        if (x === 'while' && a.length === 1)
          return () => {
            let r;
            do {
              tick();
              r = a[0]();
            } while (truth(r));
            return r;
          };
        if (x === 'loop' && a.length === 2)
          return () => {
            let n = Math.max(0, Math.floor(a[0]())),
              r = 0;
            while (n--) {
              tick();
              r = a[1]();
            }
            return r;
          };
        if (Object.hasOwn(fn, x)) return () => fn[x](...a.map(val));
        let parts = x.split('.'),
          name = parts.pop(),
          prefix = parts.length ? parts.join('.') + '.' : '';
        if (!defs.has(name)) throw Error('Unsupported function ' + x);
        return () => {
          let d = defs.get(name),
            args = a.map(val),
            old = frame;
          frame = {
            keys: d.keys,
            instances: d.instances,
            prefix: prefix || old?.prefix || '',
            values: Object.fromEntries(
              d.params.map((p, i) => [p, args[i] ?? 0]),
            ),
          };
          try {
            if (++depth > 128) throw Error('DSP recursion limit');
            return d.body();
          } finally {
            depth--;
            frame = old;
          }
        };
      }
      x = aliases[x] || x;
      if (emit) {
        let index = null;
        if (take('[')) {
          index = t[i] === ']' ? emit.number(0) : expr(0);
          need(']');
        }
        return emit.ref(x, index);
      }
      let f = () => get(x);
      f.set = (v) => put(x, v);
      if (take('[')) {
        let offset = t[i] === ']' ? () => 0 : expr(0);
        need(']');
        let base = f;
        let addr = () => {
          let n = Math.trunc(base() + offset() + 0.00001);
          if (!Number.isFinite(n) || n < 0 || n >= 8388608)
            throw Error('Memory bounds');
          return n;
        };
        f = () => mem.get(addr()) ?? 0;
        f.set = (v) => {
          mem.set(addr(), v);
          return v;
        };
      }
      return f;
    }
    const prec = {
      '=': 1,
      '+=': 1,
      '-=': 1,
      '*=': 1,
      '/=': 1,
      '?': 2,
      '||': 3,
      '&&': 4,
      '&': 6,
      '==': 5,
      '!=': 5,
      '===': 5,
      '!==': 5,
      '<': 6,
      '>': 6,
      '<=': 6,
      '>=': 6,
      '+': 7,
      '-': 7,
      '*': 8,
      '/': 8,
      '%': 8,
      '^': 9,
    };
    function expr(n) {
      let a = atom();
      while (prec[t[i]] && prec[t[i]] >= n) {
        let op = t[i++],
          k = prec[op],
          c = a;
        if (op === '?') {
          let y = expr(0),
            z = take(':') ? expr(1) : emit ? emit.number(0) : () => 0;
          if (emit) {
            a = emit.conditional(c, y, z);
            continue;
          }
          a = () => (truth(c()) ? y() : z());
          continue;
        }
        let b = expr(k + (k === 1 || op === '^' ? 0 : 1));
        if (emit) {
          a = emit.binary(op, c, b);
          continue;
        }
        if (k === 1) {
          if (!c.set) throw Error('Invalid assignment');
          a = () => {
            let y = b(),
              x = c();
            return c.set(
              op === '='
                ? y
                : op === '+='
                  ? x + y
                  : op === '-='
                    ? x - y
                    : op === '*='
                      ? x * y
                      : x / y,
            );
          };
          continue;
        }
        a = () => {
          let x = c();
          if (op === '&&') return +(truth(x) && truth(b()));
          if (op === '||') return +(truth(x) || truth(b()));
          let y = b();
          switch (op) {
            case '&':
              return x & y;
            case '+':
              return x + y;
            case '-':
              return x - y;
            case '*':
              return x * y;
            case '/':
              return x / y;
            case '%':
              return x % y;
            case '^':
              return x ** y;
            case '==':
              return +!truth(x - y);
            case '!=':
              return +truth(x - y);
            case '===':
              return +(x === y);
            case '!==':
              return +(x !== y);
            case '<':
              return +(x < y);
            case '>':
              return +(x > y);
            case '<=':
              return +(x <= y);
            case '>=':
              return +(x >= y);
          }
        };
      }
      return a;
    }
    return seq(undefined);
  }
  let code = sections.init || '';
  let re =
    /\bfunction\s+(\w+)\s*\(([^)]*)\)\s*((?:(?:instance|local)\s*\([^)]*\)\s*)*)\(/gi;
  let m;
  while ((m = re.exec(code))) {
    let start = re.lastIndex,
      depth = 1,
      end = start;
    while (depth && end < code.length) {
      let c = code[end++];
      if (c === '(') depth++;
      if (c === ')') depth--;
    }
    if (depth) throw Error('Unclosed function');
    let words = (x) =>
        x
          .toLowerCase()
          .split(/[\s,]+/)
          .filter(Boolean),
      params = words(m[2]),
      locals = words(/local\s*\(([^)]*)\)/i.exec(m[3])?.[1] || ''),
      instances = words(/instance\s*\(([^)]*)\)/i.exec(m[3])?.[1] || '');
    defs.set(m[1].toLowerCase(), {
      params,
      keys: new Set([...params, ...locals]),
      instances: new Set(instances),
      source: code.slice(start, end - 1),
    });
    code = code.slice(0, m.index) + code.slice(end).replace(/^\s*;/, '');
    re.lastIndex = m.index;
  }
  for (let d of defs.values()) d.body = parse(d.source);
  const init = parse(code),
    slider = parse(sections.slider || ''),
    block = parse(sections.block || '');
  const statements = [];
  let sample = parse(
    sections.sample,
    null,
    false,
    fast ? { statements } : null,
  );
  let compiled = null;

  if (fast) {
    try {
      compiled = specialize(statements);
      if (compiled) sample = compiled.sample;
    } catch {
      /* CSP or unsupported specialization: keep the interpreter. */
    }
  }
  const reset = () => {
    budget = 2000000;
  };
  const run = (f) => {
    budget = 2000000;
    return f();
  };
  run(init);
  run(slider);
  const meterNames =
    fast && sections.gfx
      ? [...new Set(sections.gfx.toLowerCase().match(/[a-z_][\w.]*/g))]
          .filter(
            (name) =>
              !/^slider\d+$/.test(name) &&
              !name.startsWith('gfx_') &&
              !name.startsWith('mouse_'),
          )
          .slice(0, 512)
      : [];
  return {
    meters() {
      const values = Object.create(null);
      for (const name of meterNames)
        if (Number.isFinite(env[name])) values[name] = env[name];
      return values;
    },
    graphics(create) {
      if (fast || !sections.gfx) throw Error('No graphics');
      Object.assign(fn, create(env));
      const paint = parse(sections.gfx, null, true);
      return (input, values, meters) => {
        Object.assign(env, meters, values, input);
        budget = 50000;
        paint();
        const next = {};
        for (const { key, min, max } of sliders) {
          if (!Number.isFinite(env[key])) throw Error('Invalid slider');
          next[key] = Math.max(min, Math.min(max, env[key]));
        }
        return next;
      };
    },
    sliders,
    hasSerialize,
    supportsNoise,
    captureProfile() {
      checkBanks();
      if (!env.profilelocked || Math.max(get(fields[1]), get(fields[2])) < 8)
        throw Error(
          '배경 소음이 들리는 구간을 선택하세요. 무음은 학습할 수 없습니다.',
        );
      const profile = Object.fromEntries(fields.map((k) => [k, get(k)]));
      for (const k of banks)
        profile[k] = Float64Array.from({ length: env.n }, (_, i) =>
          mem.get(env[k] + i),
        );
      return profile;
    },
    restoreProfile(profile) {
      checkBanks();
      if (
        profile.profilesrate !== rate ||
        fields.some((k) => !Number.isFinite(profile[k])) ||
        banks.some(
          (k) =>
            profile[k]?.length !== env.n || !profile[k].every(Number.isFinite),
        )
      )
        throw Error('잘못된 노이즈 프로필');
      for (const k of fields) env[k] = profile[k];
      for (const k of banks)
        profile[k].forEach((v, i) => mem.set(env[k] + i, v));
    },
    accelerated: !!compiled,
    execution: compiled ? (compiled.slow ? 'mixed' : 'fast') : 'interpreter',
    processBlock(left, right, n) {
      if (compiled) return compiled.process(left, right, n, reset);
      for (let i = 0; i < n; i++) {
        env.spl0 = left[i];
        env.spl1 = right[i];
        run(sample);
        if (!Number.isFinite(env.spl0) || !Number.isFinite(env.spl1))
          throw Error('Non-finite DSP');
        left[i] = env.spl0;
        right[i] = env.spl1;
      }
    },
    get latency() {
      return env.pdc_delay || 0;
    },
    set(k, v) {
      let s = sliders.find((x) => x.key === k);
      if (!s || !Number.isFinite(v)) throw Error('Invalid slider');
      env[k] = Math.max(s.min, Math.min(s.max, v));
      run(slider);
    },
    block(n) {
      env.samplesblock = n;
      run(block);
    },
    sample(l, r) {
      env.spl0 = l;
      env.spl1 = r;
      run(sample);
      if (!Number.isFinite(env.spl0) || !Number.isFinite(env.spl1))
        throw Error('Non-finite DSP');
      return [env.spl0, env.spl1];
    },
  };
}
