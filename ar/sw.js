// Кэш между запусками.
// Файлы с отпечатком в адресе (?h=…, см. tools/stamp.py) и всё из vendor/ не меняются под тем же адресом:
// их берём с телефона, сеть не трогаем. Код игры всегда спрашиваем у сети, без связи — берём сохранённый.
// Обновляете библиотеку в vendor/ — кладите её в папку с новым именем.
const FIXED = 'da-fixed', CODE = 'da-code';
const base = new URL('./', self.location).pathname;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const find = (name, key) => caches.open(name).then((c) => c.match(key)).catch(() => null);

async function save(name, key, res) {
  try {
    const cache = await caches.open(name);
    await cache.put(key, res);
    if (name !== FIXED) return;
    // прошлая версия того же файла больше не нужна
    const path = new URL(key).pathname;
    for (const r of await cache.keys()) if (r.url !== key && new URL(r.url).pathname === path) await cache.delete(r);
  } catch { /* нет места — просто не сохраняем */ }
}

async function fixed(e, url) {
  const hit = await find(FIXED, url.href);
  if (hit) return hit;
  const res = await fetch(url.href, { cache: 'no-cache' });
  if (res.status === 200) e.waitUntil(save(FIXED, url.href, res.clone()));
  return res;
}

async function code(e, url) {
  const key = url.origin + (url.pathname === base ? `${base}index.html` : url.pathname);
  try {
    const res = await fetch(url.href, { cache: 'no-cache' });
    if (res.status === 200) e.waitUntil(save(CODE, key, res.clone()));
    return res;
  } catch (err) {
    const hit = await find(CODE, key);
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(base) || e.request.headers.has('range')) return;
  const still = url.searchParams.has('h') || url.pathname.startsWith(`${base}vendor/`);
  e.respondWith(still ? fixed(e, url) : code(e, url));
});
