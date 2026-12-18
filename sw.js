// The page and worker must agree on the packet protocol. Never look up
// scripts across caches belonging to different releases or other apps.
const key = 'vox-r24-bass';
const files = [
  './',
  './index.html',
  './app.js?v=24',
  './gfx.mjs?v=23',
  './engine.mjs?v=23',
  './render.mjs?v=24',
  './worker.js?v=24',
  './learn.mjs?v=23',
  './pcm.mjs?v=23',
  './manifest.json',
];
const assets = new Set(
  files.map((file) => new URL(file, self.registration.scope).href),
);
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(key);
      await cache.addAll(
        [...assets].map((url) => new Request(url, { cache: 'reload' })),
      );
      const entry = await cache.match(
        new URL('./index.html', self.registration.scope).href,
      );
      if (!entry || !(await entry.text()).includes('./app.js?v=24'))
        throw Error('Incomplete deployment');
      await self.skipWaiting();
    })(),
  );
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      for (const old of [
        'vox-r1-rc1',
        'vox-r1-rc2',
        'vox-r1-bus1',
        'vox-r2-simple',
        'vox-r3-stream',
        'vox-r4-compiled',
        'vox-r5-packets',
        'vox-r6-loop',
        'vox-r7-zoom',
        'vox-r8-selection',
        'vox-r9-gfx',
        'vox-r10-reads',
        'vox-r11-blocks',
        'vox-r12-serialize',
        'vox-r13-slider',
        'vox-r14-noise',
        'vox-r15-dsp',
        'vox-r16-learn',
        'vox-r17-float',
        'vox-r18-ui',
        'vox-r19-pocket',
        'vox-r22-builtin',
        'vox-r23-restore',
        'vox-r21-ui',
        'vox-r20-kernel',
        'vox-r19-transport',
      ]) {
        await caches.delete(old);
      }
    })(),
  );
});
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin) return;
  const page =
    request.mode === 'navigate' &&
    (url.pathname === scope.pathname ||
      url.pathname === scope.pathname + 'index.html');
  const builtin =
    url.href === new URL('./plugins/BABYONE.jsfx?v=23', scope).href ||
    url.href === new URL('./plugins/BABYRESTORE.jsfx?v=23', scope).href;
  if (!page && !builtin && !assets.has(request.url)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(key);
      if (page) {
        // A navigation can discover the next release even before activation.
        try {
          const live = await fetch(request, { cache: 'no-store' });
          if (live.ok) return live;
        } catch {}
        return (
          (await cache.match(new URL('./index.html', scope).href)) ||
          Response.error()
        );
      }
      const hit = await cache.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      if (
        builtin &&
        response.ok &&
        !response.headers.get('content-type')?.includes('text/html')
      )
        await cache.put(request, response.clone()).catch(() => {});
      return response;
    })(),
  );
});
