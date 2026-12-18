# REST vs. GraphQL — Comparativa Técnica en Cafetería Origen

> Análisis comparativo basado en la migración real de **Cafetería Origen** desde la API REST del TP4 (`/api/productos`, `/api/pedidos`, `/api/auth/*`, `/api/comentarios`, `/api/reportes/*`) hacia el endpoint único GraphQL (`POST /graphql`) con Apollo Server 4.

## Índice de la Comparativa

| # | Dimensión comparada | Rama / Responsable | Estado |
|---|---|---|---|
| **1** | Caché HTTP (REST `GET` vs. GraphQL `POST /graphql`) | `docs/023-cierre-belardinelli` — Marianela Belardinelli | Documentada en este archivo |
| **2** | Códigos de estado HTTP vs. contrato de errores GraphQL (`extensions.code`) | `docs/023-cierre-belardinelli` — Marianela Belardinelli | Documentada en este archivo |
| **3** | Subida de archivos y excepción REST (`POST /api/admin/imagenes`) | `docs/024-cierre-dabus` — Julieta Dabús | *(Reservado para `docs/024-cierre-dabus`)* |
| **4** | Medición real en DevTools (antes REST vs. después GraphQL: requests, bytes y *overfetching*) | `docs/024-cierre-dabus` — Julieta Dabús | *(Reservado para `docs/024-cierre-dabus`)* |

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

<!-- Marcador reservado para Ola 5 — Julieta Dabús (docs/024-cierre-dabus): Subida de archivos (excepción REST POST /api/admin/imagenes) y Medición en DevTools (antes vs. después) -->
