# Especificación 020 — Falla #32 (Límite de Tamaño en GraphQL), Limpieza de Rutas REST y Auditoría `check:security`

**Rama de trabajo:** `feat/020-falla-32-tamano-y-limpieza-rest` (rama base: `develop`).

## 1. Contexto y Objetivo

Esta especificación cierra la migración de la API REST heredada del TP4 hacia el endpoint único GraphQL (`POST /graphql`) en **Cafetería Origen** (Rama 3.6 del plan del equipo), abordando tres ejes integrados:

1. **Falla #32 — Límite de tamaño de cuerpo en `POST /graphql`:** Proteger el parser GraphQL frente a documentos JSON gigantes mayores a `100 KB` (`102400` bytes), respondiendo de forma consistente con el contrato GraphQL en castellano (HTTP `413`, `extensions.code: "BAD_REQUEST"`) antes de invocar a Apollo Server ni tocar la base de datos.
2. **Eliminación completa de la API REST heredada y limpieza de código muerto:** Retirar las 6 rutas REST obsoletas (`auth`, `productos`, `pedidos`, `reportes`, `comentarios` y `debug`), depurar `src/routes/admin.routes.ts` para conservar únicamente `POST /api/admin/imagenes`, retirar los parsers globales innecesarios en `src/app.ts` y eliminar funciones de servicios y validación que solo eran consumidas por las rutas borradas.
3. **Actualización auditada de `scripts/check-security.ts` y retiro verificado de tests REST:** Redirigir los controles estáticos hacia la arquitectura GraphQL (`src/graphql/`, `src/services/` y `src/routes/admin.routes.ts`) alcanzando el **100% de controles críticos (37/37)** sin avisos nuevos (`0`), y retirar los 7 archivos heredados de `node --test` (junto con `tests/helpers.ts` y `scripts/setup-env-test.ts`) tras verificar la equivalencia test por test en `develop` y cubrir en esta rama los casos vigentes faltantes.

### Rutas HTTP que sobreviven en la aplicación

Además de los archivos estáticos en `src/public/` (`/`, `/barra.html`, `/admin.html`, `/js/*`, `/css/*`) y `/uploads/*`, permanecen operativas únicamente **4 rutas de API**:

| Método y ruta | Rol en la arquitectura | Justificación |
|---|---|---|
| `POST /graphql` *(y `GET /graphql` solo queries con preflight)* | Endpoint único de la API GraphQL | Contrato principal del TP Final (`AGENTS.md` §2.1). |
| `GET /api/salud` | Healthcheck de Docker | Excepción REST permanente del contrato y `AGENTS.md` §2.1. |
| `POST /api/admin/imagenes` | Subida segura de imágenes del panel | Excepción REST permanente con validaciones del TP4 + *magic bytes* (`017`). |
| `GET /api/csrf-token` | Emisión de token anti-CSRF para la ruta REST que permanece | Aunque el contrato del equipo y `AGENTS.md` §2.1 solo mencionan explícitamente `/api/salud` y `/api/admin/imagenes`, `GET /api/csrf-token` es **parte inseparable de la protección CSRF** de `POST /api/admin/imagenes` y la consumen `src/public/js/graphql.js` (`subirImagenAdmin`) y los tests de las ramas `014` y `017`. Se conserva de forma justificada sin modificar `AGENTS.md`. |

La ruta heredada `POST /api/admin/subir-archivo` (que omitía la validación de firma binaria) **se elimina** junto con el resto de rutas REST.

---

## 2. Referencia al Contrato SDL (`src/graphql/schema.graphql`)

Esta especificación **no modifica** `src/graphql/schema.graphql`. No se agregan tipos, queries ni mutaciones (las funcionalidades del panel heredado sin equivalente en el esquema quedan documentadas en la sección 6). El control de tamaño de la Falla #32 actúa en la capa HTTP de Express **antes** de que Apollo Server parsee o valide el documento GraphQL.

---

## 3. Reglas de Comportamiento y Seguridad

