# REST vs. GraphQL — Comparativa Técnica en Cafetería Origen

> Análisis comparativo basado en la migración real de **Cafetería Origen** desde la API REST del TP4 (`/api/productos`, `/api/pedidos`, `/api/auth/*`, `/api/comentarios`, `/api/reportes/*`) hacia el endpoint único GraphQL (`POST /graphql`) con Apollo Server 4.

## Índice de la Comparativa

| # | Dimensión comparada | Rama / Responsable | Estado |
|---|---|---|---|
| **1** | Caché HTTP (REST `GET` vs. GraphQL `POST /graphql`) | `docs/023-cierre-belardinelli` — Marianela Belardinelli | Documentada en este archivo |
| **2** | Códigos de estado HTTP vs. contrato de errores GraphQL (`extensions.code`) | `docs/023-cierre-belardinelli` — Marianela Belardinelli | Documentada en este archivo |
| **3** | Subida de archivos y excepción REST (`POST /api/admin/imagenes`) | `docs/024-cierre-dabus` — Julieta Dabús | Documentada en este archivo |
| **4** | Medición real en DevTools (antes REST vs. después GraphQL: requests, bytes y *overfetching*) | `docs/024-cierre-dabus` — Julieta Dabús | Documentada en este archivo |

---

## 1. Caché HTTP: REST (`GET`) vs. GraphQL (`POST /graphql`)

### 1.1 Qué ofrecía REST de forma nativa en el TP4

En la arquitectura REST anterior, cada recurso de lectura tenía una **URL estable e identificable** accedida mediante el método seguro e idempotente `GET`:

- `GET /api/productos?tipo=espresso&origen=colombia`
- `GET /api/productos/4`
- `GET /api/comentarios`

Al viajar los parámetros de consulta en la URL y usar `GET`, la infraestructura estándar de la web (caché del navegador, proxies intermedios como Nginx/Varnish y CDNs como Cloudflare o Fastly) puede almacenar y revalidar respuestas automáticamente mediante cabeceras HTTP (`Cache-Control: public, max-age=60`, `ETag`, `If-None-Match` → `304 Not Modified`, `Vary`) sin escribir código de caché en el cliente ni en los resolvers.

### 1.2 Qué cambia al migrar a `POST /graphql`

En Cafetería Origen, todas las operaciones del frontend ([`src/public/js/graphql.js`](src/public/js/graphql.js)) viajan hacia una única ruta **`POST /graphql`** con `Content-Type: application/json` y `credentials: 'same-origin'`. Esto introduce tres diferencias estructurales respecto a la caché HTTP:

1. **Mismo endpoint y verbo no cacheable:** según RFC 9110/9111, las respuestas a `POST` no se cachean por defecto en navegadores ni CDNs, y el documento GraphQL (`query` + `variables`) viaja en el cuerpo JSON en lugar de formar parte de la clave URI.
2. **Mezcla de datos públicos y privados en una misma operación:** una consulta GraphQL puede pedir simultáneamente datos públicos compartibles (`productos`, `resenas`) y datos privados dependientes de la cookie `sid` (`yo`, `pedidos`), impidiendo aplicar una única cabecera `Cache-Control: public` a toda la respuesta sin riesgo de filtrar sesiones ajenas.
3. **Granularidad de selección variable:** dos clientes pueden solicitar el mismo recurso con conjuntos distintos de campos (por ejemplo, `index.html` pide `productos` sin `gramosCafe`, mientras el panel administrativo podría pedir otros campos), por lo que la clave de caché ya no depende solo del identificador del recurso sino también del árbol de selección.

### 1.3 Qué hace Cafetería Origen hoy y cómo se resuelve en producción

