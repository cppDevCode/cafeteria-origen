# Especificación 017 — Administración (`usuarios`, `reportePorOrigen`, `cambiarRol`, `probarConexion` y `POST /api/admin/imagenes`)

## 1. Contexto y Objetivo

Esta especificación define la **Funcionalidad 9 — Administración** de **Cafetería Origen** sobre el endpoint único `POST /graphql` junto con la ruta administrativa de subida de imágenes `POST /api/admin/imagenes`, conservando intactas las defensas de seguridad del TP4 (**Fallas #18, #19, #20** y validación estricta de archivos).

Sus objetivos son:

1. Exponer en GraphQL las consultas administrativas `Query.usuarios` y `Query.reportePorOrigen(desde, hasta)` y las mutaciones `Mutation.cambiarRol(usuarioId, rol)` y `Mutation.probarConexion(host)` restringidas exclusivamente al rol `ADMIN`.
2. Garantizar el orden estricto de control en todas las operaciones administrativas GraphQL: sesión activa (`UNAUTHENTICATED`) → rol `ADMIN` (`FORBIDDEN`) → validación Zod (`BAD_USER_INPUT`) → regla de dominio / servicio.
3. Impedir la auto-modificación de rol del administrador en `cambiarRol` (**Falla #19 del TP4**) y restringir la mutación exclusivamente al campo `rol`.
4. Extraer `probarConexion(host)` a un servicio dedicado (`src/services/conexion.service.ts`) con lista blanca cerrada y ejecución segura mediante `spawn('ping', ['-c', '3', host], { shell: false })` con timeout (**Falla #20 del TP4**).
5. Parametrizar `reportePorOrigen(desde, hasta)` en `src/services/reportes.service.ts` con límites de fecha en zona horaria `-03:00` (Argentina), exclusión de pedidos cancelados y agrupación por origen para productos con `variedad`.
6. Registrar `POST /api/admin/imagenes` en `src/routes/admin.routes.ts` aplicando verificación previa de firma binaria (*magic bytes*) por extensión y reutilizando el handler existente de `/subir-archivo` sin modificar sus validaciones.
7. Mantener **coexistencia completa** con las rutas REST heredadas de `src/routes/admin.routes.ts` (`/usuarios`, `/usuarios/:id`, `/probar-conexion`, `/subir-archivo`, etc.) y `src/routes/reportes.routes.ts` hasta su limpieza en la rama `020` (evitando romper `scripts/check-security.ts`, `tests/reportes.test.ts` y `tests/seguridad.test.ts`).

---

## 2. Referencia al Contrato SDL (`src/graphql/schema.graphql`)

El contrato SDL de administración **ya existe** en `src/graphql/schema.graphql` desde la unidad `001-endpoint-unico-graphql`. **Esta especificación lo cita únicamente como referencia y NO lo modifica:**

```graphql
enum Rol {
  ADMIN
  BARISTA
  MOZO
  CLIENTE
}

type Usuario {
  id: ID!
  usuario: String!
  rol: Rol!
}

type ReporteOrigen {
  origen: String!
  unidades: Int!
  facturado: Int!
}

type Query {
  reportePorOrigen(desde: String, hasta: String): [ReporteOrigen!]!
  usuarios: [Usuario!]!
}

type Mutation {
  cambiarRol(usuarioId: ID!, rol: Rol!): Usuario!
  probarConexion(host: String!): Boolean!
}
```

### Traducción entre Base de Datos y Contrato GraphQL

#### `Usuario` (tabla `usuarios`)

| Columna en DB (`Usuario`) | Campo GraphQL (`Usuario`) | Regla / Transformación |
|---|---|---|
| `id` (`number`) | `id` (`ID!`) | `String(fila.id)` |
| `username` (`string`) | `usuario` (`String!`) | `fila.username` |
| `rol` (`'admin' \| 'barista' \| 'mozo' \| 'cliente'`) | `rol` (`Rol!`) | `mapearRolAGraphQL(fila.rol)` (`ADMIN`, `BARISTA`, `MOZO`, `CLIENTE`) |
| `password` (`string`) | *(no existe)* | **Nunca** se expone ni se devuelve al cliente. |
| `nombre`, `creado_en` | *(no existen)* | No forman parte del tipo `Usuario` en el esquema. |

#### `ReporteOrigen` (tablas `productos`, `pedido_items`, `pedidos`)

| Expresión SQL / Columna | Campo GraphQL (`ReporteOrigen`) | Regla / Transformación |
|---|---|---|
| `pr.variedad` (`TEXT`) | `origen` (`String!`) | Solo filas donde `pr.variedad IS NOT NULL`; ordenado alfabéticamente (`ASC`). |
| `SUM(pi.cantidad)` | `unidades` (`Int!`) | Entero JS (`Number(fila.unidades)`), agrupado por `pr.variedad`. |
| `SUM(pi.cantidad * pi.precio_unitario)` | `facturado` (`Int!`) | Entero JS (`Number(fila.facturado)`), agrupado por `pr.variedad`. |

---

## 3. Reglas de Dominio y Coexistencia con REST

### 3.1 Reglas transversales de las operaciones GraphQL
- **Orden de chequeos:** en `usuarios`, `reportePorOrigen`, `cambiarRol` y `probarConexion`, el resolver verifica primero sesión activa (`UNAUTHENTICATED`), luego rol `ADMIN` (`FORBIDDEN`), luego validación Zod de entradas (`BAD_USER_INPUT`), y finalmente ejecuta el servicio / regla de negocio. Un usuario anónimo o no-admin que envíe datos inválidos recibe siempre el error de autorización, nunca el de validación.
- **No reflejo de entradas:** ningún mensaje de error refleja los valores enviados por el cliente (`host`, `desde`, `hasta`, `usuarioId`, `nombre` de archivo). Todos los mensajes son literales estáticos en castellano.

### 3.2 `Query.usuarios` y `Mutation.cambiarRol`
- `Query.usuarios` lista todos los usuarios ordenados por `id` ascendente, transformados con `aUsuarioGraphQL` (únicamente `id`, `usuario` y `rol`).
- `Mutation.cambiarRol(usuarioId, rol)`:
  - `usuarioId` debe ser una cadena de entero positivo sin ceros a la izquierda ni signos (`/^[1-9]\d*$/`) y dentro del rango `INTEGER` de PostgreSQL (`<= 2147483647`). Cualquier valor no numérico, `"0"`, negativo, decimal, vacío o fuera de rango devuelve `BAD_USER_INPUT`.
  - Si `Number(usuarioId) === context.usuario.id`, rechaza la operación con `BAD_USER_INPUT` (**Falla #19 del TP4**).
  - Si el usuario destino no existe en la base de datos, devuelve `NOT_FOUND`.
  - Modifica **únicamente** la columna `rol`: el resolver nunca pasa `username`, `nombre` ni `password` al servicio `usuarios.actualizar(id, { rol })`.

### 3.3 `Query.reportePorOrigen(desde, hasta)`
- `desde` y `hasta` son opcionales (`undefined` o `null` se tratan como omitidos).
- Si alguno llega como `string` (incluidas cadenas vacías `""` o con espacios), debe cumplir estrictamente el formato `YYYY-MM-DD` (`/^\d{4}-\d{2}-\d{2}$/`) y corresponder a una fecha calendario real (por ejemplo `2026-02-30` o `2026-04-31` se rechazan con `BAD_USER_INPUT`).
- Si ambos están presentes y `desde > hasta`, se rechaza con `BAD_USER_INPUT`.
- **Zona horaria `-03:00` (Argentina, sin horario de verano):**
  - `desde` incluye pedidos desde las `00:00:00.000-03:00` de esa fecha (`p.creado_en >= ${desde}T00:00:00.000-03:00`).
  - `hasta` incluye pedidos hasta el final de esa fecha en `-03:00`, implementado mediante límite superior exclusivo del día calendario siguiente (`p.creado_en < ${hasta + 1 día}T00:00:00.000-03:00`).
  - **Ejemplo normativo:** un pedido creado el `2026-06-15` a las `23:30` hora de Argentina (`2026-06-15T23:30:00-03:00`, equivalente a `2026-06-16T02:30:00.000Z` en UTC) pertenece al día `2026-06-15`: debe incluirse cuando `desde = "2026-06-15"` y `hasta = "2026-06-15"`, y quedar excluido cuando `desde = "2026-06-16"`.
- Solo se consideran productos que tienen origen (`pr.variedad IS NOT NULL`, excluyendo pastelería).
- Se excluyen pedidos cancelados mediante `LOWER(p.estado) <> 'cancelado'`.
- Solo se devuelven orígenes que registraron ventas (`INNER JOIN` entre `pedido_items`, `pedidos` y `productos`), ordenados alfabéticamente por `origen` (`ORDER BY pr.variedad ASC`).
- La consulta SQL es completamente parametrizada (`$1`, `$2`).

### 3.4 `Mutation.probarConexion(host)`
- Lista blanca cerrada exacta (sin `.trim()` ni conversión de mayúsculas/minúsculas): `['127.0.0.1', 'localhost', 'google.com', '8.8.8.8']`.
- Cualquier valor fuera de la lista blanca (incluyendo espacios extra, mayúsculas o metacaracteres de shell como `"127.0.0.1; whoami"`) devuelve `BAD_USER_INPUT` y nunca invoca `spawn`.
- Invoca `spawn('ping', ['-c', '3', host], { shell: false })` conforme a `AGENTS.md` §6.7 con `TIMEOUT_PING_MS = 5000`.
- Devuelve `true` si el proceso finaliza con código `0`, y `false` si finaliza con código distinto de `0`, emite evento `error` o vence el timeout (terminando el proceso hijo con `kill()`), garantizando resolución única.
- En pruebas automatizadas no se ejecuta ningún proceso real del sistema operativo: el servicio acepta un parámetro interno `ejecutor` (por defecto `spawn`) que el resolver nunca expone ni toma de los argumentos GraphQL.

### 3.5 `POST /api/admin/imagenes` (REST) y coexistencia hasta la rama `020`
- `POST /api/admin/imagenes` se registra en `src/routes/admin.routes.ts` bajo las guardias existentes del router (`requiereSesion` y `requiereRol('admin')`) y la protección CSRF de `src/app.ts` (`validarCsrf`).
- Aplica una validación previa exclusiva de `/imagenes` sobre el contenido decodificado por firma binaria (*magic bytes*) según la extensión declarada (`.png`, `.jpg`/`.jpeg`, `.gif`, `.webp`, `.pdf`), antes de delegar en el mismo handler de `/subir-archivo`. Si la firma no coincide con la extensión, responde `400` en castellano sin reflejar el nombre del archivo.
- El handler compartido mantiene intactas todas las validaciones del TP4: presencia de archivo (`nombre` y `contenidoBase64`), `nombre` seguro (`path.basename(nombre) === nombre` y sin `'..'`), extensión en lista blanca, Base64 válido, límite de 5 MB y escritura en `config.uploadsDir`.
- Las rutas heredadas de `src/routes/admin.routes.ts` (`/usuarios/:id`, `/probar-conexion`, `/subir-archivo`) y `src/routes/reportes.routes.ts`, junto con `tests/reportes.test.ts` y `tests/seguridad.test.ts`, permanecen sin cambios hasta la rama `020` para no romper `scripts/check-security.ts` ni la interfaz heredada `admin.js`.

---

## 4. Criterios de Aceptación (Dado / Cuando / Entonces)

- **CA-1 (Control de sesión y rol `ADMIN` en las 4 operaciones GraphQL — Falla #18 del TP4):**  
  **Dado** un cliente anónimo (`context.usuario === null`) o autenticado con rol `CLIENTE`, `BARISTA` o `MOZO`, incluso enviando argumentos inválidos (por ejemplo `usuarioId: "abc"`, `desde: "fecha-mala"`, `host: "127.0.0.1; whoami"`),  
  **Cuando** ejecuta `Query.usuarios`, `Query.reportePorOrigen`, `Mutation.cambiarRol` o `Mutation.probarConexion`,  
  **Entonces** el resolver verifica primero `exigirRol(context, ['admin'])`: el cliente anónimo recibe `extensions.code: "UNAUTHENTICATED"` (`"Necesitás iniciar sesión para realizar esta operación."`) y cualquier usuario con rol distinto de `ADMIN` recibe `extensions.code: "FORBIDDEN"` (`"No tenés permisos para realizar esta operación."`), sin ejecutar la validación Zod ni el servicio.

- **CA-2 (Bloqueo de auto-cambio de rol del administrador — Falla #19 del TP4):**  
  **Dado** un usuario autenticado con rol `ADMIN` (por ejemplo `id: 1`),  
  **Cuando** ejecuta `Mutation.cambiarRol` enviando su propio `usuarioId` (`"1"`) con cualquier `rol` válido (`CLIENTE`, `BARISTA`, `MOZO` o `ADMIN`),  
  **Entonces** la operación es rechazada con `extensions.code: "BAD_USER_INPUT"` y mensaje `"No podés modificar tu propio rol."`, sin modificar el registro en la base de datos.

- **CA-3 (`probarConexion` rechaza hosts fuera de lista blanca y metacaracteres sin invocar shell — Falla #20 del TP4):**  
  **Dado** un usuario autenticado con rol `ADMIN`,  
  **Cuando** ejecuta `Mutation.probarConexion` con un host fuera de la lista blanca o con metacaracteres (por ejemplo `"127.0.0.1; whoami"`, `"127.0.0.1 && id"`, `"evil.com"`, `" 127.0.0.1"` o `"LOCALHOST"`),  
  **Entonces** la validación Zod rechaza la operación con `extensions.code: "BAD_USER_INPUT"` y mensaje `"El host indicado no está permitido."` sin reflejar el host enviado y **sin invocar nunca** `spawn` ni ningún shell.

- **CA-4 (Subida segura en `POST /api/admin/imagenes` con validaciones TP4 y firma binaria):**  
  **Dado** un usuario autenticado con rol `admin` y token anti-CSRF válido (y contraste con anónimo / rol `cliente`),  
  **Cuando** envía a `POST /api/admin/imagenes` un archivo válido con extensión permitida (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.pdf`), Base64 válido, tamaño dentro del límite, nombre seguro sin rutas relativas y firma binaria (*magic bytes*) acorde a la extensión,  
  **Entonces** responde HTTP `200` con `{ mensaje: "Archivo subido.", url: "/uploads/<nombre>", bytes }` y escribe el archivo dentro de `config.uploadsDir`; mientras que:
  - anónimo recibe `401` y rol no-admin recibe `403`;
  - nombre con *path traversal* (`"../../evil.png"`), extensión prohibida (`"prueba.html"`), Base64 malformado, o contenido cuya firma binaria no corresponde a la extensión (ej. `"fake.png"` con `<script>alert(1)</script>`) reciben `400` con mensaje estático en castellano sin reflejar el nombre del archivo ni escribir en disco.

- **CA-5 (`Query.usuarios` devuelve el listado seguro sin exponer `password`):**  
  **Dado** usuarios persistidos en la tabla `usuarios` con distintos roles y contraseñas hasheadas con `bcryptjs`,  
  **Cuando** un `ADMIN` ejecuta `query { usuarios { id usuario rol } }`,  
  **Entonces** devuelve todos los usuarios ordenados por `id` ascendente con `id` en string, `usuario` igual al `username` y `rol` mapeado al enum en mayúsculas (`ADMIN`, `BARISTA`, `MOZO`, `CLIENTE`), sin exponer jamás el campo `password` ni el hash almacenado; y cualquier consulta que solicite `password` falla en validación estática de esquema con `GRAPHQL_VALIDATION_FAILED`.

- **CA-6 (`Mutation.cambiarRol` actualiza solo `rol`, valida IDs y maneja inexistentes):**  
  **Dado** un `ADMIN` autenticado y otro usuario existente en la base de datos (por ejemplo `id: 3`, `username: "barista"`, `rol: "barista"`, `nombre: "Barista"`, `password: <hash>`),  
  **Cuando** ejecuta `cambiarRol(usuarioId: "3", rol: MOZO)`,  
  **Entonces** el servicio actualiza **únicamente** la columna `rol` (conservando intactos `username`, `nombre` y `password`) y devuelve `{ id: "3", usuario: "barista", rol: "MOZO" }`;  
  **Y cuando** envía `usuarioId` no numérico o inválido (`"abc"`, `"0"`, `"-1"`, `"1.5"`, `""`, `"2147483648"`) recibe `BAD_USER_INPUT` (`"El identificador de usuario es inválido."`);  
  **Y cuando** envía un `usuarioId` entero positivo válido que no existe en `usuarios` (por ejemplo `"99999"`) recibe `NOT_FOUND` (`"El usuario solicitado no existe."`).

- **CA-7 (`Query.reportePorOrigen` agrupa ventas por origen excluyendo pastelería y cancelados):**  
  **Dado** pedidos en la base de datos con productos de variedades `Brasil`, `Colombia`, `Etiopía` y productos de pastelería (`variedad = NULL`), incluyendo al menos un pedido con estado `CANCELADO` o `cancelado` y un origen sin ventas,  
  **Cuando** un `ADMIN` ejecuta `query { reportePorOrigen { origen unidades facturado } }` sin filtros,  
  **Entonces** devuelve únicamente los orígenes con ventas no canceladas, ordenados alfabéticamente (`Brasil`, `Colombia`, `Etiopía` según corresponda), excluyendo pastelería y pedidos cancelados, con `unidades` y `facturado` como enteros (`Int`).

- **CA-8 (`Query.reportePorOrigen` filtra por fechas inclusivas en `-03:00` y rechaza fechas inválidas):**  
  **Dado** pedidos creados en distintas fechas y horarios (incluido un pedido creado el `2026-06-15` a las `23:30:00-03:00`, equivalente a `2026-06-16T02:30:00.000Z`),  
  **Cuando** un `ADMIN` ejecuta `reportePorOrigen(desde, hasta)` con fechas `YYYY-MM-DD` válidas (ambas, solo `desde`, solo `hasta`, o `null`),  
  **Entonces** incluye ambos extremos en hora Argentina (`-03:00`) de modo que el pedido de las `23:30-03:00` del `2026-06-15` se computa en `2026-06-15` y no en `2026-06-16`;  
  **Y cuando** envía una fecha inexistente (`"2026-02-30"`), un formato inválido (`""`, `" 2026-06-15 "`, `"15/06/2026"`) o `desde > hasta` (`desde: "2026-06-20", hasta: "2026-06-10"`),  
  **Entonces** rechaza la operación con `extensions.code: "BAD_USER_INPUT"` y mensaje estático en castellano sin reflejar las fechas enviadas.

- **CA-9 (`Mutation.probarConexion` con host permitido ejecuta `spawn` sin shell y maneja éxito, error y timeout):**  
  **Dado** un usuario `ADMIN` autenticado y un ejecutor `spawn` simulado,  
  **Cuando** ejecuta `probarConexion(host)` con cualquiera de los hosts permitidos (`"127.0.0.1"`, `"localhost"`, `"google.com"`, `"8.8.8.8"`),  
  **Entonces** se invoca `spawn('ping', ['-c', '3', host], { shell: false })`:
  - devuelve `true` si el proceso cierra con código `0`;
  - devuelve `false` si cierra con código distinto de `0` o emite evento `'error'`;
  - devuelve `false` y llama a `proc.kill()` si transcurren `5000` ms (`TIMEOUT_PING_MS`) sin cierre, resolviendo una única vez.

---

## 5. Contrato de Errores Esperados

| Operación / Escenario | Código (`extensions.code` o HTTP) | Mensaje al cliente (castellano) |
|---|---|---|
| Cualquier operación GraphQL admin sin sesión (`context.usuario === null`) | `UNAUTHENTICATED` | `"Necesitás iniciar sesión para realizar esta operación."` |
| Cualquier operación GraphQL admin con rol `CLIENTE`, `BARISTA` o `MOZO` | `FORBIDDEN` | `"No tenés permisos para realizar esta operación."` |
| `cambiarRol` con `usuarioId` igual a `context.usuario.id` | `BAD_USER_INPUT` | `"No podés modificar tu propio rol."` |
| `cambiarRol` con `usuarioId` no numérico, `<= 0`, decimal, vacío o `> 2147483647` | `BAD_USER_INPUT` | `"El identificador de usuario es inválido."` |
| `cambiarRol` con `usuarioId` válido inexistente | `NOT_FOUND` | `"El usuario solicitado no existe."` |
| `reportePorOrigen` con `desde` o `hasta` en formato distinto de `YYYY-MM-DD` o vacío/espacios | `BAD_USER_INPUT` | `"La fecha debe tener formato YYYY-MM-DD."` |
| `reportePorOrigen` con fecha inexistente en calendario (ej. `2026-02-30`) | `BAD_USER_INPUT` | `"La fecha indicada no existe en el calendario."` |
| `reportePorOrigen` con `desde` posterior a `hasta` | `BAD_USER_INPUT` | `"La fecha 'desde' no puede ser posterior a la fecha 'hasta'."` |
| `probarConexion` con `host` fuera de la lista blanca o con metacaracteres | `BAD_USER_INPUT` | `"El host indicado no está permitido."` |
| Consulta de campo inexistente (ej. `Usuario.password`) | `GRAPHQL_VALIDATION_FAILED` | *(Error estándar de validación SDL de GraphQL)* |
| Excepción inesperada en GraphQL | `INTERNAL_SERVER_ERROR` | `"Ocurrió un error interno."` *(enmascarado por `formatearErrorGraphQL`)* |
| `POST /api/admin/imagenes` sin sesión / sin rol `admin` | HTTP `401` / `403` | `"Necesitás iniciar sesión."` / `"No tenés permisos para esta operación."` |
| `POST /api/admin/imagenes` sin token CSRF válido | HTTP `403` | `"Token CSRF inválido"` |
| `POST /api/admin/imagenes` sin archivo o sin `nombre`/`contenidoBase64` | HTTP `400` | `"Falta el archivo."` |
| `POST /api/admin/imagenes` con `nombre` inválido o *path traversal* | HTTP `400` | `"Nombre de archivo inválido."` |
| `POST /api/admin/imagenes` con extensión fuera de lista blanca | HTTP `400` | `"Extensión no permitida."` |
| `POST /api/admin/imagenes` con Base64 malformado | HTTP `400` | `"Contenido Base64 inválido."` |
| `POST /api/admin/imagenes` con firma binaria (*magic bytes*) incompatible con la extensión | HTTP `400` | `"El contenido del archivo no coincide con la extensión declarada."` |
| `POST /api/admin/imagenes` con archivo > 5 MB (o > 1 MB en body HTTP actual) | HTTP `400` (handler) / `413` (`express.json` global) | `"Archivo demasiado grande."` *(o error `413` de Express en peticiones > 1 MB)* |

---

## 6. Limitaciones Conocidas

1. **Límite global de `express.json({ limit: '1mb' })` en `src/app.ts` frente al tope de 5 MB en `POST /api/admin/imagenes`:**  
   En `src/app.ts`, el middleware global `express.json({ limit: '1mb' })` se registra antes de montar `/api/admin`. En consecuencia, aunque `/api/admin/subir-archivo` y `/api/admin/imagenes` declaran `express.json({ limit: '8mb' })` a nivel de ruta, cualquier petición HTTP con cuerpo JSON superior a 1 MB es rechazada previamente por Express con estado `413 Payload Too Large`, haciendo inalcanzable el tope de 5 MB decodificados por HTTP. Dado que `src/app.ts` no se modifica en esta unidad, esta restricción se deja documentada y su ajuste corresponde a la rama `020` (`feat/020-falla-32-tamano-y-limpieza-rest`).
2. **Comportamiento de `probarConexion` en desarrollo local sobre Windows:**  
   Respetando `AGENTS.md` §6.7, el servicio ejecuta `spawn('ping', ['-c', '3', host], { shell: false })` sin bifurcación por sistema operativo. El entorno objetivo de ejecución es Docker (Linux); en desarrollo local sobre Windows el comando `ping -c` no es válido y `probarConexion` devolverá `false` cuando se ejecute contra el binario real (en la suite automatizada `spawn` se simula mediante el `ejecutor` inyectado).
3. **Dependencia de integración previa de la rama `002` (`feat/002-sesion-login-logout-yo`):**  
   Para evitar duplicar `aUsuarioGraphQL` y `mapearRolAGraphQL`, `admin.resolvers.ts` importa `aUsuarioGraphQL` directamente desde `./usuario.resolvers` (introducido por la rama `002`). La etapa de especificación y la escritura de tests en fase roja no dependen de que `002` esté en `develop`, pero la implementación en fase verde (`feat`) requiere que `002` esté integrada en `develop` antes de compilar y ejecutar en verde.