### 3.1 Falla #32 — Límite de `100 KB` en `POST /graphql`
- La cadena de `/graphql` en `src/app.ts` mantiene el orden:
  `rechazarMutacionesPorGet` → `protegerCsrfGraphQL` → `express.json({ limit: '100kb' })` → `manejarErrorTamanoGraphQL` → `rechazarBatchingHttp` → `crearMiddlewareGraphQL()`.
- **Exactitud del límite:** `express.json({ limit: '100kb' })` mide `102400` bytes exactos (`100 * 1024`).
  - Un cuerpo JSON válido de hasta `102400` bytes inclusive que respete las reglas AST de alias, profundidad y costo se procesa normalmente y responde HTTP `200` con `data` (sin depender de que la consulta falle).
  - Un cuerpo JSON de `102401` bytes o superior es rechazado con HTTP `413` antes de construir el contexto GraphQL, invocar Apollo o consultar la base de datos.
- **Compresión (`Content-Encoding: gzip`):** `express.json` descomprime el flujo (`inflate: true` por defecto) y aplica el límite de `100 KB` sobre el **tamaño descomprimido**. Un payload pequeño comprimido que al descomprimirse supera `102400` bytes es rechazado con HTTP `413`.
- **`Content-Type` distinto de `application/json`:** Al ejecutarse `protegerCsrfGraphQL` antes de `express.json({ limit: '100kb' })`, cualquier petición `POST /graphql` con `Content-Type` distinto de `application/json` (o ausente), incluso con cuerpo mayor a `100 KB`, es rechazada de inmediato con HTTP `400` (`BAD_REQUEST`) sin parsear el cuerpo.
- **Formato de respuesta `413` en `/graphql`:** Coherente con `rechazarMutacionesPorGet`, `protegerCsrfGraphQL` y `rechazarBatchingHttp`, y consumible por `src/public/js/graphql.js` (que inspecciona primero `body.errors` y luego `body.error`):
  ```json
  {
    "data": null,
    "errors": [
      {
        "message": "La solicitud supera el tamaño máximo permitido de 100 KB.",
        "extensions": { "code": "BAD_REQUEST" }
      }
    ]
  }
  ```
- Ningún mensaje de error refleja la entrada del cliente ni expone textos en inglés (`request entity too large`) ni `stacktrace`.

### 3.2 Eliminación de rutas REST, parsers globales y alcance de `validarCsrf`
- Se eliminan los archivos `src/routes/auth.routes.ts`, `src/routes/productos.routes.ts`, `src/routes/pedidos.routes.ts`, `src/routes/reportes.routes.ts`, `src/routes/comentarios.routes.ts` y `src/routes/debug.routes.ts`, junto con sus montajes en `src/app.ts`.
- En `src/routes/admin.routes.ts` se eliminan todas las rutas heredadas (`/usuarios`, `/usuarios/:id`, `/productos`, `/productos/:id`, `/cambiar-contrasena`, `/probar-conexion` y `/subir-archivo`) y los middlewares a nivel de router (`router.use(requiereSesion)` y `router.use(requiereRol('admin'))`).
- Se eliminan de `src/app.ts` los middlewares globales `express.json({ limit: '1mb' })`, `express.urlencoded({ extended: true })` y `app.use(validarCsrf)`.
- La única ruta en `src/routes/admin.routes.ts` (`POST /imagenes`) monta explícitamente su cadena de protección en este orden estricto:
  `validarCsrf` → `requiereSesion` → `requiereRol('admin')` → `express.json({ limit: '8mb' })` → `validarFirmaImagen` → `manejarSubidaArchivo`.
  - Este orden rechaza peticiones sin token CSRF válido, sin sesión o sin rol `admin` **antes** de parsear hasta `8 MB` en memoria.
  - Al eliminarse `express.json({ limit: '1mb' })` global, se resuelve la limitación documentada en `specs/017-administracion/spec.md` §6.1: `POST /api/admin/imagenes` acepta imágenes válidas de más de `1 MB` hasta el tope decodificado de `5 MB` (con límite de transporte JSON de `8 MB`, cuyo exceso traduce `manejadorErrores` a HTTP `413` en castellano).