- **Deduplicación por petición en el servidor (`DataLoader`):** [`src/graphql/loaders.ts`](src/graphql/loaders.ts) instancia `DataLoader` frescos dentro de `crearContexto(req, res)` ([`src/graphql/contexto.ts`](src/graphql/contexto.ts)). Esto elimina el problema **N+1** agrupando lecturas repetidas de productos, mesas e ítems dentro de la misma petición HTTP, pero **no** es una caché entre usuarios ni entre requests (evitando fugas de datos entre sesiones).
- **Caché de activos estáticos y subidas:** Express continúa sirviendo `/uploads` y `src/public/` mediante `express.static` ([`src/app.ts`](src/app.ts)) con `ETag` y `Last-Modified` nativos.
- **Estrategias en un proyecto GraphQL real en producción:**
  - **Automatic Persisted Queries (APQ) sobre `GET`:** el cliente envía únicamente el hash SHA-256 de la consulta y sus variables en la *query string* de `GET /graphql` (junto con cabecera anti-CSRF `Apollo-Require-Preflight`), recuperando la capacidad de cachear en CDN/reverse proxy las lecturas públicas (como el catálogo del menú).
  - **Response Caching con directivas `@cacheControl`:** anotar campos públicos (`maxAge: 60, scope: PUBLIC`) y privados (`scope: PRIVATE`) para almacenar respuestas completas en Redis sólo cuando ningún campo de la operación sea privado.
  - **Caché normalizada en cliente:** clientes como Apollo Client, urql o Relay indexan cada entidad por `__typename` + `id` en memoria del navegador, actualizando múltiples vistas automáticamente cuando una mutación (como `cambiarEstadoPedido`) devuelve el objeto modificado.

| Dimensión | REST (TP4) | GraphQL en Cafetería Origen (`POST /graphql`) | Solución en producción GraphQL |
|---|---|---|---|
| **Clave de caché HTTP** | Método `GET` + URL + *query string* | No aplica por defecto (`POST` + body JSON) | APQ sobre `GET` (hash en URL) + CDN |
| **Revalidación nativa (`ETag`/`304`)** | Automática por recurso | Solo en estáticos (`/`, `/uploads`), no en `/graphql` | Response cache en borde/Redis + `@cacheControl` |
| **Deduplicación intra-request** | Manual en cada endpoint | Automática por petición vía `DataLoader` fresco | `DataLoader` por request + caché distribuida |
| **Coherencia entre vistas en cliente** | Invalidación manual por URL | Recarga explícita tras mutación en Vanilla JS | Caché normalizada por `__typename` + `id` |

---

## 2. Códigos de Estado HTTP vs. Contrato de Errores GraphQL (`extensions.code`)

### 2.1 Modelo REST (TP4) vs. Modelo GraphQL

En la API REST del TP4, el **código de estado HTTP** era el canal principal para distinguir éxito y tipo de fallo (`200`, `201`, `400`, `401`, `403`, `404`, `429`, `500`), lo que permitía que `fetch` detectara cualquier error únicamente consultando `response.ok`, y que los logs de acceso HTTP (Nginx, balanceadores, APM) clasificaran automáticamente los incidentes por familia `2xx`/`4xx`/`5xx`.

En GraphQL, el transporte HTTP y el resultado de la operación están **desacoplados**: una petición sintácticamente válida que entra en el motor de ejecución de Apollo Server devuelve habitualmente **HTTP `200 OK`** con un sobre JSON `{ "data": ..., "errors": [...] }`. Esto responde a que una misma operación puede ejecutar múltiples campos raíz y devolver **datos parciales** junto con errores específicos localizados en `errors[i].path`.

### 2.2 Dos capas de respuesta en Cafetería Origen

En [`src/app.ts`](src/app.ts), [`src/graphql/seguridad.ts`](src/graphql/seguridad.ts) y [`src/graphql/errores.ts`](src/graphql/errores.ts), Cafetería Origen combina ambas capas de manera determinista:

