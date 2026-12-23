# Loco PWA — cliente Android del control básico (Web Bluetooth)

Cliente del control básico como **PWA (Progressive Web App)** con Web Bluetooth.
**Cero compilación**: no Android Studio, no SDK, no APK. Solo dos ficheros servibles
desde cualquier hosting estático (GitHub Pages, NAS, web del router...).

- `index.html` — la app completa (HTML + CSS + JS en un solo fichero).
- `sw.js` — service worker: deja la app en cache para usarla **sin conexión**
  en la zona de la maqueta.

## Requisitos

- **Chrome para Android** (Web Bluetooth no existe en Safari/iOS ni en el resto
  de navegadores Android).
- HTTPS obligatorio para Web Bluetooth: GitHub Pages lo da gratis; un servidor
  local con `http://` NO funciona salvo `localhost` en el propio dispositivo.
- Bluetooth activado en el móvil. La internet del móvil **no se toca**: el
  teléfono nunca conecta su WiFi a nada.

## Puesta en marcha (flujo completo)

1. Sube la carpeta `pwa/` a GitHub Pages (o cualquier hosting HTTPS).
2. Abre la URL en Chrome Android **con internet** (primera vez, para cargar
   y registrar el service worker).
3. Menú de Chrome → "Añadir a pantalla de inicio" → queda instalada como app
   con nombre "Loco Control" y funciona desde entonces **sin conexión**.
4. Abre la app desde el icono, pulsa **Conectar**, elige `LOCO-CTRL` en el
   chooser de Android. La app pide el roster automáticamente (GET_ROSTER).
5. Selecciona locomotora, mueve el slider (−100..+100, negativo = atrás),
   ajusta el preset de rampa. PARADA GENERAL siempre visible arriba.

## Protocolo

**Definición completa y canónica: [`PROTOCOLO.md`](PROTOCOLO.md)** (UUIDs,
comandos, formatos de los marcos ESP-NOW y JSON, y errores corregidos).

Resumen BLE (espejo de `control_basico.ino`, Capa A):

| Elemento | UUID completo | Dirección | Contenido |
|---|---|---|---|
| Servicio | `c10c0de0-0001-4000-8000-000100000001` | — | — |
| CMD | `c10c0de0-0002-4000-8000-000100000001` | write (without response) | 5 B: `[cmd][slot][speed i8][ramp][flags=0]` |
| ROSTER | `c10c0de0-0003-4000-8000-000100000001` | notify | JSON en chunks de 180 B, reensamblado hasta `}` |
| STATUS | `c10c0de0-0004-4000-8000-000100000001` | notify cada 5 s | `{"up","roster","active","ctl","max","maint","seq","heap"}` |

Comandos: `0x01 SET_LOCO` · `0x02 ALL_STOP` · `0x03 SET_RAMP` · `0x04 MAINT_ON` ·
`0x05 MAINT_OFF` · `0x06 FORCE_HELLO` · `0x07 GET_ROSTER` · `0x08 SET_TUNING` (loco_min).

## Decisiones de diseño de la UI

- **Slider en vez de joystick**: un eje de velocidad con signo cubre todo lo
  necesario (la marcha atrás es el signo negativo del paquete, no un eje).
  Menos superficie de error que un joystick virtual de 2 ejes.
- **Throttle 50 ms con último valor garantizado**: al mover el slider rápido
  nunca se pierde el último valor (timer pendiente). El keepalive de 700 ms del
  control renueva el dead-man, así que no hay que repetir comandos.
- **Zona muerta ±5**: en las unidades bajas del slider no se manda ruido.
- **Vigilante de `seq`**: si el número de rafaga del STATUS lleva >2 s sin
  avanzar, se avisa en naranja — señal de que el control básico dejó de emitir
  (las locomotoras harían dead-man a 1 s, parada segura, pero mejor avisar).
- **Mantenimiento solo bajo demanda**: el botón envía `0x04/0x05`; la página de
  gestión del roster (exportar/importar JSON) vive en el SoftAP
  `LOCO-CTRL-MANT` (locomotion) → http://192.168.4.1. Es el ÚNICO momento en
  que el móvil conecta su WiFi (30 s, a petición tuya, internet en pausa).

## Límites conocidos (aceptados)

- La pestaña/PWA debe estar abierta durante el control (sin servicio en
  segundo plano).
- Chrome/Android exclusivamente.
- Chunks de roster de 180 B: validar en banco que NimBLE los fragmenta bien
  (L2CAP) con Chrome. Si diera guerra: bajar `CHUNK` en `ble_sendRosterChunks()`
  del firmware a 60 B (cambio de una línea, sin tocar la PWA).

## Prueba rápida sin móvil

El firmware del control imprime el roster por serie con la tecla `r`, alternar
mantenimiento con `m` y ALL_STOP con `x` (ver `control_basico.ino`, Capa G).
