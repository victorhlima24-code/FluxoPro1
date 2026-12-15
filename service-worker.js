// FluxoPro — Service Worker
// Estratégia "rede primeiro": sempre tenta buscar a versão mais nova dos
// arquivos do app. Só usa o cache quando estiver sem internet. Assim, quando
// você atualizar o site, o app instalado também atualiza.

const CACHE_NAME = 'fluxopro-cache-v2';
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './script.js',
  './manifest.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((chaves) =>
      Promise.all(chaves.filter((c) => c !== CACHE_NAME).map((c) => caches.delete(c)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Só cuida de GET do próprio site. Supabase, Pluggy, CDNs e qualquer outro
  // domínio passam direto, sem cache.
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then((resposta) => {
        const copia = resposta.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(req, copia));
        return resposta;
      })
      .catch(() => caches.match(req))
  );
});