1. **Capa de borde HTTP (rechazos antes de ejecutar resolvers — HTTP `4xx` reales):**
   - **`HTTP 405 Method Not Allowed` (`rechazarMutacionesPorGet`):** bloquea mutaciones enviadas por `GET /graphql` con `extensions.code: "BAD_USER_INPUT"`.
   - **`HTTP 400 Bad Request` (`protegerCsrfGraphQL`, `rechazarBatchingHttp` y `csrfPrevention`):** rechaza peticiones `POST` con `Content-Type` simple sin preflight o no JSON (`BAD_REQUEST`), `GET` sin preflight (`BAD_REQUEST`), y arreglos JSON de batching HTTP (`BAD_USER_INPUT`).
   - **`HTTP 413 Payload Too Large` (`manejarErrorTamanoGraphQL`):** rechaza cuerpos mayores a `100 KB` (`BAD_REQUEST`) antes de llegar al parser GraphQL.
2. **Capa de validación y ejecución GraphQL (`formatearErrorGraphQL` + `src/graphql/errores.ts`):**
   - Todos los errores controlados de validación, negocio, autenticación, autorización y seguridad AST salen en `errors[]` con mensaje seguro en castellano (sin reflejar la entrada del usuario ni `stacktrace`) y un código semántico tipado en `extensions.code`.
   - Apollo Server 4 pisa `extensions.code` a `GRAPHQL_VALIDATION_FAILED` en errores emitidos por `validationRules`; por eso `limiteDeAlias`, `limiteDeProfundidad` y `limiteDeCosto` utilizan el puente interno `codigoSeguridad`, que `formatearErrorGraphQL` restituye como `BAD_USER_INPUT` o `TOO_MANY_REQUESTS` limpiando el campo interno antes de responder.

