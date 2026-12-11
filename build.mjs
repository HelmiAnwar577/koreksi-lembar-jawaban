import fs from 'fs';
fs.mkdirSync('dist', { recursive: true });
const js = ['kunci-parser.js', 'omr-tabel.js'].map(f => fs.readFileSync('src/' + f, 'utf8')).join('\n');
let html = fs.readFileSync('src/index.html', 'utf8').replace('<!--SCRIPTS-->', () => `<script>\n${js}\n</script>`);
fs.writeFileSync('dist/index.html', html);
const v = Date.now().toString(36);
fs.writeFileSync('dist/sw.js', `const C='kc-${v}';
const CORE=['./','index.html','manifest.json','icon-192.png','icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(CORE)));self.skipWaiting();});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))));self.clients.claim();});
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;
  const u=new URL(e.request.url);
  if(u.hostname==='cdnjs.cloudflare.com'){ // pustaka PDF/Word: simpan permanen
    e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request).then(res=>{const cp=res.clone();caches.open(C).then(c=>c.put(e.request,cp));return res;})));return;}
  e.respondWith(fetch(e.request).then(r=>{const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp));return r;}).catch(()=>caches.match(e.request,{ignoreSearch:true})));
});
`);
fs.writeFileSync('dist/manifest.json', JSON.stringify({ name: 'KoreksiCepat - Guru SMK', short_name: 'KoreksiCepat', start_url: './', scope: './', display: 'standalone', background_color: '#FAF9F6', theme_color: '#15803D', orientation: 'portrait',
  icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }] }, null, 1));
for (const f of ['icon-192.png', 'icon-512.png']) if (fs.existsSync(f)) fs.copyFileSync(f, 'dist/' + f);
console.log('built', html.length);