- Toda petición dirigida a cualquier ruta bajo `/api` que no corresponda a `GET /api/salud`, `GET /api/csrf-token` ni `POST /api/admin/imagenes` —incluyendo todas las rutas eliminadas bajo `/api/admin/*` y `GET /api/_diagnostico`, con cualquier método HTTP y con o sin sesión o CSRF— llega a `app.use('/api', rutaNoEncontrada)` y responde **HTTP `404`** con `{ error: "Ruta no encontrada" }`.

### 3.3 Auditoría estática `npm run check:security`
- `scripts/check-security.ts` se actualiza de forma justificada para inspeccionar `src/graphql/`, `src/services/` y `src/routes/admin.routes.ts`, manteniendo los 37 controles críticos (`37/37`) y los 5 recomendados (`0` avisos nuevos).
- Los controles sobre funcionalidad trasladada actualizan únicamente sus rutas (`archivos`) sin debilitar su patrón ni cambiar su tipo, salvo las dos excepciones acordadas:
  - `CMD-02`: apunta a `['src/services/conexion.service.ts']` y exige `/shell\s*:\s*false/` (sin modificar `conexion.service.ts`).
  - `CFG-03`: al eliminarse definitivamente `/api/_diagnostico` y `debug.routes.ts`, pasa a `tipo: 'ausente'` sobre `['src/app.ts', 'src/routes', 'src/graphql']` con patrón `/_diagnostico|debug\.routes/i` para verificar que el diagnóstico permanece eliminado.

---

## 4. Criterios de Aceptación (Dado / Cuando / Entonces)