| `extensions.code` | Equivalente REST (TP4) | HTTP observado en `/graphql` | Casos concretos en Cafetería Origen |
|---|---|---|---|
| `BAD_USER_INPUT` | `400 Bad Request` | `200` (ejecución/AST) · `400` (batching) · `405` (`GET` mutación) | Fallo Zod (`crearPedido`, `crearResena`, `limit: 500`), transición inválida, mesa/producto inexistente, > 5 alias (Falla #26), profundidad > 6 (Falla #27), auto-cambio de rol (Falla #19). |
| `NOT_FOUND` | `404 Not Found` | `200` | `cambiarEstadoPedido` o `cambiarRol` sobre un `id` inexistente *(mientras `Query.producto(id)` y `Query.pedido(id)` devuelven `data: null` sin error)*. |
| `UNAUTHENTICATED` | `401 Unauthorized` | `200` | Operaciones protegidas sin cookie `sid` (`pedidos`, `usuarios`, `reportePorOrigen`, `cambiarEstadoPedido`, `cambiarRol`, `probarConexion`) o credenciales inválidas en `login`. |
| `FORBIDDEN` | `403 Forbidden` | `200` | Sesión activa con rol insuficiente (ej. `CLIENTE` consultando `pedidos`, `usuarios`, `reportePorOrigen` o `Mesa.pedidos` — Falla #30). |
| `TOO_MANY_REQUESTS` | `429 Too Many Requests` | `200` | Rate limit en `Mutation.login` (5 fallos/cuenta o 10/IP en 15 min — Falla #12/#26) o presupuesto de costo > `1000` (Falla #28). |
| `GRAPHQL_VALIDATION_FAILED` / `GRAPHQL_PARSE_FAILED` | `400 Bad Request` | `400` / `200` | Introspección deshabilitada en producción (Falla #25) o consulta inválida con sugerencias suprimidas en producción (Falla #31). |
| `BAD_REQUEST` | `400` / `413` | `400` (CSRF / no-JSON) · `413` (> 100 KB) | Bloqueo anti-CSRF (Falla #8/#29) y exceso de tamaño del body (Falla #32). |
| `INTERNAL_SERVER_ERROR` | `500 Internal Server Error` | `200` / `500` | Cualquier excepción no controlada: enmascarada siempre como `"Ocurrió un error interno."` sin stack trace ni detalles SQL. |

### 2.3 Impacto práctico en el cliente y en observabilidad

- **En el frontend ([`src/public/js/graphql.js`](src/public/js/graphql.js)):** depender de `respuesta.ok` es un bug clásico al migrar desde REST. Por eso `consultar(operacion, variables)` parsea el JSON y **verifica `Array.isArray(cuerpo.errors) && cuerpo.errors.length > 0` antes de revisar `respuesta.ok`**, lanzando `ErrorGraphQL` con `code` (`extensions.code`), `status` y el mensaje seguro para renderizar con `textContent` (preservando el estado local de la interfaz, por ejemplo sin vaciar el carrito en `app.js` si `crearPedido` falla).
- **En monitoreo y alertas (producción):** un tablero que sólo alerta por HTTP `5xx` quedaría ciego ante errores `INTERNAL_SERVER_ERROR` o picos de `TOO_MANY_REQUESTS`/`FORBIDDEN` devueltos con HTTP `200`. En producción es indispensable registrar métricas estructuradas por `operationName` y `extensions.code` mediante plugins de ciclo de vida de Apollo Server (`didEncounterErrors`).

---

## 3. Subida de Archivos y Excepción REST (`POST /api/admin/imagenes`)

### 3.1 Por qué la subida de imágenes quedó como excepción REST

La consigna del proyecto mantiene la subida de archivos como excepción REST (`POST /api/admin/imagenes`) en lugar de forzarla dentro de `POST /graphql` porque trasladar binarios a GraphQL introduce riesgos de seguridad y complejidad operativa innecesarios:

1. **Fuera de la especificación estándar de GraphQL:** GraphQL define ejecución sobre documentos textuales y transporte JSON; la subida de archivos depende de especificaciones de terceros (`graphql-multipart-request-spec` sobre `multipart/form-data`) que agregan librerías de parseo adicionales sobre el mismo endpoint.
2. **Conflicto con el límite de `100 KB` de `/graphql` (Falla #32):** [`src/app.ts`](src/app.ts) protege el parser GraphQL con `express.json({ limit: LIMITE_BODY_GRAPHQL })` (`LIMITE_BODY_GRAPHQL = '100kb'`, `MAX_BYTES_BODY_GRAPHQL = 100 * 1024` bytes en [`src/graphql/seguridad.ts`](src/graphql/seguridad.ts)). Subir ese tope a varios megabytes para admitir imágenes debilitaría la defensa contra documentos GraphQL gigantes en todas las consultas y mutaciones.
3. **Superficie CSRF con `multipart/form-data` (Fallas #8 y #29):** `multipart/form-data` es un `Content-Type` simple capaz de enviarse desde un `<form>` HTML de terceros sin *preflight* CORS. En `/graphql`, [`protegerCsrfGraphQL`](src/graphql/seguridad.ts) (`CONTENT_TYPES_SIMPLES_SIN_PREFLIGHT`) y `csrfPrevention: true` en Apollo Server 4 bloquean deliberadamente ese tipo de contenido; habilitarlo en el endpoint único abriría un vector CSRF en toda la API.
4. **Consumo de memoria y aislamiento de recursos:** aceptar cuerpos de varios megabytes dentro del pipeline de `/graphql` obligaría a parsear grandes cargas antes de resolver la operación y validar permisos en el resolver.

Con la separación aplicada tras la rama `020` ([`specs/020-falla-32-tamano-y-limpieza-rest/spec.md`](specs/020-falla-32-tamano-y-limpieza-rest/spec.md)), los dos canales quedan desacoplados en [`src/app.ts`](src/app.ts):

- **`POST /graphql`** conserva `express.json({ limit: LIMITE_BODY_GRAPHQL })` (`100kb`) y rechaza cuerpos no JSON antes de parsear.
- **`POST /api/admin/imagenes`** (junto con `GET /api/csrf-token` como parte inseparable de su protección CSRF y `GET /api/salud` como healthcheck) aplica su propio parser `express.json({ limit: '8mb' })` **solo después** de comprobar CSRF, sesión y rol `admin`, una vez retirado el antiguo parser global `express.json({ limit: '1mb' })` que bloqueaba imágenes válidas mayores a `1 MB` ([`specs/017-administracion/spec.md`](specs/017-administracion/spec.md) §6.1).

### 3.2 Cadena de middlewares y respuestas de `POST /api/admin/imagenes`

En [`src/routes/admin.routes.ts`](src/routes/admin.routes.ts) (`router.post('/imagenes', ...)`), la ruta ejecuta seis eslabones en orden estricto:

| Orden | Middleware / Handler | Archivo | Qué valida | Respuesta ante rechazo |
|---|---|---|---|---|
| **1** | `validarCsrf` | [`src/middleware/csrf.ts`](src/middleware/csrf.ts) | Comprueba el token anti-CSRF (`X-CSRF-Token` contra `sesion.csrfToken` o cookie `csrf_temp`) y valida la cabecera `Origin`/`Referer` contra el origen permitido (`APP_ORIGIN` o `http://localhost:${APP_PORT \|\| 8090}`). Al correr antes de `express.json`, el token debe viajar en `X-CSRF-Token`. | HTTP `403` `{ "error": "Token CSRF inválido" }` o HTTP `403` `{ "error": "Origen no permitido" }` |
| **2** | `requiereSesion` | [`src/middleware/auth.ts`](src/middleware/auth.ts) | Verifica la cookie `sid` activa mediante `obtenerSesion(req)` y carga `req.usuario` y `req.sesion`. | HTTP `401` `{ "error": "Necesitás iniciar sesión." }` |
| **3** | `requiereRol('admin')` | [`src/middleware/auth.ts`](src/middleware/auth.ts) | Exige que `req.usuario.rol` sea `'admin'`. | HTTP `403` `{ "error": "No tenés permisos para esta operación." }` *(HTTP `401` si falta `req.usuario`)* |
| **4** | `express.json({ limit: '8mb' })` | [`src/routes/admin.routes.ts`](src/routes/admin.routes.ts) + [`src/middleware/errores.ts`](src/middleware/errores.ts) | Parsea el cuerpo JSON únicamente para peticiones autenticadas como `admin` con CSRF válido, acotando el transporte Base64 a `8 MB`. | HTTP `413` `{ "error": "La solicitud supera el tamaño máximo permitido." }` (`MENSAJE_TAMANO_EXCEDIDO_GENERAL` en `manejadorErrores`) |
| **5** | `validarFirmaImagen` | [`src/routes/admin.routes.ts`](src/routes/admin.routes.ts) | Decodifica `contenidoBase64` y comprueba los *magic bytes* reales mediante `tieneFirmaBinariaValida(ext, buffer)` para `.png`, `.jpg`/`.jpeg`, `.gif`, `.webp` y `.pdf` (si falla una validación previa del TP4, delega a `manejarSubidaArchivo` para conservar el orden de mensajes). | HTTP `400` `{ "error": "El contenido del archivo no coincide con la extensión declarada." }` |
| **6** | `manejarSubidaArchivo` | [`src/routes/admin.routes.ts`](src/routes/admin.routes.ts) | Valida presencia de `nombre` y `contenidoBase64`, ausencia de *path traversal* (`path.basename(nombre) === nombre` y sin `'..'`), extensión en `EXTENSIONES_PERMITIDAS` (`.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`, `.pdf`), formato `REGEX_BASE64` y tamaño decodificado `<= 5 * 1024 * 1024` (`5 MB`). Luego escribe en `config.uploadsDir` y devuelve HTTP `200` `{ "mensaje": "Archivo subido.", "url": "/uploads/<nombre>", "bytes": <n> }`. | HTTP `400` `{ "error": "Falta el archivo." }` · `"Nombre de archivo inválido."` · `"Extensión no permitida."` · `"Contenido Base64 inválido."` · `"Archivo demasiado grande."` |

### 3.3 Cómo la consume el frontend

En [`src/public/js/admin.js`](src/public/js/admin.js), `subirImagenConCliente` lee el archivo seleccionado con `FileReader.readAsDataURL`, extrae el payload Base64 mediante `extraerBase64DeDataUrl` y delega en **`subirImagenAdmin({ nombre, contenidoBase64 })`** de [`src/public/js/graphql.js`](src/public/js/graphql.js), que es el único módulo del frontend autorizado a invocar `fetch` y el único flujo cliente fuera de `POST /graphql`:

1. `subirImagenAdmin` solicita primero el token anti-CSRF a través de `obtenerTokenCsrfOpcional()` (`fetch(ENDPOINT_CSRF_TOKEN, { credentials: 'same-origin' })` → `GET /api/csrf-token`).
2. A continuación envía `fetch(ENDPOINT_IMAGENES_ADMIN, ...)` (`POST /api/admin/imagenes`) con `credentials: 'same-origin'` (adjuntando la cookie de sesión `sid`), `Content-Type: application/json`, cabecera `X-CSRF-Token` y cuerpo JSON `{ nombre, contenidoBase64 }`.
3. Si `!respuesta.ok`, traduce `cuerpo.error` a una instancia de `ErrorGraphQL` para que `admin.js` muestre el mensaje con `textContent` de forma uniforme con el resto del panel.

### 3.4 Qué se ganó y qué se perdió con esta excepción

- **Qué se ganó:** todo el resto de la aplicación opera bajo un único contrato SDL tipado (`src/graphql/schema.graphql` + `npm run codegen`) con el límite estricto de `100 KB` y protección CSRF sin `multipart` en `/graphql`, mientras que las imágenes conservan sus defensas del TP4 reforzadas con validación de firma binaria (*magic bytes*) y un límite de `8 MB` que solo se alcanza tras pasar CSRF, sesión y rol `admin`.
- **Qué se perdió:** una ruta queda fuera del esquema GraphQL (no aparece en la introspección de desarrollo ni genera tipos con Codegen), requiere mantener `GET /api/csrf-token` y `src/middleware/csrf.ts` únicamente para este caso, conserva tests propios sobre REST (`tests/graphql/017-administracion.http.test.ts` y `020-falla-32-tamano-y-limpieza-rest.http.test.ts`) y responde con formato de error REST (`{ "error": "..." }` + códigos HTTP `400`/`401`/`403`/`413`) distinto del contrato `{ "data": null, "errors": [...] }` de GraphQL.

---

## 4. Medición Real en DevTools: Pantalla de Pedidos Antes (REST) y Después (GraphQL)

### 4.1 Condiciones de medición y recorrido

Ambas mediciones se realizaron en **Google Chrome** (DevTools, pestaña **Red**) con **Conservar registro** e **Inhabilitar la memoria caché** activadas, filtro **Fetch/XHR**, perfil de red **"No hay limitación"** y **sin sesión iniciada**. El recorrido ejecutado fue idéntico en las dos versiones: recargar con `F5`, agregar `2` expresos medianos de Colombia y `1` muffin de chocolate al carrito, seleccionar **mesa 4** y enviar el pedido (total **`$ 17.220`**).

- **ANTES (REST — cierre del TP4, commit `88d52e5`):** levantado el `18/12/2026` en una copia aparte mediante `git worktree` y Docker. Generó el **Pedido #2** (`$ 17.220`). Resultado en Red: **`4` peticiones Fetch/XHR**, **`9,7 kB` transferidos**, **`DOMContentLoaded` `146 ms`**. La versión REST no contaba con la sección *"Seguí tu pedido"*.
  1. `GET productos` — HTTP `200` — `6,6 kB` — `48 ms` *(carga inicial)*
  2. `GET comentarios` — HTTP `200` — `0,9 kB` — `42 ms` *(carga inicial)*
  3. `GET csrf-token` — HTTP `200` — `1,0 kB` — `38 ms` *(antes de enviar)*
  4. `POST pedidos` — HTTP `201` — `1,2 kB` — `39 ms` *(enviar)*
- **DESPUÉS (GraphQL — `develop` en `6f0577b`):** medido el `19/12/2026` en Docker. Generó el **Pedido #1** (`$ 17.220`). Resultado en Red: **`3` peticiones Fetch/XHR**, **`6,6 kB` transferidos**, **`DOMContentLoaded` `390 ms`**. Todas viajaron como `POST /graphql` con HTTP `200` e iniciador `graphql.js:29`:
  1. `ListarProductosMenu` — `4,8 kB` — `31 ms` *(carga inicial; pide `id`, `tipo`, `nombre`, `tamanio`, `precio` y `variedad { nombre descripcion }`, omitiendo `gramosCafe`)*
  2. `ListarResenas` — `0,9 kB` — `33 ms` *(carga inicial)*
  3. `CrearPedido` — `1,0 kB` — `149 ms` *(enviar; variables `{ "input": { "mesaId": 4, "items": [ { "productoId": "5", "cantidad": 2 }, { "productoId": "19", "cantidad": 1 } ] } }`, las mismas del ejemplo de la consigna)*
  - **Operación adicional sin equivalente en REST:** `ConsultarPedido` (`"Seguí tu pedido"`) — `1,2 kB` — `115 ms`, que obtiene en una sola petición el pedido, su mesa, los ítems y el nombre de cada producto.

### 4.2 Tabla comparativa de la pantalla de pedidos

| Dimensión medida | Antes — REST (`88d52e5`, `18/12/2026`) | Después — GraphQL (`6f0577b`, `19/12/2026`) | Diferencia observada |
|---|---|---|---|
| **Peticiones Fetch/XHR del flujo** | `4` (`GET productos`, `GET comentarios`, `GET csrf-token`, `POST pedidos`) | `3` (`ListarProductosMenu`, `ListarResenas`, `CrearPedido` sobre `POST /graphql`) | `-1` petición (`-25%`) |
| **Total transferido (Fetch/XHR)** | `9,7 kB` | `6,6 kB` | `-3,1 kB` (`-32%`) |
| **Carga del menú** | `GET productos` — `6,6 kB` (`48 ms`) | `ListarProductosMenu` — `4,8 kB` (`31 ms`) | `-1,8 kB` (`-27%`) por selección mínima |
| **Carga de reseñas / comentarios** | `GET comentarios` — `0,9 kB` (`42 ms`) | `ListarResenas` — `0,9 kB` (`33 ms`) | Igual volumen (`0,9 kB`) |
| **Obtención de token CSRF** | `GET csrf-token` — `1,0 kB` (`38 ms`) | No requerida (`0 kB`) | Eliminada en `/graphql` |
| **Creación del pedido (`$ 17.220`)** | `POST pedidos` — HTTP `201` — `1,2 kB` (`39 ms`) | `CrearPedido` — HTTP `200` — `1,0 kB` (`149 ms`) | `-0,2 kB`; código HTTP `200` en lugar de `201` |
| **`DOMContentLoaded`** | `146 ms` | `390 ms` | `+244 ms` *(no atribuible a la API; ver §4.3)* |
| **Seguimiento de pedido (extra)** | No existía en REST | `ConsultarPedido` — `1,2 kB` (`115 ms`) | Pedido + mesa + ítems + nombres en 1 request |

### 4.3 Análisis de los datos medidos

1. **Por qué desaparece `GET csrf-token`:** en la versión REST del TP4, el cliente debía pedir primero un token sincronizador a `GET /api/csrf-token` antes de enviar `POST /api/pedidos`. En GraphQL, la protección anti-CSRF exige que toda petición `POST /graphql` use `Content-Type: application/json` (un tipo no simple que fuerza *preflight* CORS y no puede enviarse desde un `<form>` de terceros) o una cabecera de *preflight* permitida (`Apollo-Require-Preflight` / `X-Apollo-Operation-Name`). Esta defensa se implementa en dos capas: [`protegerCsrfGraphQL`](src/graphql/seguridad.ts) (montado antes de `express.json` en [`src/app.ts`](src/app.ts)) y `csrfPrevention: true` en `crearServidorApollo` ([`src/graphql/servidor.ts`](src/graphql/servidor.ts)), complementadas por la cookie `sid` con `SameSite: 'lax'` ([`src/middleware/sesion.ts`](src/middleware/sesion.ts)). Como `consultar()` en [`src/public/js/graphql.js`](src/public/js/graphql.js) (línea `32`) envía siempre `'Content-Type': 'application/json'`, el viaje previo a `csrf-token` deja de ser necesario.
2. **Por qué el menú pesa menos (`4,8 kB` vs. `6,6 kB`):** según se verificó sobre el commit `88d52e5` (`catalogo.service.ts` y `productos.routes.ts`), `GET /api/productos` ejecutaba `SELECT * FROM productos` y devolvía todas las columnas de la tabla `productos` (`id`, `nombre`, `tipo`, `variedad`, `tamano`, `gramos`, `precio_base`, `precio_por_gramo`, `descripcion` y `activo`) más `precio` (`{ ...p, precio: calcularPrecio(p) }`), envueltas en `res.json({ productos, filtros: { tipo, variedad, q }, total })` junto con el eco de los filtros y el total. En cambio, `QUERY_LISTAR_PRODUCTOS_MENU` en [`src/public/js/app.js`](src/public/js/app.js) selecciona únicamente los campos que las tarjetas renderizan (`id`, `tipo`, `nombre`, `tamanio`, `precio` y `variedad { nombre descripcion }`) y omite `gramosCafe` y el resto de los atributos internos, reduciendo el *overfetching*.
3. **Interpretación de `DOMContentLoaded` (`390 ms` vs. `146 ms`) y por qué no se toma `"Finalizar"`:** `DOMContentLoaded` mide el tiempo de carga y parseo del HTML y los scripts estáticos del documento (incluidos los módulos ES `graphql.js` y `app.js`), no el tiempo de respuesta de las peticiones a la API; además, una única medición en Docker local tiene variabilidad de contenedor/SO y no alcanza para sacar conclusiones de rendimiento temporal. Tampoco se utiliza la métrica **"Finalizar"** (*Finish*) de DevTools porque engloba el tiempo que tarda la persona en armar el pedido a mano antes de presionar enviar.
4. **Complemento — Panel de administración (`/admin.html`, sesión de `ADMIN` y `F5`):**
   - **REST (`10/12/2026`):** `10` peticiones, `16,8 kB` transferidos, con `facturacion` y `mas-vendido` solicitadas dos veces al recargar.
   - **GraphQL (`18/12/2026`):** `3` peticiones (`SesionActualAdmin`, `ListarUsuariosAdmin`, `ReportePorOrigenAdmin`), `3,3 kB` transferidos, ninguna repetida.
   - **Salvedad metodológica obligatoria:** el panel migrado en la rama `021` (`src/public/admin.html` y [`src/public/js/admin.js`](src/public/js/admin.js)) tiene `3` vistas (usuarios, reporte por origen y herramientas de conexión/imágenes) y no carga productos, pedidos ni las métricas del resumen del TP4, por lo que una parte importante de la reducción de peticiones y bytes se explica porque la pantalla hace menos cosas que la versión REST original.

### 4.4 Qué se ganó y qué se perdió en la pantalla de pedidos

- **Qué se ganó:** menos peticiones en el flujo principal (`3` contra `4` al prescindir de `GET csrf-token`), menor volumen transferido (`6,6 kB` contra `9,7 kB`, especialmente en el menú sin *overfetching*), contrato tipado compartido entre frontend y backend y la capacidad de resolver pantallas compuestas como *"Seguí tu pedido"* (`ConsultarPedido`) en un único viaje de red combinando pedido, mesa, ítems y nombres de productos.
- **Qué se perdió:** en la pestaña Red todas las llamadas aparecen agrupadas bajo la misma URL `POST /graphql` con estado HTTP `200` (en lugar de rutas descriptivas y estados `200`/`201`), lo que obliga a inspeccionar el cuerpo JSON de la petición o la respuesta para identificar cada operación y dificulta el cacheo HTTP nativo por URL descrito en la Sección 1.
