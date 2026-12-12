const key = 'vox-r4-compiled';
self.addEventListener('install', (e) =>
  e.waitUntil(
    caches
      .open(key)
      .then((c) =>
        c.addAll([
          './',
          './index.html',
          './app.js',
          './engine.mjs',
          './render.mjs',
          './worker.js',
          './manifest.json',
        ]),
      ),
  ),
);
self.addEventListener('fetch', (e) => {
  if (
    e.request.method === 'GET' &&
    new URL(e.request.url).origin === self.location.origin
  )
    e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
});

self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('vox-r') && k !== key)
            .map((k) => caches.delete(k)),
        ),
      ),
  ),
);
