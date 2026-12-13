// The page and worker must agree on the packet protocol. Never look up
// scripts across caches belonging to different releases or other apps.
const key = 'vox-r18-ui';
const files = [
  './',
  './index.html',
  './app.js?v=18',
  './gfx.mjs?v=18',
  './engine.mjs?v=18',
  './render.mjs?v=18',
  './worker.js?v=18',
  './learn.mjs?v=18',
  './pcm.mjs?v=18',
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
      ]) {
        await caches.delete(old);
      }
    })(),
  );
});
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || !assets.has(request.url)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(key);
      return (await cache.match(request)) || fetch(request);
    })(),
  );
});
