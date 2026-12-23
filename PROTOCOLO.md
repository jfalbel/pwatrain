# PROTOCOLO LOCO-CTRL — definición canónica

Fuente de verdad: `control_basico.ino` (Capa A), `loco_v2.ino` y `loco_min.ino`.
Esta ficha la usa tanto la PWA como cualquier agente que toque el firmware.
Hay **dos enlaces distintos**; no mezclar sus formatos.

```
[Móvil/PWA] --BLE GATT--> [control_basico ESP32] --ESP-NOW--> [loco_v2 / loco_min]
```

El móvil NUNCA toca ESP-NOW. Las locomotoras NUNCA ven BLE.
Todo en **canal WiFi 1 fijo**. Little endian en multibyte. Sin CRC en ningún marco.

---

## 1. Enlace BLE (móvil ↔ control_basico) — NimBLE, sin pairing

Nombre visible: `LOCO-CTRL`. Advertencia filtrada por el UUID del servicio.

### 1.1 UUIDs (los 4 reales, del firmware)

| Elemento | UUID | Propiedades |
|---|---|---|
| Servicio | `c10c0de0-0001-4000-8000-000100000001` | — |
| CMD | `c10c0de0-0002-4000-8000-000100000001` | WRITE, WRITE_NR (write sin respuesta) |
| ROSTER | `c10c0de0-0003-4000-8000-000100000001` | READ + NOTIFY |
| STATUS | `c10c0de0-0004-4000-8000-000100000001` | READ + NOTIFY |

> El patrón ASCII "...WRT/...NT" que aparecía en la PWA anterior era **inventado**.
> ROSTER y STATUS son **dos características notify separadas**: no heurística
> de "empieza por `{`" para distinguirlos.

### 1.2 Comando BLE: `ble_cmd_t`, 5 bytes EXACTOS

```
[0] cmd    código de comando
[1] slot   índice de slot en el roster (0-based)
[2] b2     depende del cmd (ver tabla)
[3] b3     depende del cmd
[4] b4     depende del cmd
```

**Sin CRC, sin cabecera, sin magic.** El firmware descarta (con aviso por
serie) cualquier escritura que no sea de exactamente 5 bytes.

**Excepción (v8):** `0x09 SET_NAME` es de longitud **variable** (3..17 B),
ver sección 1.3. Todo lo demás debe ir en 5 B exactos.
`writeWithoutResponse` no tiene control de flujo: serializar las escrituras
en el cliente (cola) y espaciarse (la PWA usa 10 ms).

### 1.3 Tabla de comandos (espejo de `rf_applyCommand()`)

| cmd | Nombre | b2 | b3 | b4 | Efecto |
|---|---|---|---|---|---|
| `0x01` | SET_LOCO | speed **i8 con signo** (-100..+100) | ramp (0..15) | flags **debe ir 0** | velocidad + rampa del slot |
| `0x02` | ALL_STOP | — | — | — | TODAS las locos a 0 (broadcast real) |
| `0x03` | SET_RAMP | (ignorado) | ramp (0..15) | 0 | solo preset de rampa del slot |
| `0x04` | MAINT_ON | — | — | — | activa SoftAP mantenimiento |
| `0x05` | MAINT_OFF | — | — | — | desactiva SoftAP mantenimiento |
| `0x06` | FORCE_HELLO | — | — | — | la loco del slot re-emite 3 HELLO |
| `0x07` | GET_ROSTER | — | — | — | responde el roster en chunks por ROSTER |
| `0x08` | SET_TUNING | campo: 1=minDuty, 2=kickDuty, 3=kickMs | valor byte bajo | valor byte alto (bits 0..3, solo kickMs) | reenvía marco 'T' a la loco del slot |
| `0x09` | SET_NAME | bytes del nombre | „ | „ | renombra el slot. **Longitud VARIABLE 3..17 B**: `[0x09][slot][nombre 1..15 ASCII imprimible]`. Sanea (solo 0x20..0x7E, máx 15, no vacío), persiste en NVS y lo confirma el próximo volcado. Un control con firmware anterior lo descarta |

