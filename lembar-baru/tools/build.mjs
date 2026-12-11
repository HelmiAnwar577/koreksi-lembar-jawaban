import fs from 'fs';
const src = new URL('../src/', import.meta.url), dist = new URL('../dist/', import.meta.url);
fs.mkdirSync(dist, { recursive: true });
const js = ['sheet.js', 'omr.js', 'app.js'].map(f => fs.readFileSync(new URL(f, src), 'utf8')).join('\n');
let html = fs.readFileSync(new URL('index.html', src), 'utf8');
html = html.replace('<!--MANIFEST-->', '<link rel="manifest" href="manifest.webmanifest"><link rel="apple-touch-icon" href="icon-192.png"><link rel="icon" href="icon.svg">');
html = html.replace('<!--SCRIPTS-->', () => `<script>\n${js}\n</script>`);
fs.writeFileSync(new URL('index.html', dist), html);
const v = Date.now().toString(36);
fs.writeFileSync(new URL('sw.js', dist), `const C='klj-${v}';
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(['./','index.html','manifest.webmanifest','icon.svg','icon-192.png','icon-512.png'])));self.skipWaiting();});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))));self.clients.claim();});
self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;e.respondWith(fetch(e.request).then(r=>{const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp));return r;}).catch(()=>caches.match(e.request,{ignoreSearch:true})));});
`);
fs.writeFileSync(new URL('manifest.webmanifest', dist), JSON.stringify({
  name: 'Koreksi Lembar Jawaban', short_name: 'Koreksi LJ', start_url: './', display: 'standalone',
  background_color: '#f3f4f6', theme_color: '#1d4ed8', lang: 'id',
  icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' }]
}, null, 1));
fs.writeFileSync(new URL('icon.svg', dist), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="#1d4ed8"/><rect x="24" y="16" width="52" height="68" rx="4" fill="#fff"/><g fill="none" stroke="#1d4ed8" stroke-width="3"><circle cx="36" cy="34" r="5"/><circle cx="50" cy="34" r="5"/><circle cx="64" cy="34" r="5"/><circle cx="36" cy="50" r="5"/><circle cx="50" cy="50" r="5"/><circle cx="64" cy="50" r="5"/></g><circle cx="50" cy="34" r="5" fill="#1d4ed8"/><circle cx="36" cy="50" r="5" fill="#1d4ed8"/><path d="M33 68l8 8 16-16" stroke="#16a34a" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`);
console.log('built', html.length);