- **CA-1 (Falla #32 — Rechazo de body JSON > 100 KB en `POST /graphql` antes de Apollo):**  
  **Dado** un documento JSON enviado a `POST /graphql` con `Content-Type: application/json` cuyo tamaño supera `100 KB` (`102400` bytes),  
  **Cuando** Express procesa el cuerpo de la petición,  
  **Entonces** rechaza la solicitud con HTTP `413` y cuerpo `{ data: null, errors: [{ message: "La solicitud supera el tamaño máximo permitido de 100 KB.", extensions: { code: "BAD_REQUEST" } }] }`, sin invocar a Apollo Server, sin ejecutar resolvers ni consultar la base de datos, y sin reflejar la entrada ni emitir textos en inglés o `stacktrace`.

- **CA-2 (Eliminación completa de las rutas REST heredadas y de `/api/_diagnostico`):**  
  **Dado** cualquiera de las antiguas rutas REST (`/api/productos`, `/api/productos/variedades`, `/api/productos/1`, `/api/pedidos`, `/api/pedidos/1`, `/api/pedidos/1/estado`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/yo`, `/api/reportes/facturacion`, `/api/reportes/cantidad-vendida`, `/api/reportes/mas-vendido`, `/api/reportes/ticket-promedio`, `/api/reportes/ventas-por-variedad`, `/api/comentarios`, `/api/comentarios/1`, `/api/_diagnostico`, `/api/admin/usuarios`, `/api/admin/usuarios/1`, `/api/admin/productos`, `/api/admin/productos/1`, `/api/admin/cambiar-contrasena`, `/api/admin/probar-conexion` y `/api/admin/subir-archivo`),  
  **Cuando** se intenta consumirlas con sus métodos HTTP originales (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`), tanto de forma anónima como con sesión autenticada (incluido `ADMIN`) y sin o con token CSRF,  
  **Entonces** ya no existen: todas responden HTTP `404` con `{ error: "Ruta no encontrada" }`, sin devolver `401`/`403` de middlewares previos ni exponer secretos, contraseñas o `process.env`; y en `src/routes/` solo permanece `admin.routes.ts`. *(Cubre explícitamente la fila #22 de `tests/seguridad.test.ts`.)*

- **CA-3 (Auditoría estática `npm run check:security` en 37/37 sin avisos nuevos):**  
  **Dado** el script `scripts/check-security.ts` actualizado para la nueva arquitectura en `src/graphql/`, `src/services/` y `src/routes/admin.routes.ts` (tras la limpieza de rutas REST y código muerto),  
  **Cuando** se ejecuta `npm run check:security`,  
  **Entonces** el proceso finaliza con código de salida `0`, aprueba el **100% de los controles críticos (`37/37`)** sin avisos nuevos (`0` controles recomendados pendientes) y ningún control apunta a archivos de rutas REST eliminados.

- **CA-4 (Bordes exactos de la Falla #32 — `102400` vs. `102401` bytes, compresión `gzip` y `Content-Type` no JSON):**  
  **Dado** el endpoint `POST /graphql` configurado con `protegerCsrfGraphQL` antes de `express.json({ limit: '100kb' })`:
  1. **Cuando** se envía una consulta GraphQL legítima (respetando alias, profundidad y costo) cuyo cuerpo JSON mide exactamente `102400` bytes (`100 KB`), o una consulta legítima grande menor a `100 KB`, **entonces** responde HTTP `200` con `data` y sin `errors`.
  2. **Cuando** se envía un cuerpo JSON de exactamente `102401` bytes (`100 KB + 1 byte`), **entonces** responde HTTP `413` con el formato GraphQL de `CA-1` sin ejecutar Apollo.
  3. **Cuando** se envía un cuerpo JSON con `Content-Encoding: gzip` cuyo tamaño comprimido es menor a `100 KB` pero cuyo tamaño descomprimido supera `102400` bytes, **entonces** responde HTTP `413` con el formato GraphQL de `CA-1` sin ejecutar Apollo.
  4. **Cuando** se envía un cuerpo (incluso mayor a `100 KB`) con `Content-Type` distinto de `application/json` (`text/plain`, `application/x-www-form-urlencoded`, `application/xml` o ausente), **entonces** `protegerCsrfGraphQL` lo rechaza previamente con HTTP `400` (`extensions.code: "BAD_REQUEST"`) sin parsear el cuerpo ni ejecutar Apollo.

- **CA-5 (Operatividad de las 4 rutas que sobreviven, CSRF de `POST /api/admin/imagenes` y `GET /admin.html`):**  
  **Dado** el servidor Express tras la limpieza REST,  
  **Cuando** se consumen las rutas conservadas y el panel estático:
  1. `POST /graphql` responde HTTP `200` con `data` ante una query válida;
  2. `GET /api/salud` responde HTTP `200` con `{ ok: true, servicio: "cafeteria-origen" }`;
  3. `GET /api/csrf-token` responde HTTP `200` con `{ csrfToken }` (no vacío);
  4. `GET /admin.html` responde HTTP `200` sirviendo el HTML del panel de administración *(cubre el test vigente de `tests/reportes.test.ts`)*;
  5. `POST /api/admin/imagenes` con sesión `ADMIN` y `X-CSRF-Token` válido responde HTTP `200`; mientras que sin `X-CSRF-Token`, con `X-CSRF-Token` inválido o con cabecera `Origin` no permitida responde HTTP `403` (`"Token CSRF inválido"` / `"Origen no permitido"`) sin escribir archivos en disco *(completa la fila #9 de `tests/seguridad.test.ts` para la ruta REST que permanece)*.

- **CA-6 (Retiro de parsers globales y soporte real de imágenes válidas > 1 MB en `POST /api/admin/imagenes`):**  
  **Dado** que `express.json({ limit: '1mb' })` y `express.urlencoded` globales se eliminaron de `src/app.ts` y `POST /api/admin/imagenes` aplica `validarCsrf` → `requiereSesion` → `requiereRol('admin')` → `express.json({ limit: '8mb' })` → `validarFirmaImagen` → `manejarSubidaArchivo`:
  1. **Cuando** un `ADMIN` autenticado con `X-CSRF-Token` válido envía a `POST /api/admin/imagenes` un PNG válido cuyo contenido decodificado supera `1 MB` y está por debajo del tope de `5 MB` de la `017` (por ejemplo ~1,2 MB decodificados / ~1,6 MB Base64), **entonces** responde HTTP `200` con `{ mensaje: "Archivo subido.", url, bytes }` y escribe el archivo íntegro en `config.uploadsDir` *(resuelve `specs/017-administracion/spec.md` §6.1)*.
  2. **Cuando** un `ADMIN` autenticado con `X-CSRF-Token` válido envía un cuerpo JSON que supera `8 MB` a `POST /api/admin/imagenes`, **entonces** `manejadorErrores` responde HTTP `413` con `{ error: "La solicitud supera el tamaño máximo permitido." }` en castellano y sin `stacktrace`.
  3. **Cuando** un cliente sin token CSRF válido o sin rol `ADMIN` envía un cuerpo > `1 MB` a `POST /api/admin/imagenes`, **entonces** es rechazado con HTTP `403` / `401` antes de parsear el cuerpo de `8 MB`.

---

## 5. Contrato de Errores Esperados

| Ruta / Escenario | Estado HTTP | `extensions.code` (si GraphQL) | Cuerpo / Mensaje al cliente (castellano) |
|---|---|---|---|
| `POST /graphql` con body JSON > `100 KB` (crudo o `gzip` descomprimido) | `413` | `BAD_REQUEST` | `{ data: null, errors: [{ message: "La solicitud supera el tamaño máximo permitido de 100 KB.", extensions: { code: "BAD_REQUEST" } }] }` |
| `POST /graphql` con `Content-Type` simple o ausente sin preflight (incluso > `100 KB`) | `400` | `BAD_REQUEST` | `{ data: null, errors: [{ message: "Operación bloqueada por protección anti-CSRF. Utilizá Content-Type: application/json o una cabecera de preflight permitida.", extensions: { code: "BAD_REQUEST" } }] }` |
| `POST /graphql` con `Content-Type` no JSON con preflight (ej. `application/xml`, incluso > `100 KB`) | `400` | `BAD_REQUEST` | `{ data: null, errors: [{ message: "Las peticiones POST a /graphql requieren Content-Type: application/json.", extensions: { code: "BAD_REQUEST" } }] }` |
| Cualquier ruta REST eliminada bajo `/api/*` (incluyendo `/api/_diagnostico` y `/api/admin/*` salvo `POST /api/admin/imagenes`) | `404` | *(REST)* | `{ error: "Ruta no encontrada" }` |
| `POST /api/admin/imagenes` sin `X-CSRF-Token` o con token inválido | `403` | *(REST)* | `{ error: "Token CSRF inválido" }` |
| `POST /api/admin/imagenes` con cabecera `Origin`/`Referer` no permitida | `403` | *(REST)* | `{ error: "Origen no permitido" }` |
| `POST /api/admin/imagenes` sin sesión / sin rol `admin` | `401` / `403` | *(REST)* | `{ error: "Necesitás iniciar sesión." }` / `{ error: "No tenés permisos para esta operación." }` |
| `POST /api/admin/imagenes` con cuerpo JSON > `8 MB` | `413` | *(REST)* | `{ error: "La solicitud supera el tamaño máximo permitido." }` |
| Error inesperado no controlado en Express (`manejadorErrores`) | `500` | *(REST)* | `{ error: "Error interno del servidor" }` *(sin `stacktrace`)* |

---

## 6. Limitaciones Conocidas

1. **Panel de administración (`src/public/admin.html` y `src/public/js/admin.js`) inoperativo entre la rama `020` y la rama `021`:**  
   El orden acordado del proyecto es `020` (eliminación de REST) → `021` (migración de `admin.html`/`admin.js` a GraphQL y tests E2E con Playwright). En consecuencia, en esta rama se acepta explícitamente que `src/public/js/admin.js` deje de funcionar al consumir endpoints REST que ya responden `404`, y **no** se agregan operaciones nuevas a `src/graphql/schema.graphql`. La única llamada de `admin.js` que sigue respondiendo `200` es `GET /api/csrf-token` (línea 25). A continuación se detalla cada llamada REST de `src/public/js/admin.js` que se rompe:

   | Llamada en `src/public/js/admin.js` | Línea | Estado respecto a `src/graphql/schema.graphql` |
   |---|---|---|
   | `POST /api/auth/login` | l. 75 | Tiene equivalente (`Mutation.login`); se migra en `021`. |
   | `POST /api/auth/logout` | l. 89 | Tiene equivalente (`Mutation.logout`); se migra en `021`. |
   | `GET /api/auth/yo` | l. 638 | Tiene equivalente (`Query.yo`); se migra en `021`. |
   | `GET /api/pedidos` | l. 257 | Tiene equivalente (`Query.pedidos`); se migra en `021`. |
   | `PATCH /api/pedidos/:id/estado` | l. 270 | Tiene equivalente (`Mutation.cambiarEstadoPedido`); se migra en `021`. |
   | `GET /api/productos` | l. 279 | Tiene equivalente (`Query.productos`); se migra en `021`. |
   | `GET /api/admin/usuarios` | l. 497 | Tiene equivalente (`Query.usuarios`); se migra en `021`. |
   | `PUT /api/admin/usuarios/:id` | l. 561 | Equivalente parcial (`Mutation.cambiarRol`, solo modifica `rol`); se migra en `021`. |
   | `POST /api/admin/probar-conexion` | l. 585 | Tiene equivalente (`Mutation.probarConexion`); se migra en `021`. |
   | `POST /api/admin/subir-archivo` | l. 404 | Eliminada; reemplazada por `POST /api/admin/imagenes` vía `graphql.js` (`subirImagenAdmin`), se migra en `021`. |
   | `POST /api/admin/productos` | l. 359 | **Sin equivalente en `schema.graphql`** (CRUD de productos no definido en el contrato GraphQL). |
   | `PUT /api/admin/productos/:id` | l. 359 | **Sin equivalente en `schema.graphql`** (CRUD de productos). |
   | `DELETE /api/admin/productos/:id` | l. 379 | **Sin equivalente en `schema.graphql`** (CRUD de productos). |
   | `POST /api/admin/cambiar-contrasena` | l. 570 | **Sin equivalente en `schema.graphql`** (cambio de contraseña). |
   | `GET /api/reportes/facturacion` | ll. 140, 420 | **Sin equivalente en `schema.graphql`** (reporte retirado; solo existe `Query.reportePorOrigen`). |
   | `GET /api/reportes/mas-vendido` | ll. 141, 422 | **Sin equivalente en `schema.graphql`** (reporte retirado). |
   | `GET /api/reportes/cantidad-vendida` | l. 142 | **Sin equivalente en `schema.graphql`** (reporte retirado). |
   | `GET /api/reportes/ticket-promedio` | l. 421 | **Sin equivalente en `schema.graphql`** (reporte retirado). |
   | `GET /api/reportes/ventas-por-variedad` | l. 443 | **Sin equivalente directo por producto** (reemplazado por `Query.reportePorOrigen`, agrupado por origen con filtro opcional `desde`/`hasta`). |
   | `GET /api/_diagnostico` | l. 600 | **Sin equivalente en `schema.graphql`** (endpoint de diagnóstico retirado definitivamente por seguridad; ya no estaba montado en `app.ts`). |

2. **Dependencias instaladas sin uso activo en `package.json`:**  
   Tras eliminar `src/routes/auth.routes.ts`, el paquete `express-rate-limit` (reemplazado por `src/graphql/rate-limit.ts` en la rama `005`) y el paquete `cors` (sin imports activos en `src/`) permanecen declarados en `dependencies` de `package.json` sin uso en tiempo de ejecución. No se desinstalan en esta rama para no alterar `package-lock.json` fuera del alcance acordado.
3. **Token CSRF en `POST /api/admin/imagenes` solo por cabecera `X-CSRF-Token`:**  
   Al ejecutarse `validarCsrf` antes de `express.json({ limit: '8mb' })` en `POST /api/admin/imagenes` (para evitar parsear 8 MB ante peticiones no autorizadas), el token anti-CSRF debe enviarse en la cabecera `X-CSRF-Token` (como ya hacen `src/public/js/graphql.js` y todos los tests de la rama `017`), y no dentro del cuerpo JSON `_csrf`.
4. **Funciones de servicios conservadas por uso exclusivo en tests existentes:**  
   `crear` (y su tipo `DatosProductoEntrada`) en `src/services/catalogo.service.ts` y `obtenerItemsPorPedido` en `src/services/pedidos.service.ts` se conservan porque las importan los tests de las ramas `003` (`tests/graphql/003-dataloader-sin-n-mas-1.*.test.ts`) y `010` (`tests/graphql/010-crear-pedido.unit.test.ts`).
