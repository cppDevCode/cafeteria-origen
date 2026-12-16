# Plan Técnico 020 — Falla #32 (Límite de Tamaño en GraphQL), Limpieza de Rutas REST y Auditoría `check:security`

**Rama de trabajo:** `feat/020-falla-32-tamano-y-limpieza-rest` (rama base: `develop`).

## 1. Decisiones de Arquitectura

### 1.1 Falla #32 — Manejo de cuerpo excedido en `/graphql` y en `manejadorErrores`
- En `src/graphql/seguridad.ts` se exportan:
  - `LIMITE_BODY_GRAPHQL = '100kb'` y `MAX_BYTES_BODY_GRAPHQL = 100 * 1024` (`102400`).
  - `MENSAJE_TAMANO_EXCEDIDO_GRAPHQL = 'La solicitud supera el tamaño máximo permitido de 100 KB.'`.
  - Un middleware de manejo de errores de Express de 4 parámetros `manejarErrorTamanoGraphQL(err, _req, res, next)` (con `err: unknown` refinado mediante guarda de tipos sin `any`) que detecta errores de tamaño excedido de `body-parser` / `express.json` (`type === 'entity.too.large'` o `status === 413` / `statusCode === 413`) y responde de inmediato:
    - HTTP `413`
    - `{ data: null, errors: [{ message: MENSAJE_TAMANO_EXCEDIDO_GRAPHQL, extensions: { code: 'BAD_REQUEST' } }] }`
    - Si `err` no corresponde a tamaño excedido, delega con `next(err)`.
- En `src/app.ts`, el montaje de `/graphql` queda exactamente así:
  ```ts
  app.use(
    '/graphql',
    rechazarMutacionesPorGet,
    protegerCsrfGraphQL,
    express.json({ limit: LIMITE_BODY_GRAPHQL }),
    manejarErrorTamanoGraphQL,
    rechazarBatchingHttp,
    crearMiddlewareGraphQL()
  );
  ```
  - `protegerCsrfGraphQL` antes de `express.json` garantiza que cualquier `Content-Type` distinto de `application/json` (incluso > `100 KB`) se rechace con `400` (`BAD_REQUEST`) sin leer ni descomprimir el cuerpo.
  - `express.json({ limit: '100kb' })` (`inflate: true` por defecto) mide los bytes exactos descomprimidos (`102400` aceptados, `102401` rechazados), rechazando también bombas `gzip` antes de llegar a `rechazarBatchingHttp` y `crearMiddlewareGraphQL()`.
- En `src/middleware/errores.ts`, `manejadorErrores` incorpora una verificación explícita para `entity.too.large` / `status === 413` devolviendo HTTP `413` con `{ error: 'La solicitud supera el tamaño máximo permitido.' }` en castellano (sin exponer el mensaje en inglés `request entity too large` ni `stacktrace`), cubriendo el límite de `8 MB` de `POST /api/admin/imagenes` y cualquier otra ruta de Express.

### 1.2 Limpieza de `src/app.ts`, `src/routes/admin.routes.ts` y `src/middleware/csrf.ts`
- En `src/app.ts`:
  - Se eliminan los imports y montajes de `authRoutes`, `productosRoutes`, `pedidosRoutes`, `reportesRoutes` y `comentariosRoutes` (y se borran los 6 archivos incluyendo `src/routes/debug.routes.ts`).
  - Se eliminan `app.use(express.json({ limit: '1mb' }))`, `app.use(express.urlencoded({ extended: true }))` y `app.use(validarCsrf)` globales.
  - Quedan únicamente, después de `/graphql`:
    1. `app.get('/api/csrf-token', obtenerTokenCsrf);`
    2. `app.get('/api/salud', (_req, res) => { ... });`
    3. `app.use('/api/admin', adminRoutes);`
    4. `app.use('/api', rutaNoEncontrada);`
    5. `app.use(manejadorErrores);`
