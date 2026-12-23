// Built by build.mjs from src/sw.js.
//
// The app opens from the copy on the phone, so a gym with one bar of signal cannot hold it up. Each build has its own
// cache; when a new one is published the browser fetches it in the background and the app offers to reload.
const BUILD = '09111dcd44';
const CACHE = `gym-${BUILD}`;
const SHELL = ['./manifest.json', './archivo.woff2', './icon-192.png'];
const fresh = url => new Request(url, { cache: 'reload' });

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    // Right after a release the server can hand out the new sw.js next to the old page. Storing that pair would pin the
    // old app, so give up instead; the browser tries again on the next visit.
    const page = await fetch(fresh('./'));
    if (!page.ok || !(await page.clone().text()).includes(BUILD)) throw new Error('The page is from another build');
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map(fresh));
    await cache.put('./', page);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  const wanted = request.mode === 'navigate' ? './' : request;
  e.respondWith(caches.open(CACHE).then(c => c.match(wanted)).then(hit => hit || fetch(request)));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then(list => (list.length ? list[0].focus() : self.clients.openWindow('./')))
  );
});