Notas:
- **No existe un "HELLO" del móvil.** El protocolo empieza pidiendo GET_ROSTER.
  Las locomotoras se auto-anuncian (repo de HELLO cada 5 s antes de ser
  comandadas; en loco_min, 10 s después + rafago de 3 HELLO si el silencio
  supera 1 s, borde de dead-man).
- La **inversión** es solo del signo de `speed` (i8). El campo flags de
  SET_LOCO debe ir a 0; el firmware avisa si viene distinto.
- SET_TUNING es exclusivo de **loco_min**. Para kickMs, el valor va en 12
  bits: b3 = bits 0..7, b4 bits 0..3 = bits 8..11.
  Rangos del firmware: minDuty 1..50 %, kickDuty 1..100 %, kickMs 0..2000 ms.
- **SET_NAME (0x09) es la única escritura de longitud variable** (3..17 B):
  `[0x09][slot][nombre]`. Solo ASCII imprimible (0x20..0x7E), máximo 15
  caracteres, nombre no vacío. Lo usa la PWA (lápiz de la tarjeta) para
  renombrar sin entrar al SoftAP. Requiere firmware con este comando; un
  control con firmware anterior lo descarta (aviso "comando de tamaño
  inválido" por serie). El nombre persiste en NVS y el próximo volcado de
  roster (GET_ROSTER) lo confirma.
- El control valida `slot < rosterCount` y `active`; slot inválido o inactivo
  se ignora en silencio.

### 1.4 ROSTER (notify, JSON en chunks de 180 B)

Se emite tras GET_ROSTER. Troceado en 180 B/notify (espaciados 15 ms),
reensamblar en el cliente hasta la primer `}` de cierre del objeto completo.

```json
{"loco":[
  {"mac":"AABBCCDDEEFF","name":"LOC-A1B2C3","ramp":4,"active":true},
  {"mac":"112233445566","name":"LOC-112233","ramp":4,"active":true,
   "type":"min","minDuty":15,"kickDuty":35,"kickMs":300}
]}
```

- El **slot es el índice** del array (el JSON no lleva campo `slot`).
- `type:"min"` (y los 3 campos de tuning) SOLO aparece en locomotoras
  loco_min. Sin `type`, la interfaz debe ocultar el panel de tuning.
- `mac` en hex mayúsculas, sin separadores (12 caracteres).
- Este MISMO formato lo aceptan `POST /api/roster` (export/import del
  SoftAP de mantenimiento).

### 1.5 STATUS (notify, cada 5 s, JSON completo en un solo notify)

```json
{"up":123456,"roster":3,"active":2,"ctl":2,"max":10,
 "maint":0,"seq":4211,"heap":180000}
```

| Campo | Significado |
|---|---|
| up | ms desde el arranque del control |
| roster | slots ocupados en memoria (≤ 64) |
| active | locos marcadas activas (puede superar `max`) |
| ctl | las que DE VERDAD se emiten por RF (≤ ACTIVE_MAX = 10) |
| max | ACTIVE_MAX (10) |
| maint | 1 = SoftAP de mantenimiento activo |
| seq | nº de rafaga ESP-NOW del último burst (vigilarlo: si para, la RF murió) |
| heap | heap libre (salud) |

---

## 2. Enlace ESP-NOW (control_basico ↔ locomotoras)

Destino: broadcast `FF:FF:FF:FF:FF:FF`, canal 1, sin cifrado.
Payload máximo ESP-NOW: 250 B. Versiones: `version = 1` en todo.

### 2.1 Marco de comandos `'L'` (0x4C) — control → locos

```
[0] magic   0x4C ('L')
[1] version 1
[2] seq     nº de rafaga (UNO por burst, común a todas las páginas)
[3] page_index (0-based)
[4] page_count (1 si caben todas)
[5] count   entradas de ESTA página (≤ 30)
[6..] entradas de 8 B:
    [0..5]  MAC destino (la loco compara con su MAC propia; si no casa, ignora)
    [6]     speed i8 con signo (-100..+100; el signo = sentido)
    [7]     flags:  bits 0..3 = preset rampa (0..15)
                    bit 4 (0x10) = forzar HELLO
                    bits 5..7 reservados
```

- Paginación: `(250-6)/8 = 30` entradas/página. Con ACTIVE_MAX=10 siempre
  cabe en una página (6 + 10·8 = 86 B).
- Keepalive: la rafaga completa se re-emite cada **700 ms** (< dead-man 1 s).
- Cada loco con **dead-man de 1 s**: sin un marco que mencione su MAC en
  1000 ms → frenado + parada segura.
- El `seq` del STATUS BLE es este mismo nº de rafaga.

### 2.2 HELLO corto `'H'` (0x48), 8 B — loco_v2 → control

```
[0] magic 0x48  [1] version 1  [2..7] MAC[6] de la locomotora
```

3 envíos espaciados 300 ms al encender / bajo demanda. El control los escucha
y añade la MAC al roster como "nueva" (nombre por defecto `LOC-xxxxxx` con
los 3 últimos bytes de la MAC).

### 2.3 HELLO extendido `'H'` (0x48), 13 B — loco_min → control

```
[0] magic 0x48   [1] version 1   [2..7] MAC[6]
[8]  tipo de loco: 0x01 = loco_min (sin BEMF/Vsense)
[9]  minDuty  (1..50 %)
[10] kickDuty (1..100 %)
[11] kickMsHi (byte alto)
[12] kickMsLo (byte bajo)
```

El control distingue corto/largo por `len >= 13` y vuelca tipo+tuning al
roster (lo que hace que el JSON del roster lleve `type:"min"`).
 loco_min se re-anuncia solo: cada 5 s antes de ser comandada, cada 30 s
 después (robustez ante reinicios del control).

### 2.4 Marco de ajuste `'T'` (0x54), 12 B — control → loco_min

```
[0] magic 0x54   [1] version 1   [2..7] MAC destino[6]
[8]  campo: 1=minDuty, 2=kickDuty, 3=kickMs
[9]  valor byte bajo
[10] valor byte alto (solo kickMs; la loco usa bits 0..11)
[11] reservado (0)
```

El control lo construye desde SET_TUNING (0x08) y lo emite broadcast;
solo la loco con la MAC destino lo aplica. Persiste en NVS (namespace
`locoTune`).

---

## 3. Resumen de errores queTenía la PWA (corregidos en index.html)

| Punto | Antes (incorrecto) | Ahora (correcto) |
|---|---|---|
| UUIDs | `4f424353-...WRT/NT` inventados | `c10c0de0-0001..0004` |
| CMD | HELLO=0x01, SET_LOCO=0x03, SET_TUNING=0x04, REQ_ROSTER=0x05 | SET_LOCO=0x01, ALL_STOP=0x02, SET_RAMP=0x03, MAINT_ON=0x04, MAINT_OFF=0x05, FORCE_HELLO=0x06, GET_ROSTER=0x07, SET_TUNING=0x08 |
| Paquete | `[cmd,slot,campo,dir,speed]` con flags 0x10 de inversión | `[cmd,slot,speed i8,ramp,flags=0]`; inversión = signo de speed |
| Notifies | una sola característica con heurística `{` | dos características separadas (ROSTER/STATUS) |
| Tuning | campos 0/1/2, byte alto perdido | campos 1/2/3, byte alto en b4 bits 0..3 |
| Roster | esperaba campo `slot` | slot = índice del array; `type:"min"` gatea el panel de tuning |
| ALL_STOP | 0x02 ✔ (casualmente correcto) | 0x02 ✔ |
| Sentido del slider (v6) | `posToVel()` hacia `Math.abs()` → los dos lados enviaban +v; solo `inv` cambiaba el sentido | signo del slider preservado hasta el i8 de `ble_cmd_t.speed` |
| Autocorrección de roster | se bloqueaba tras un volcado parcial perdido (`rosterInFlight` sin reset) | se descarta el parcial si pasa `ROSTER_GAP_MS` sin chunks |
| Rampas y renombrado (v8) | la UI no exponía preset de rampa ni renombrado (este último solo vía SoftAP `POST /api/roster`) | selector de rampa 0..15 (0x03), lápiz de renombrado inline (0x09 SET_NAME, comando nuevo del firmware) y botón hello (0x06) en cada tarjeta |