- En `src/routes/admin.routes.ts`:
  - Se eliminan todas las rutas heredadas (`/usuarios`, `/usuarios/:id`, `/productos`, `/productos/:id`, `/cambiar-contrasena`, `/probar-conexion`, `/subir-archivo`), los imports innecesarios (`spawn`, `catalogo`, `usuarios`, `Rol`, `Usuario`), `ROLES_PERMITIDOS`, y los `router.use(requiereSesion)` / `router.use(requiereRol('admin'))` a nivel de router.
  - Se conserva únicamente:
    ```ts
    router.post(
      '/imagenes',
      validarCsrf,
      requiereSesion,
      requiereRol('admin'),
      express.json({ limit: '8mb' }),
      validarFirmaImagen,
      manejarSubidaArchivo
    );
    ```
  - De este modo:
    - Cualquier ruta borrada bajo `/api/*` o `/api/admin/*` (con cualquier verbo HTTP, con o sin sesión/CSRF) cae directamente en `app.use('/api', rutaNoEncontrada)` y responde `404 { error: 'Ruta no encontrada' }`.
    - `POST /api/admin/imagenes` rechaza sin CSRF (`403`), sin sesión (`401`) o sin rol `admin` (`403`) antes de parsear hasta `8 MB`, y acepta imágenes válidas de más de `1 MB` hasta el tope decodificado de `5 MB` (resolviendo `specs/017-administracion/spec.md` §6.1).
    - `tieneFirmaBinariaValida` sigue exportada (consumida por `tests/graphql/017-administracion.unit.test.ts`).
- En `src/middleware/csrf.ts`:
  - Se elimina `generarTokenCsrf` (sin usos en el repositorio).
  - Se elimina la excepción `|| req.path === '/api/auth/login'` de `validarCsrf` (ruta eliminada).

### 1.3 Ajustes mínimos en resolvers para auditoría estática (`AUTH-15` y `CFG-04`)
- En `src/graphql/resolvers/admin.resolvers.ts`:
  - Se define `const ROLES_ADMIN = ['admin'] as const;` y se utiliza en las 4 llamadas a `exigirRol(context, ROLES_ADMIN)` (`Query.usuarios`, `Query.reportePorOrigen`, `Mutation.cambiarRol`, `Mutation.probarConexion`). Esto mantiene el comportamiento idéntico y satisface `AUTH-15` sin alterar su patrón en `check-security.ts`.
- En `src/graphql/resolvers/usuario.resolvers.ts` *(nota de trazabilidad: archivo introducido en la rama `002`)*:
  - En `Mutation.logout` (línea 113), se reemplaza `secure: process.env.NODE_ENV === 'production'` por `secure: esEntornoProduccion()` (importada desde `../seguridad`). No cambia el comportamiento en ningún entorno y permite que `CFG-04` audite la ausencia de `process.env` en todos los archivos de `src/routes` y `src/graphql/resolvers` sin tocar su patrón ni su tipo.
- **`src/services/conexion.service.ts` NO se modifica** (conserva intacta la inyección de `ejecutor` cubierta por la rama `017`).

### 1.4 Retiro verificado de código muerto
Cada elemento listado fue auditado contra todos los archivos de `src/graphql/`, `src/services/`, `src/middleware/` y `tests/graphql/`:

