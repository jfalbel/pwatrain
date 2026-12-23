/* =====================================================================
 * LOCO PWA - Service Worker (unica pieza hermana de index.html)
 * =====================================================================
 * Funcion: dejar index.html en cache para que la PWA funcione SIN CONEXION
 * dentro de la maqueta. Estrategia "network-first con fallback a cache":
 *   1) Si hay red, se sirve la version mas fresca de internet (y se cachea).
 *   2) Si no hay red (zona de maqueta), se sirve la copia en cache.
 * No se cachea NADA mas: la PWA no habla con servidores (todo es BLE),
 * asi que no hay peticiones de API que interceptar.
 * ===================================================================== */

const CACHE_NAME = "loco-pwa-v8";        // nombre de la cache (SUBIR EL NUMERO al cambiar ficheros).
                                         // v3: UI multi-locomotora, slider doble resolucion, cero magnetico.
                                         // v4: reensamblado del roster en chunks (2+ locomotoras).
                                         // v5: guardia de volcado muerto en feedStatus + marca BUILD en el log.
                                         // v6: cierre ordenado del GATT al recargar la pagina (pagehide) -> BUILD v7.
                                         // v8: rampas por loco + renombrado inline (SET_NAME 0x09) + boton hello -> BUILD v8.
                                         // Ojo: al cambiar el nombre, la cache vieja se borra sola en
                                         // activate(). Si aun ves la version antigua tras actualizar,
                                         // es porque el SW viejo sigue serviendo: Chrome ->
                                         // Ajustes del sitio -> borrar datos, o cierra la pestana y
                                         // vuelve a abrir (network-first lo actualizara solo con red).
const FILES = ["./", "./index.html"];   // que cacheamos: la raiz y el index explicito
                                         // (PROTOCOLO.md NO se cachea: es documentacion,
                                         //  no se carga en ninguna pagina)

/* install: precarga los ficheros en la cache.
 * addAll espera a que TODOS se descarguen; si falla uno, la instalacion
 * entera falla (Coastal: preferimos no quedar a medias). */
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(FILES))
          .then(() => self.skipWaiting())   // activar ya sin esperar a cerrar pestanas
  );
});

/* activate: borra caches de versiones anteriores (higiene al actualizar). */
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())     // tomar control de pestanas ya abiertas
  );
});

/* fetch: network-first con fallback a cache (funciona offline). */
self.addEventListener("fetch", (event) => {
  event.respondWith(
    fetch(event.request)                          // 1) intentar red (version fresca)
      .then((response) => {
        const copy = response.clone();           // copia para guardar en cache
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return response;                          // devolver la de red
      })
      .catch(() => caches.match(event.request))  // 2) sin red: devolver la de cache
  );
});