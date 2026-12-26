/* Locomotion F2.1: cache propia, precarga atomica de toda la PWA.
 * Solo GET de recursos propios. Navegacion network-first, assets cache-first
 * versionados. Un fallo HTTP no reemplaza una copia valida. */
const scope=self.registration.scope;
const PREFIX='locomotion:'+encodeURIComponent(scope)+':', CACHE_NAME=PREFIX+'F2.1';
const FILES=['./','./index.html','./protocol.js?v=F2.1','./app.js?v=F2.1','./manifest.webmanifest','./icon-192.png','./icon-512.png','./icon-maskable.png'];
const urls=new Set(FILES.map(x=>new URL(x,scope).href));
const indexURL=new URL('./index.html',scope).href;
self.addEventListener('install',event=>event.waitUntil((async()=>{const c=await caches.open(CACHE_NAME);await c.addAll(FILES.map(x=>new Request(new URL(x,scope),{cache:'reload'})));await self.skipWaiting();})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key!==CACHE_NAME&&key.startsWith(PREFIX))await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{
 const req=event.request,u=new URL(req.url);if(req.method!=='GET'||u.origin!==self.location.origin||!urls.has(u.href))return;
 const nav=req.mode==='navigate'||u.href===scope||u.href===indexURL;
 event.respondWith((async()=>{const c=await caches.open(CACHE_NAME);const old=await c.match(req);
  if(!nav&&old)return old;
  try{const response=await fetch(req);if(response.ok&&response.type==='basic'){await c.put(req,response.clone());return response;}if(old)return old;return response;}catch(e){return old||(nav?await c.match(indexURL):null)||new Response('Locomotion no está en caché. Conecta a Internet una vez.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});}
 })());
});