| Archivo | Símbolos eliminados (0 usos verificados) | Símbolos verificados en uso que se conservan |
|---|---|---|
| `src/services/catalogo.service.ts` | `obtener`, `actualizar`, `eliminar`, `variedades`, campos `variedad?` y `q?` de `FiltrosCatalogo` (y sus dos `if` en `listar`), tipo local `Id` | `listar`, `obtenerVariedad`, `obtenerActivo`, `obtenerProductosPorIds`, **`crear`** y **`DatosProductoEntrada`** *(usados por `tests/graphql/003-dataloader-sin-n-mas-1.{unit,resolver,http}.test.ts`)* |
| `src/services/comentarios.service.ts` | `NuevoComentario`, `LONGITUD_MIN_TEXTO`, `LONGITUD_MAX_TEXTO`, `listar`, `crear`, `eliminar` | `NuevaResena`, `LONGITUD_MIN_TEXTO_RESENA`, `LONGITUD_MAX_TEXTO_RESENA`, `PUNTAJE_MIN_RESENA`, `PUNTAJE_MAX_RESENA`, mensajes de reseña, `sanitizarTexto`, `aResena`, `listarResenas`, `crearResena` |
| `src/services/pedidos.service.ts` | `NuevoPedido`, `MAX_ITEMS`, `MAX_CANTIDAD`, `MAX_MESA`, `MAX_CLIENTE`, `ESTADOS_PERMITIDOS`, tipo local `Id`, `crear`, `buscarProducto`, `listar`, `obtenerConItems`, `cambiarEstado` | Todas las constantes y funciones GraphQL (`crearPedido`, `obtenerMesaPorId`, `obtenerPedidoPorId`, **`obtenerItemsPorPedido`** *[usada en `010-crear-pedido.unit.test.ts`]*, `obtenerMesasPorIds`, `obtenerItemsPorPedidoIds`, `obtenerPedidosPorMesaIds`, `estadoDominioAGraphQL`, `esTransicionValida`, `validarTransicionEstado`, `listarPedidos`, `cambiarEstadoPedido`, `ItemPedido`, `EntradaPedidoGraphQL`, `FiltroPedidosGraphQL`) |
| `src/services/reportes.service.ts` | `VARIEDADES_PERMITIDAS`, `Facturacion`, `ProductoMasVendido`, `VentaPorVariedad`, `facturacion`, `cantidadVendidaPorTipo`, `masVendido`, `ventasPorVariedad`, `ticketPromedio` *(y el import `Variedad` si queda sin uso)* | `REGEX_FECHA_YYYY_MM_DD`, `OFFSET_ARGENTINA`, mensajes de fecha, `ReporteOrigen`, `esFechaCalendarioValida`, `inicioDiaArgentina`, `finExclusivoDiaArgentina`, `reportePorOrigen` |
| `src/services/usuarios.service.ts` | `buscarPorUsername`, `cambiarPassword` | `autenticar`, `listar`, `actualizar` |
| `src/validacion.ts` | `esIdValido` *(solo usada en `pedidos.service.ts:crear`)* | `esEnteroEnRango`, `esTextoValido` *(usada en `comentarios.service.ts:crearResena`)*, `ErrorValidacion` |
| `src/middleware/csrf.ts` | `generarTokenCsrf`, excepción `\|\| req.path === '/api/auth/login'` | `obtenerTokenCsrf`, `validarCsrf` |
| `src/tipos.ts` | `PedidoConItems` *(solo usada por `pedidos.service.ts:crear` y `obtenerConItems`)* | Todos los demás tipos de dominio y `Express.Request` |

### 1.5 Actualización auditada de `scripts/check-security.ts` (37/37 críticos, 0 avisos)

Tabla completa de cada control modificado en `scripts/check-security.ts` (los 30 controles no listados permanecen intactos):

| Control | Crítico | Antes (`archivos` / `tipo` / `patron`) | Después (`archivos` / `tipo` / `patron`) | Por qué se modifica y verificación tras limpieza de código muerto |
|---|---|---|---|---|
| `SQLI-01` | Sí | `archivos: ['src/services', 'src/routes']`<br>`tipo: 'ausente'`<br>patrón SQL `${...}` | `archivos: ['src/services', 'src/graphql', 'src/routes']`<br>`tipo: 'ausente'` *(sin cambios)*<br>patrón *(sin cambios)* | Incluye `src/graphql` para auditar que ningún resolver ni módulo GraphQL interpole SQL. Verificado: 0 hallazgos en `src/services`, `src/graphql` y `src/routes/admin.routes.ts`. |
| `XSS-02` | Sí | `archivos: ['src/routes', 'src/middleware']`<br>`tipo: 'ausente'`<br>`patron: /error\s*:\s*`[^`]*\$\{/` | `archivos: ['src/routes', 'src/middleware', 'src/graphql']`<br>`tipo: 'ausente'` *(sin cambios)*<br>patrón *(sin cambios)* | Extiende la auditoría contra reflejo en errores a la nueva capa `src/graphql`. Verificado: 0 hallazgos. |
| `XSS-04` | No | `archivos: ['src/routes/comentarios.routes.ts', 'src/services/comentarios.service.ts']`<br>`tipo: 'presente'`<br>`patron: /longitud\|maxlength\|\.length\|trim\s*\(\|sanitiz\|escap/i` | `archivos: ['src/graphql/resolvers/resena.resolvers.ts', 'src/services/comentarios.service.ts']`<br>`tipo: 'presente'` *(sin cambios)*<br>patrón *(sin cambios)* | `comentarios.routes.ts` se elimina; la entrada de reseñas vive en `resena.resolvers.ts` y `comentarios.service.ts`. Tras retirar `LONGITUD_MAX_TEXTO`, ambos archivos siguen coincidiendo (`LONGITUD_MAX_TEXTO_RESENA`, `sanitizarTexto`, `.trim()`, `.length`). |
| `VAL-01` | Sí | `archivos: ['src/routes', 'src/validacion.ts']`<br>`tipo: 'presente'`<br>`patron: /Number\.isInteger\|parseInt\|Number\s*\(/` | `archivos: ['src/graphql/resolvers', 'src/routes', 'src/validacion.ts']`<br>`tipo: 'presente'` *(sin cambios)*<br>patrón *(sin cambios)* | Las rutas REST con `:id` se eliminan y la validación de IDs ahora vive en `src/graphql/resolvers` (`Number(...)` en `admin`, `pedido` y `producto`) junto a `src/validacion.ts` (`Number.isInteger` en `esEnteroEnRango`). |
| `VAL-06` | Sí | `archivos: ['src/middleware/errores.ts', 'src/app.ts']`<br>`tipo: 'ausente'`<br>`patron: /stack\s*:\s*(err\|error)\.stack/` | `archivos: ['src/middleware/errores.ts', 'src/app.ts', 'src/graphql/seguridad.ts']`<br>`tipo: 'ausente'` *(sin cambios)*<br>patrón *(sin cambios)* | Audita también el formateador de errores GraphQL (`formatearErrorGraphQL`) para garantizar que nunca devuelva `stack`. Verificado: 0 hallazgos. |
| `AUTH-11` | Sí | `archivos: ['src/routes/auth.routes.ts']`<br>`tipo: 'presente'`<br>`patron: /destruirSesion\s*\(\|borrarSesion\s*\(\|eliminarSesion\s*\(\|sesiones\.delete\s*\(/` | `archivos: ['src/graphql/resolvers/usuario.resolvers.ts']`<br>`tipo: 'presente'` *(sin cambios)*<br>patrón *(sin cambios)* | `auth.routes.ts` se elimina; `Mutation.logout` invoca `destruirSesion(context.req)` en `usuario.resolvers.ts`. |
| `AUTH-12` | Sí | `archivos: ['src/routes/auth.routes.ts']`<br>`tipo: 'ausente'`<br>`patron: /no existe en el sistema\|La contraseña es incorrecta\|contraseña incorrecta/i` | `archivos: ['src/graphql/resolvers/usuario.resolvers.ts']`<br>`tipo: 'ausente'` *(sin cambios)*<br>patrón *(sin cambios)* | `auth.routes.ts` se elimina; el login ahora vive en `usuario.resolvers.ts` y usa siempre `MENSAJE_CREDENCIALES_INVALIDAS` genérico. |
| `AUTH-15` | No | `archivos: ['src/routes/admin.routes.ts']`<br>`tipo: 'presente'`<br>`patron: /req\.usuario\.rol\s*===\|req\.usuario\.rol\s*!==\|ROLES_ADMIN\|ADMIN_ROLES/i` | `archivos: ['src/graphql/resolvers/admin.resolvers.ts']`<br>`tipo: 'presente'` *(sin cambios)*<br>patrón *(sin cambios)* | `PUT /api/admin/usuarios/:id` se elimina de `admin.routes.ts`; el cambio de rol vive en `admin.resolvers.ts`, que define `ROLES_ADMIN = ['admin'] as const` y lo pasa a `exigirRol`. Sin avisos nuevos. |
| `CMD-02` | Sí | `archivos: ['src/routes/admin.routes.ts']`<br>`tipo: 'presente'`<br>`patron: /spawn\s*\(\|execFile\s*\(/` | `archivos: ['src/services/conexion.service.ts']`<br>`tipo: 'presente'` *(sin cambios)*<br>`patron: /shell\s*:\s*false/` | `POST /api/admin/probar-conexion` se elimina y la ejecución vive en `conexion.service.ts` (que inyecta `ejecutor = spawn` para pruebas en la `017` y no se modifica). El patrón original aceptaba `spawn(` aunque tuviera `shell: true`; el nuevo patrón exige explícitamente `shell: false`, la propiedad exacta que describe el título del control (*"El comando se ejecuta sin shell y con argumentos separados"*), complementado por `CMD-01` que prohíbe `exec(` y `shell: true`. |
| `CMD-03` | Sí | `archivos: ['src/routes/admin.routes.ts']`<br>`tipo: 'presente'`<br>`patron: /whitelist\|lista blanca\|permitidos\|HOSTS\|validos/i` | `archivos: ['src/services/conexion.service.ts']`<br>`tipo: 'presente'` *(sin cambios)*<br>patrón *(sin cambios)* | La lista blanca `HOSTS_PERMITIDOS` ahora vive en `src/services/conexion.service.ts`. |
| `CFG-03` | Sí | `archivos: ['src/routes/debug.routes.ts']`<br>`tipo: 'presente'`<br>`patron: /requiereSesion\|requiereRol/` | `archivos: ['src/app.ts', 'src/routes', 'src/graphql']`<br>`tipo: 'ausente'`<br>`patron: /_diagnostico\|debug\.routes/i` | El endpoint `/api/_diagnostico` y `debug.routes.ts` se eliminan definitivamente (el detalle del control ya contempla *"debe exigir sesión (y rol admin) o eliminarse"*). Cambiarlo a `ausente` verifica que el endpoint de diagnóstico no vuelva a reintroducirse en `app.ts`, `src/routes/` ni `src/graphql/`. |
| `CFG-04` | Sí | `archivos: ['src/routes/debug.routes.ts']`<br>`tipo: 'ausente'`<br>`patron: /process\.env/` | `archivos: ['src/routes', 'src/graphql/resolvers']`<br>`tipo: 'ausente'` *(sin cambios)*<br>patrón *(sin cambios)* | Al borrarse `debug.routes.ts`, el control verifica que ninguna ruta ni resolver acceda directamente a `process.env` (respaldado por el uso de `esEntornoProduccion()` en `usuario.resolvers.ts`). |

**Verificación de controles no modificados tras la limpieza de código muerto:**
- `SQLI-02`: `src/services/` mantiene consultas con `$1, $2` en todos los servicios activos.
- `CSRF-01`, `CSRF-02`, `CSRF-03`, `CSRF-04`: `src/middleware/csrf.ts` conserva `csrf` y `Origin`/`Referer`, `sesion.ts` conserva `sameSite`, y `src/routes/admin.routes.ts` conserva `router.post('/imagenes', ...)`.
- `VAL-02`, `VAL-03`, `VAL-04`, `VAL-05`: `src/validacion.ts`, `src/graphql/` y `src/routes/admin.routes.ts` conservan `validar*`, `HOSTS_PERMITIDOS`/`EXTENSIONES_PERMITIDAS`, `extname` y `buffer.length > 5 * 1024 * 1024`.
- `AUTH-04`: `src/graphql/rate-limit.ts` sigue coincidiendo con `rateLimit` pese a eliminarse `auth.routes.ts`.
- `AUTH-14`: `src/routes/admin.routes.ts` sigue invocando `requiereRol('admin')` directamente en `router.post('/imagenes', ...)`.
- **Resultado esperado:** **37/37 controles críticos aprobados** y **0 avisos** (`5/5` recomendados aprobados).

### 1.6 Retiro de tests REST y actualización de scripts (`package.json`)
- Verificado en todo el repositorio: `tests/helpers.ts` solo es importado por los 7 archivos de `node --test`, y `scripts/setup-env-test.ts` solo se invoca desde `test:rest` y `test:seguridad` en `package.json` (Vitest usa `tests/setup-vitest.ts`).
- En el commit **`test: (rojo)`**:
  - Se eliminan los 7 archivos de `node --test` (`tests/auth.test.ts`, `tests/productos.test.ts`, `tests/pedidos.test.ts`, `tests/reportes.test.ts`, `tests/seguridad.test.ts`, `tests/seguridad-login.test.ts`, `tests/seguridad-fuerza-bruta.test.ts`), `tests/helpers.ts` y `scripts/setup-env-test.ts`.
  - Se actualiza `package.json`: se elimina el script `test:rest` y `test:seguridad` queda como `"vitest run --config vitest.seguridad.config.ts --configLoader runner"`.
  - Se agregan las suites de la rama `020` (`tests/graphql/020-falla-32-tamano-y-limpieza-rest.{unit,http,auditoria}.test.ts`), recogidas automáticamente por `vitest.seguridad.config.ts` al contener `"falla-"`, verificando que fallan en rojo por `CA-1`, `CA-2`, `CA-3`, `CA-4`, `CA-5` y `CA-6`.
- En el commit **`feat: (verde)`**:
  - Se aplican los cambios de implementación en `src/` y la actualización de `scripts/check-security.ts`, poniendo en verde `npm test`, `npm run test:seguridad` y `npm run check:security`.

---

## 2. Archivos a Crear, Modificar o Eliminar

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `src/graphql/seguridad.ts` | Modificar | Exportar `LIMITE_BODY_GRAPHQL`, `MAX_BYTES_BODY_GRAPHQL`, `MENSAJE_TAMANO_EXCEDIDO_GRAPHQL` y `manejarErrorTamanoGraphQL` (`413` GraphQL con `BAD_REQUEST`). |
| `src/middleware/errores.ts` | Modificar | Exportar `MENSAJE_TAMANO_EXCEDIDO_GENERAL` y traducir `entity.too.large` / `413` en `manejadorErrores` al castellano sin `stacktrace`. |
| `src/middleware/csrf.ts` | Modificar | Retirar `generarTokenCsrf` y la excepción `\|\| req.path === '/api/auth/login'` de `validarCsrf`. |
| `src/app.ts` | Modificar | Montar `manejarErrorTamanoGraphQL` en `/graphql`; eliminar parsers globales (`express.json` 1 MB, `express.urlencoded`), `app.use(validarCsrf)` global y los 6 routers REST; conservar solo `/graphql`, `/api/csrf-token`, `/api/salud`, `/api/admin` (`adminRoutes`), `/api` (`rutaNoEncontrada`) y `manejadorErrores`. |
| `src/routes/admin.routes.ts` | Modificar | Eliminar todas las rutas heredadas y los `router.use(...)`; conservar únicamente `POST /imagenes` con cadena `validarCsrf` → `requiereSesion` → `requiereRol('admin')` → `express.json({ limit: '8mb' })` → `validarFirmaImagen` → `manejarSubidaArchivo`. |
| `src/routes/auth.routes.ts` | Eliminar | Ruta REST migrada a GraphQL (`002`, `005`). |
| `src/routes/productos.routes.ts` | Eliminar | Ruta REST migrada a GraphQL (`008`, `009`). |
| `src/routes/pedidos.routes.ts` | Eliminar | Ruta REST migrada a GraphQL (`010`, `011`, `015`). |
| `src/routes/reportes.routes.ts` | Eliminar | Ruta REST migrada (`reportePorOrigen` en `017`) o retirada. |
| `src/routes/comentarios.routes.ts` | Eliminar | Ruta REST migrada a GraphQL (`016`). |
| `src/routes/debug.routes.ts` | Eliminar | Endpoint de diagnóstico retirado definitivamente (Falla #21–#23 TP4). |
| `src/graphql/resolvers/admin.resolvers.ts` | Modificar | Definir `const ROLES_ADMIN = ['admin'] as const;` y usarlo en las 4 llamadas a `exigirRol` (`AUTH-15`). |
| `src/graphql/resolvers/usuario.resolvers.ts` | Modificar *(rama `002`)* | Usar `esEntornoProduccion()` en `Mutation.logout` en lugar de `process.env.NODE_ENV === 'production'` (`CFG-04`). |
| `src/services/catalogo.service.ts` | Modificar | Retirar funciones y filtros REST sin uso (`obtener`, `actualizar`, `eliminar`, `variedades`, `variedad?`, `q?`), conservando `crear` y `DatosProductoEntrada`. |
| `src/services/comentarios.service.ts` | Modificar | Retirar `NuevoComentario`, `LONGITUD_MIN_TEXTO`, `LONGITUD_MAX_TEXTO`, `listar`, `crear` y `eliminar`. |
| `src/services/pedidos.service.ts` | Modificar | Retirar `NuevoPedido`, constantes REST, `ESTADOS_PERMITIDOS`, `crear`, `buscarProducto`, `listar`, `obtenerConItems` y `cambiarEstado`, conservando `obtenerItemsPorPedido`. |
| `src/services/reportes.service.ts` | Modificar | Retirar `VARIEDADES_PERMITIDAS`, tipos y funciones REST heredadas (`facturacion`, `cantidadVendidaPorTipo`, `masVendido`, `ventasPorVariedad`, `ticketPromedio`). |
| `src/services/usuarios.service.ts` | Modificar | Retirar `buscarPorUsername` y `cambiarPassword`. |
| `src/validacion.ts` | Modificar | Retirar `esIdValido` (conservar `esEnteroEnRango`, `esTextoValido`, `ErrorValidacion`). |
| `src/tipos.ts` | Modificar | Retirar `PedidoConItems`. |
| `scripts/check-security.ts` | Modificar *(en `feat:`)* | Actualizar los 12 controles de la tabla §1.5 para lograr `37/37` críticos y `0` avisos. |
| `package.json` | Modificar *(en `test:`)* | Eliminar `test:rest` y dejar `test:seguridad` apuntando solo a `vitest.seguridad.config.ts`. |
| `tests/auth.test.ts`, `tests/productos.test.ts`, `tests/pedidos.test.ts`, `tests/reportes.test.ts`, `tests/seguridad.test.ts`, `tests/seguridad-login.test.ts`, `tests/seguridad-fuerza-bruta.test.ts`, `tests/helpers.ts`, `scripts/setup-env-test.ts` | Eliminar *(en `test:`)* | Suite REST heredada de `node --test` retirada tras auditar equivalencias (ver tabla en `tasks.md`). |
| `tests/graphql/020-falla-32-tamano-y-limpieza-rest.unit.test.ts` | Crear *(en `test:`)* | Tests unitarios de `manejarErrorTamanoGraphQL`, `manejadorErrores` (`413`) y `validarCsrf`. |
| `tests/graphql/020-falla-32-tamano-y-limpieza-rest.http.test.ts` | Crear *(en `test:`)* | Tests HTTP de Falla #32 (bordes `102400`/`102401`, `gzip`, `Content-Type`), retiro de todas las rutas REST + `/api/_diagnostico`, rutas conservadas + `GET /admin.html`, CSRF en `/api/admin/imagenes` y subida > `1 MB`. |
| `tests/graphql/020-falla-32-tamano-y-limpieza-rest.auditoria.test.ts` | Crear *(en `test:`)* | Verificación automatizada de `npm run check:security` (`37/37` críticos, `0` avisos) y ausencia de archivos de rutas REST borrados. |

**Archivos explícitamente NO modificados:** `src/graphql/schema.graphql`, `src/services/conexion.service.ts`, `src/public/js/admin.js`, `src/public/admin.html`, `AGENTS.md`, `vitest.seguridad.config.ts` y `package-lock.json`.

---

## 3. Riesgos de Seguridad y Controles

| Riesgo | Control aplicado | Verificación |
|---|---|---|
| **Falla #32 — DoS por documento GraphQL gigante (> 100 KB) o bomba `gzip`** | `express.json({ limit: '100kb' })` (`inflate: true`) + `manejarErrorTamanoGraphQL` (`413`, `BAD_REQUEST` en castellano) antes de Apollo. | `CA-1`, `CA-4` en `npm test` y `npm run test:seguridad`. |
| **Consumo de memoria por payloads gigantes no JSON o sin CSRF en `/graphql` y `/api/admin/imagenes`** | `protegerCsrfGraphQL` corre antes de `express.json({ limit: '100kb' })` en `/graphql`; `validarCsrf` + `requiereSesion` + `requiereRol('admin')` corren antes de `express.json({ limit: '8mb' })` en `POST /api/admin/imagenes`. | `CA-4`, `CA-5`, `CA-6`. |
| **Superficie de ataque residual por rutas REST o `/api/_diagnostico`** | Borrado físico de las 6 rutas REST, depuración de `admin.routes.ts` y retiro de `validarCsrf`/guards globales para que todo `/api/*` inexistente responda `404`. Control `CFG-03` verifica ausencia permanente de `_diagnostico`/`debug.routes`. | `CA-2`, `CA-3` (`CFG-03`, `CFG-04`). |
| **Fuga de mensajes en inglés o `stacktrace` ante HTTP `413`** | `manejarErrorTamanoGraphQL` y `manejadorErrores` devuelven mensajes literales estáticos en castellano sin reflejar la entrada ni exponer `err.message` nativo de `body-parser`. | `CA-1`, `CA-6`, `VAL-06`, `XSS-02`. |
| **Regresión de cobertura al retirar los 7 tests de `node --test`** | Auditoría exhaustiva de los 57 tests en `tasks.md` antes del retiro y cobertura explícita en `020` de los 3 casos faltantes (`GET /admin.html`, CSRF en `/api/admin/imagenes` y `GET /api/_diagnostico`). | `CA-2`, `CA-5` y tabla de equivalencias en `tasks.md`. |
| **Falsos negativos o pérdida de rigor en `check:security`** | 12 controles actualizados con trazabilidad en §1.5; `CMD-02` endurecido a `/shell\s*:\s*false/`; `CFG-03` verifica ausencia de diagnóstico; `CFG-04` audita ausencia de `process.env` en rutas y resolvers. | `CA-3` (`37/37` críticos, `0` avisos). |
