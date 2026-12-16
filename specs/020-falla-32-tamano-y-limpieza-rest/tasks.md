# Tareas 020 — Falla #32 (Límite de Tamaño en GraphQL), Limpieza de Rutas REST y Auditoría `check:security`

**Rama de trabajo:** `feat/020-falla-32-tamano-y-limpieza-rest` (rama base: `develop`).

Cada tarea detalla los archivos involucrados y el nombre exacto de cada test automatizado (`'CA-N: ...'`) en `tests/graphql/020-falla-32-tamano-y-limpieza-rest.*.test.ts` (recogidos automáticamente por `vitest.seguridad.config.ts` por contener `"falla-"`).

> **Orden obligatorio de commits TDD (`AGENTS.md` §4.2 y §4.3):**
> 1. **`spec: especificar 020-falla-32-tamano-y-limpieza-rest`** — Alta de `specs/020-falla-32-tamano-y-limpieza-rest/{spec,plan,tasks}.md`.
> 2. **`test: 020-falla-32-tamano-y-limpieza-rest (rojo)`** — Retira los 7 archivos de `node --test`, `tests/helpers.ts` y `scripts/setup-env-test.ts` (justificado con la tabla de equivalencias de este archivo), actualiza `package.json` (`test:seguridad` apunta solo a Vitest y se elimina `test:rest`), y crea las 3 suites `tests/graphql/020-falla-32-tamano-y-limpieza-rest.{unit,http,auditoria}.test.ts` verificando que **fallan en rojo** por ausencia de implementación (`CA-1` a `CA-6`). **No** se modifica `scripts/check-security.ts` en este commit.
> 3. **`feat: 020-falla-32-tamano-y-limpieza-rest (verde)`** — Implementa `T-1` a `T-6` (incluyendo los cambios en `scripts/check-security.ts`), poniendo en verde `npm run typecheck`, `npm test`, `npm run test:seguridad` y `npm run check:security` (`37/37` críticos, `0` avisos).

---

## Lista de Tareas

- [ ] **T-1: Implementar `manejarErrorTamanoGraphQL` en `src/graphql/seguridad.ts` y traducir `413` en `src/middleware/errores.ts`**
  - **Archivos:** `src/graphql/seguridad.ts`, `src/middleware/errores.ts`.
  - **Detalle:** Exportar `LIMITE_BODY_GRAPHQL = '100kb'`, `MAX_BYTES_BODY_GRAPHQL = 100 * 1024`, `MENSAJE_TAMANO_EXCEDIDO_GRAPHQL` y `manejarErrorTamanoGraphQL` (responde HTTP `413` con `{ data: null, errors: [{ message, extensions: { code: 'BAD_REQUEST' } }] }` ante `entity.too.large` / `status === 413`, y delega el resto a `next(err)`). En `src/middleware/errores.ts`, exportar `MENSAJE_TAMANO_EXCEDIDO_GENERAL` y traducir `entity.too.large` / `413` al castellano sin exponer `request entity too large` ni `stacktrace`.
  - **Tests que la cubren (`tests/graphql/020-falla-32-tamano-y-limpieza-rest.unit.test.ts`):**
    - `'CA-1: manejarErrorTamanoGraphQL responde HTTP 413 en formato GraphQL con BAD_REQUEST ante entity.too.large sin reflejar entrada'`
    - `'CA-1: manejarErrorTamanoGraphQL delega a next cualquier error distinto de limite de tamano'`
    - `'CA-6: manejadorErrores traduce entity.too.large al castellano con HTTP 413 sin exponer mensajes en ingles ni stacktrace'`

- [ ] **T-2: Eliminar las 6 rutas REST, limpiar `admin.routes.ts`, retirar parsers globales en `src/app.ts` y depurar `src/middleware/csrf.ts`**
  - **Archivos:** `src/app.ts`, `src/routes/admin.routes.ts`, `src/middleware/csrf.ts`; eliminar `src/routes/auth.routes.ts`, `src/routes/productos.routes.ts`, `src/routes/pedidos.routes.ts`, `src/routes/reportes.routes.ts`, `src/routes/comentarios.routes.ts` y `src/routes/debug.routes.ts`.
  - **Detalle:** Montar `manejarErrorTamanoGraphQL` en `/graphql` después de `express.json({ limit: LIMITE_BODY_GRAPHQL })`. Quitar `express.json({ limit: '1mb' })`, `express.urlencoded`, `app.use(validarCsrf)` y los 6 routers REST de `src/app.ts`, conservando `/graphql`, `GET /api/csrf-token`, `GET /api/salud`, `/api/admin`, `app.use('/api', rutaNoEncontrada)` y `manejadorErrores`. En `src/routes/admin.routes.ts`, dejar únicamente `router.post('/imagenes', validarCsrf, requiereSesion, requiereRol('admin'), express.json({ limit: '8mb' }), validarFirmaImagen, manejarSubidaArchivo)`. En `src/middleware/csrf.ts`, retirar `generarTokenCsrf` y la excepción `|| req.path === '/api/auth/login'`.
  - **Tests que la cubren:**
    - `tests/graphql/020-falla-32-tamano-y-limpieza-rest.unit.test.ts`:
      - `'CA-5: validarCsrf exige token CSRF incluso sobre rutas antes exentas como /api/auth/login'`
    - `tests/graphql/020-falla-32-tamano-y-limpieza-rest.http.test.ts`:
      - `'CA-1: POST /graphql rechaza body JSON mayor a 100 KB con HTTP 413 BAD_REQUEST en castellano sin invocar Apollo ni tocar la base'`
      - `'CA-4: POST /graphql acepta consulta legitima de exactamente 102400 bytes y consulta grande menor a 100 KB con HTTP 200 y data'`
      - `'CA-4: POST /graphql rechaza body JSON de exactamente 102401 bytes con HTTP 413 BAD_REQUEST sin invocar Apollo'`
      - `'CA-4: POST /graphql rechaza body comprimido con gzip que descomprimido supera 100 KB con HTTP 413 BAD_REQUEST'`
      - `'CA-4: POST /graphql rechaza Content-Type distinto de application/json mayor a 100 KB con HTTP 400 BAD_REQUEST antes de parsear'`
      - `'CA-2: las rutas REST eliminadas de productos, pedidos, auth, reportes, comentarios y admin responden 404 Ruta no encontrada con cualquier metodo y sesion'`
      - `'CA-2: GET /api/_diagnostico responde 404 Ruta no encontrada sin exponer secretos ni process.env'`
      - `'CA-5: POST /graphql, GET /api/salud, GET /api/csrf-token y GET /admin.html permanecen operativos'`
      - `'CA-5: POST /api/admin/imagenes rechaza sin token CSRF, con token invalido o con Origin no permitido con HTTP 403 y acepta con token valido'`
      - `'CA-6: POST /api/admin/imagenes acepta una imagen PNG valida mayor a 1 MB y menor a 5 MB con HTTP 200 tras retirar los parsers globales'`
      - `'CA-6: POST /api/admin/imagenes rechaza payloads mayores a 8 MB con HTTP 413 en castellano y bloquea sin CSRF o sin rol ADMIN antes de parsear'`
    - `tests/graphql/020-falla-32-tamano-y-limpieza-rest.auditoria.test.ts`:
      - `'CA-2: en src/routes/ solo permanece admin.routes.ts y no existen las seis rutas REST eliminadas'`

- [ ] **T-3: Limpiar código muerto verificado en `src/services/`, `src/validacion.ts` y `src/tipos.ts`**
  - **Archivos:** `src/services/catalogo.service.ts`, `src/services/comentarios.service.ts`, `src/services/pedidos.service.ts`, `src/services/reportes.service.ts`, `src/services/usuarios.service.ts`, `src/validacion.ts`, `src/tipos.ts`.
  - **Detalle:** Retirar exclusivamente los símbolos listados en `plan.md` §1.4 con 0 usos en resolvers, servicios y `tests/graphql/`. Conservar obligatoriamente `catalogo.service.ts:crear` / `DatosProductoEntrada` (usados en `003`) y `pedidos.service.ts:obtenerItemsPorPedido` (usada en `010`). **No** modificar `src/services/conexion.service.ts`.
  - **Verificación:** `npm run typecheck` y `npm test` (toda la suite `001`–`020` en verde sin regresiones).

- [ ] **T-4: Ajustes mínimos en resolvers para `AUTH-15` y `CFG-04`**
  - **Archivos:** `src/graphql/resolvers/admin.resolvers.ts`, `src/graphql/resolvers/usuario.resolvers.ts` *(archivo de la rama `002`)*.
  - **Detalle:** En `admin.resolvers.ts`, definir `const ROLES_ADMIN = ['admin'] as const;` y utilizarlo en las 4 llamadas a `exigirRol(context, ROLES_ADMIN)`. En `usuario.resolvers.ts`, sustituir `process.env.NODE_ENV === 'production'` en `Mutation.logout` por `esEntornoProduccion()` importada desde `../seguridad`.
  - **Verificación:** Suites `002`, `017` y `npm run check:security`.

- [ ] **T-5: Actualizar `scripts/check-security.ts` para la arquitectura GraphQL (`37/37` críticos, `0` avisos)**
  - **Archivos:** `scripts/check-security.ts` *(solo en commit `feat:`)*.
  - **Detalle:** Aplicar exactamente los 12 ajustes documentados en `plan.md` §1.5 (`SQLI-01`, `XSS-02`, `XSS-04`, `VAL-01`, `VAL-06`, `AUTH-11`, `AUTH-12`, `AUTH-15`, `CMD-02` con `/shell\s*:\s*false/`, `CMD-03`, `CFG-03` como `ausente` con `/_diagnostico|debug\.routes/i`, y `CFG-04`). Verificar que todos los controles siguen encontrando sus patrones tras `T-3`.
  - **Tests que la cubren (`tests/graphql/020-falla-32-tamano-y-limpieza-rest.auditoria.test.ts`):**
    - `'CA-3: scripts/check-security.ts audita src/graphql/, src/services/ y src/routes/admin.routes.ts sin apuntar a rutas REST eliminadas'`
    - `'CA-3: npm run check:security aprueba 37/37 controles criticos con salida 0 y 0 avisos nuevos'`

- [ ] **T-6: Retiro de los 7 tests REST, `tests/helpers.ts`, `scripts/setup-env-test.ts` y actualización de `package.json`**
  - **Archivos:** `package.json`; eliminar `tests/auth.test.ts`, `tests/productos.test.ts`, `tests/pedidos.test.ts`, `tests/reportes.test.ts`, `tests/seguridad.test.ts`, `tests/seguridad-login.test.ts`, `tests/seguridad-fuerza-bruta.test.ts`, `tests/helpers.ts` y `scripts/setup-env-test.ts` *(en commit `test: (rojo)`)*.
  - **Detalle:** Eliminar el script `test:rest` y actualizar `test:seguridad` a `"vitest run --config vitest.seguridad.config.ts --configLoader runner"`, sin tocar `vitest.seguridad.config.ts` ni las dependencias instaladas.

- [ ] **T-7: Verificación integral de calidad, seguridad y cero regresiones**
  - **Comandos:** `npm run typecheck`, `npm test`, `npm run test:seguridad`, `npm run check:security`.
  - **Criterio:** Cero `any`, cero errores de TypeScript, todos los tests de `tests/graphql/` (`001`–`020`) en verde en `npm test` y `npm run test:seguridad`, y `npm run check:security` aprobando `37/37` controles críticos con `0` avisos.

---

## Tabla Completa de Equivalencias de los 57 Tests REST (Verificación para Retiro en Rama `020`)

> **Conteo verificado en `develop`:** Los 7 archivos de `node --test` contienen exactamente **57** bloques `test(...)`: `tests/auth.test.ts` (**6**), `tests/productos.test.ts` (**9**), `tests/pedidos.test.ts` (**5**), `tests/reportes.test.ts` (**8**), `tests/seguridad.test.ts` (**24**), `tests/seguridad-login.test.ts` (**3**) y `tests/seguridad-fuerza-bruta.test.ts` (**2**).
>
> **Resumen:** **50** tests ya tienen equivalente completo en `develop` (ramas `001`–`019`), **3** se cubren o completan en esta rama `020` (`GET /admin.html`, `GET /api/_diagnostico` y la parte REST de CSRF en `POST /api/admin/imagenes`) y **4** quedan sin equivalente por funcionalidad retirada (`facturacion`, `cantidad-vendida` y `mas-vendido` de `tests/reportes.test.ts`).

### 1. `tests/auth.test.ts` (6 tests)

| # | Nombre exacto del test REST | Rama | Archivo y nombre exacto del test equivalente en Vitest |
|---|---|---|---|
| 1 | `el login con credenciales válidas devuelve la sesión` | `002` | `tests/graphql/002-sesion-login-logout-yo.http.test.ts` — `'CA-1: POST /graphql login valido emite cookie sid con HttpOnly, SameSite=Lax y Secure en produccion'` y `002-sesion-login-logout-yo.resolver.test.ts` — `'CA-1: Mutation.login autentica credenciales validas en los cuatro roles devolviendo Usuario tipado'` |
| 2 | `GET /api/auth/yo devuelve el usuario de la sesión` | `002` | `tests/graphql/002-sesion-login-logout-yo.http.test.ts` — `'CA-5: POST /graphql Query.yo devuelve el usuario autenticado al enviar la cookie sid de login'` |
| 3 | `un password incorrecto es rechazado` | `002` | `tests/graphql/002-sesion-login-logout-yo.http.test.ts` — `'CA-2: POST /graphql login rechaza contrasena incorrecta y usuario inexistente sin emitir cookie sid'` |
| 4 | `un usuario inexistente es rechazado` | `002` | `tests/graphql/002-sesion-login-logout-yo.http.test.ts` — `'CA-2: POST /graphql login rechaza contrasena incorrecta y usuario inexistente sin emitir cookie sid'` |
| 5 | `sin sesión, /api/auth/yo responde 401` | `002` | `tests/graphql/002-sesion-login-logout-yo.http.test.ts` — `'CA-6: POST /graphql Query.yo devuelve null sin cookie o cuando la sesion vence por TTL o vida maxima'` *(en el contrato GraphQL `Query.yo` devuelve `null` sin sesión)* |
| 6 | `el logout responde 200` | `002` | `tests/graphql/002-sesion-login-logout-yo.http.test.ts` — `'CA-7: POST /graphql Mutation.logout destruye la sesion en el servidor e invalida reutilizar la cookie sid'` |

### 2. `tests/productos.test.ts` (9 tests)

| # | Nombre exacto del test REST | Rama | Archivo y nombre exacto del test equivalente en Vitest |
|---|---|---|---|
| 7 | `GET /api/productos devuelve el catálogo completo` | `008` | `tests/graphql/008-catalogo-con-filtros.http.test.ts` — `'CA-4: inyeccion SQL en variables de la query HTTP es inocua'` *(verifica 20 productos)* y `008-catalogo-con-filtros.unit.test.ts` — `'CA-2: listar sin filtros devuelve solo activos con precio de calcularPrecio'` *(verifica 20 activos)* |
| 8 | `el catálogo incluye café de los tres orígenes y pastelería` | `009` | `tests/graphql/009-precio-del-dominio.resolver.test.ts` — `'CA-2: el precio de todos los productos coincide con calcularPrecio() y con la tabla de la consigna'`, `'CA-3: variedad devuelve nombre y descripcion del dominio para cafes'` y `'CA-4: variedad, tamanio y gramosCafe son null en pasteleria'` |
| 9 | `GET /api/productos?tipo=espresso devuelve los 9 espressos` | `008` / `009` | `tests/graphql/009-precio-del-dominio.resolver.test.ts` — `'CA-6: tipo devuelve el enum GraphQL para espresso, filtrado y pasteleria'` y `008-catalogo-con-filtros.resolver.test.ts` — `'CA-1: productos combina los cuatro filtros'` *(verifica que el filtro `tipo: EXPRESO` devuelve únicamente productos de tipo `EXPRESO`; no se repite la aserción puntual del conteo aislado `length === 9` para `EXPRESO`, mientras que el conteo `9` sí se verifica sobre `FILTRADO` en `009` CA-3)* |
| 10 | `GET /api/productos?tipo=pasteleria devuelve 2 productos` | `008` / `009` | `tests/graphql/008-catalogo-con-filtros.resolver.test.ts` — `'CA-3: productos expone tipo como enum GraphQL'` *(verifica `length === 2`)* y `009-precio-del-dominio.resolver.test.ts` — `'CA-4: variedad, tamanio y gramosCafe son null en pasteleria'` |
| 11 | `GET /api/productos?variedad=Colombia filtra por origen` | `008` | `tests/graphql/008-catalogo-con-filtros.resolver.test.ts` — `'CA-1: productos combina los cuatro filtros'` y `008-catalogo-con-filtros.http.test.ts` — `'CA-9: anonimo consulta productos y producto por POST /graphql con HTTP 200'` *(verifica el filtrado exacto por `origen: "Colombia"` combinado con `tipo` y `texto`; no se repite el conteo aislado `length === 6` sin otros filtros)* |
| 12 | `el precio final se calcula como costo del café + precio base` | `009` | `tests/graphql/009-precio-del-dominio.resolver.test.ts` — `'CA-2: el precio de todos los productos coincide con calcularPrecio() y con la tabla de la consigna'` *(verifica `Espresso Pocillo Brasil === 5020`)* |
| 13 | `los precios del parcial se respetan en todo el catálogo` | `009` | `tests/graphql/009-precio-del-dominio.resolver.test.ts` — `'CA-2: el precio de todos los productos coincide con calcularPrecio() y con la tabla de la consigna'` *(verifica todos los productos del catálogo contra `calcularPrecio()` y los precios puntuales del parcial)* |
| 14 | `GET /api/productos/:id devuelve un producto` | `008` | `tests/graphql/008-catalogo-con-filtros.resolver.test.ts` — `'CA-6: producto devuelve el producto activo por id'` y `008-catalogo-con-filtros.http.test.ts` — `'CA-9: anonimo consulta productos y producto por POST /graphql con HTTP 200'` |
| 15 | `GET /api/productos/:id inexistente devuelve 404` | `008` | `tests/graphql/008-catalogo-con-filtros.resolver.test.ts` — `'CA-7: producto inexistente o inactivo devuelve null'` y `008-catalogo-con-filtros.http.test.ts` — `'CA-7: producto inexistente por HTTP devuelve data.producto null'` *(en GraphQL `Query.producto(id)` devuelve `null` si no existe)* |

### 3. `tests/pedidos.test.ts` (5 tests)

| # | Nombre exacto del test REST | Rama | Archivo y nombre exacto del test equivalente en Vitest |
|---|---|---|---|
| 16 | `POST /api/pedidos calcula el total del pedido` | `010` / `011` | `tests/graphql/011-seguir-un-pedido.resolver.test.ts` — `'CA-6: escenarios migrados de tests/pedidos.test.ts coinciden exactamente con calcularPrecio() por cantidad'` y `011-seguir-un-pedido.http.test.ts` — `'CA-6: flujo HTTP crearPedido seguido de ConsultarPedido replica los casos de tests/pedidos.test.ts'` |
| 17 | `el total es la suma de calcularPrecio() por cantidad` | `010` / `011` | `tests/graphql/010-crear-pedido.unit.test.ts` — `'CA-1: crearPedido persiste el pedido en estado pendiente con mesa_id y total calculado por calcularPrecio()'` y `011-seguir-un-pedido.resolver.test.ts` — `'CA-6: escenarios migrados de tests/pedidos.test.ts coinciden exactamente con calcularPrecio() por cantidad'` |
| 18 | `GET /api/pedidos lista los pedidos de todas las mesas` | `015` | `tests/graphql/015-cola-de-la-barra-api.http.test.ts` — `'CA-4: POST /graphql Query.pedidos lista todos los pedidos en orden FIFO y filtra por mesaId y estado'` y `015-cola-de-la-barra-api.resolver.test.ts` — `'CA-4: Query.pedidos sin filtros devuelve todos los estados y pedidos con y sin mesa en orden FIFO, y filtra por mesaId, estado y ambos'` |
| 19 | `GET /api/pedidos/:id devuelve el pedido con sus items` | `011` | `tests/graphql/011-seguir-un-pedido.http.test.ts` — `'CA-7: cliente anonimo consulta un pedido completo por POST /graphql con HTTP 200'` y `'CA-6: flujo HTTP crearPedido seguido de ConsultarPedido replica los casos de tests/pedidos.test.ts'` |
| 20 | `el estado de un pedido se puede actualizar` | `015` | `tests/graphql/015-cola-de-la-barra-api.http.test.ts` — `'CA-2: POST /graphql Mutation.cambiarEstadoPedido actualiza el estado con sesion de BARISTA y ADMIN y persiste en minusculas canonicas'` |

### 4. `tests/reportes.test.ts` (8 tests)

| # | Nombre exacto del test REST | Rama | Archivo y nombre exacto del test equivalente en Vitest / Justificación |
|---|---|---|---|
| 21 | `GET /api/reportes/facturacion devuelve el total facturado` | — | **Sin equivalente: funcionalidad retirada.** El contrato `src/graphql/schema.graphql` no expone facturación global (únicamente `Query.reportePorOrigen`). |
| 22 | `la facturación crece al crear un pedido` | — | **Sin equivalente: funcionalidad retirada.** Dependía de `GET /api/reportes/facturacion`; el cálculo de total al crear pedidos sigue cubierto por `010`/`011` y la agregación de ventas por origen por `017`. |
| 23 | `GET /api/reportes/cantidad-vendida agrupa por tipo` | — | **Sin equivalente: funcionalidad retirada.** El contrato `src/graphql/schema.graphql` no incluye reporte agrupado por tipo de producto. |
| 24 | `GET /api/reportes/mas-vendido devuelve el producto más vendido` | — | **Sin equivalente: funcionalidad retirada.** El contrato `src/graphql/schema.graphql` no incluye reporte de producto más vendido. |
| 25 | `GET /api/reportes/ventas-por-variedad filtra por origen` | `017` | `tests/graphql/017-administracion.http.test.ts` — `'CA-7: POST /graphql Query.reportePorOrigen devuelve totales enteros por origen ordenados alfabeticamente'` y `'CA-8: POST /graphql Query.reportePorOrigen respeta bordes en -03:00 y rechaza rango o fecha inexistente con BAD_USER_INPUT'` |
| 26 | `la página principal se sirve` | `014` | `tests/graphql/014-frontend-sitio-publico.http.test.ts` — `'CA-6: Express sirve index.html (con script type module sin inline), graphql.js y app.js con HTTP 200'` |
| 27 | `el panel de administración se sirve` | **`020`** | `tests/graphql/020-falla-32-tamano-y-limpieza-rest.http.test.ts` — `'CA-5: POST /graphql, GET /api/salud, GET /api/csrf-token y GET /admin.html permanecen operativos'` |
| 28 | `GET /api/salud responde ok` | `001` / `020` | `tests/graphql/001-endpoint-unico.http.test.ts` — `'CA-6: GET /api/salud conserva respuesta HTTP 200 ok true para healthcheck'` *(verificado además en `020` CA-5)* |

### 5. `tests/seguridad.test.ts` (24 tests — tabla de la `019` actualizada sobre `develop`)

| # | Categoría en `tests/seguridad.test.ts` | Nombre exacto del test REST | Rama | Archivo y nombre exacto del test equivalente en Vitest |
|---|---|---|---|---|
| 29 (1) | Inyección SQL | `la búsqueda del catálogo NO se puede ampliar con SQL` | `008` | `tests/graphql/008-catalogo-con-filtros.http.test.ts` — `'CA-4: inyeccion SQL en variables de la query HTTP es inocua'`, `008-catalogo-con-filtros.resolver.test.ts` — `'CA-4: productos con inyeccion SQL en texto y origen no altera la consulta'` y `008-catalogo-con-filtros.unit.test.ts` — `'CA-4: listar con inyeccion SQL en texto y origen devuelve vacio y la tabla sigue intacta'` |
| 30 (2) | Inyección SQL | `el filtro por origen NO se puede ampliar con SQL` | `008` | `tests/graphql/008-catalogo-con-filtros.http.test.ts` — `'CA-4: inyeccion SQL en variables de la query HTTP es inocua'`, `008-catalogo-con-filtros.resolver.test.ts` — `'CA-4: productos con inyeccion SQL en texto y origen no altera la consulta'` y `008-catalogo-con-filtros.unit.test.ts` — `'CA-4: listar con inyeccion SQL en texto y origen devuelve vacio y la tabla sigue intacta'` |
| 31 (3) | Inyección SQL | `el filtro por mesa NO se puede ampliar con SQL` | `015` | `tests/graphql/015-cola-de-la-barra-api.http.test.ts` — `'CA-6: POST /graphql Query.pedidos con payload SQLi en variable mesaId responde BAD_USER_INPUT con mensaje generico sin reflejar el payload'` y `015-cola-de-la-barra-api.resolver.test.ts` — `'CA-6: Query.pedidos rechaza payload SQLi en variable mesaId para rol autorizado con BAD_USER_INPUT y mensaje generico sin reflejar entrada ni tocar la base'` |
| 32 (4) | Inyección SQL | `el reporte por origen NO filtra otras tablas con UNION` | `017` | `tests/graphql/017-administracion.http.test.ts` — `'CA-8: POST /graphql Query.reportePorOrigen respeta bordes en -03:00 y rechaza rango o fecha inexistente con BAD_USER_INPUT'`, `017-administracion.resolver.test.ts` — `'CA-8: Query.reportePorOrigen filtra por desde y hasta en -03:00 incluyendo pedido de 23:30 Argentina y rechaza fechas invalidas'` y `017-administracion.unit.test.ts` — `'CA-8: esFechaCalendarioValida rechaza fechas inexistentes, vacias o con espacios y acepta YYYY-MM-DD validas'` *(el vector `UNION` sobre `variedad` desaparece porque `reportePorOrigen` solo acepta fechas estrictas `YYYY-MM-DD`, SQL parametrizado `$1/$2` y rol `ADMIN`)* |
| 33 (5) | Inyección SQL | `la aplicación NO se conecta con un superusuario de la base` | `019` | `tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts` — `'CA-2: la aplicacion NO se conecta con un superusuario de la base'` |
| 34 (6) | Cross-Site Scripting | `el servidor NO devuelve HTML sin escapar en los errores` | `019` / `008` | `tests/graphql/019-falla-31-sugerencias.http.test.ts` — `'CA-6: POST /graphql nunca devuelve HTML sin escapar ni valores reflejados en errores de coercion de variables en ningun entorno'`, `'CA-1: POST /graphql en production oculta Did you mean, nombres del esquema y literales inline en errores de validacion'` y `'CA-5: POST /graphql en production no refleja script en errores de sintaxis GRAPHQL_PARSE_FAILED'`; `tests/graphql/008-catalogo-con-filtros.http.test.ts` — `'CA-8: id invalido por HTTP responde BAD_USER_INPUT sin reflejar el valor'` |
| 35 (7) | Cross-Site Scripting | `el login NO devuelve HTML sin escapar en el mensaje de error` | `002` | `tests/graphql/002-seguridad-login.http.test.ts` — `'CA-11: login en GraphQL nunca refleja etiquetas script en errors[].message'` |
| 36 (8) | Cross-Site Scripting | `el cliente NO inserta datos con innerHTML` | `019` | `tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts` — `'CA-2: el cliente NO inserta datos con innerHTML'` |
| 37 (9) | CSRF | `existe un token anti-CSRF y las peticiones sin token se rechazan` | `006` + **`020`** | GraphQL (`006`): `tests/graphql/006-falla-29-batching-csrf.http.test.ts` — `'CA-2: POST /graphql rechaza mutaciones con sesion sid activa cuando llegan con text/plain, form-urlencoded, multipart o sin Content-Type sin responder HTTP 500'` y `'CA-3: GET /graphql con query sin cabecera de preflight es bloqueado por csrfPrevention con HTTP 400 BAD_REQUEST'`. Ruta REST remanente (`020`): `tests/graphql/020-falla-32-tamano-y-limpieza-rest.http.test.ts` — `'CA-5: POST /api/admin/imagenes rechaza sin token CSRF, con token invalido o con Origin no permitido con HTTP 403 y acepta con token valido'` y `'CA-5: POST /graphql, GET /api/salud, GET /api/csrf-token y GET /admin.html permanecen operativos'`. |
| 38 (10) | Validación de entrada | `no se aceptan cantidades negativas` | `010` | `tests/graphql/010-crear-pedido.resolver.test.ts` — `'CA-4: crearPedido rechaza cantidad 0, negativa y 21 con BAD_USER_INPUT en castellano'` y `010-crear-pedido.unit.test.ts` — `'CA-4: esquemaNuevoPedido rechaza cantidad 0, negativa, 21 o decimal con BAD_USER_INPUT'` |
| 39 (11) | Validación de entrada | `no se aceptan cantidades no numéricas` | `010` / `019` | `tests/graphql/010-crear-pedido.http.test.ts` — `'CA-4: POST /graphql rechaza cantidad invalida (0, decimal, 21) con BAD_USER_INPUT en castellano'`, `010-crear-pedido.resolver.test.ts` — `'CA-4: crearPedido rechaza cantidad 0, negativa y 21 con BAD_USER_INPUT en castellano'` y `tests/graphql/019-falla-31-sugerencias.http.test.ts` — `'CA-6: POST /graphql nunca devuelve HTML sin escapar ni valores reflejados en errores de coercion de variables en ningun entorno'` *(en `010` se prueba coerción inválida `1.5` sobre `cantidad: Int!` y en `019` se prueba rechazo de cadena de texto sobre variable `Int!`; no se repite literalmente el valor `'muchos'` en `crearPedido`)* |
| 40 (12) | Validación de entrada | `no se aceptan reseñas sin límite de longitud` | `016` | `tests/graphql/016-resenas.unit.test.ts` — `'CA-6: esquemaCrearResena rechaza 501 caracteres en unidades UTF-16'` y `016-resenas.resolver.test.ts` — `'CA-6: crearResena rechaza texto de 501 caracteres con BAD_USER_INPUT'` |
| 41 (13) | Validación de entrada | `no se aceptan archivos ejecutables ni se escribe fuera de uploads` | `017` | `tests/graphql/017-administracion.http.test.ts` — `'CA-4: POST /api/admin/imagenes rechaza path traversal, extension prohibida y Base64 invalido con 400'` y `'CA-4: POST /api/admin/imagenes rechaza firma binaria incongruente con la extension con 400 sin reflejar el nombre'` |
| 42 (14) | Autenticación y sesiones | `las contraseñas NO se guardan en texto plano` | `019` | `tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts` — `'CA-2: las contrasenas NO se guardan en texto plano'` |
| 43 (15) | Autenticación y sesiones | `la cookie de sesión lleva HttpOnly, Secure y SameSite` | `002` | `tests/graphql/002-sesion-login-logout-yo.http.test.ts` — `'CA-1: POST /graphql login valido emite cookie sid con HttpOnly, SameSite=Lax y Secure en produccion'` |
| 44 (16) | Autenticación y sesiones | `el identificador de sesión es aleatorio y no predecible` | `002` | `tests/graphql/002-sesion-login-logout-yo.http.test.ts` — `'CA-1: POST /graphql login valido emite cookie sid con HttpOnly, SameSite=Lax y Secure en produccion'` y `'CA-8: POST /graphql Mutation.login regenera el identificador sid e invalida la sesion previa'` |
| 45 (17) | Autenticación y sesiones | `el logout invalida la sesión en el servidor` | `002` | `tests/graphql/002-sesion-login-logout-yo.http.test.ts` — `'CA-7: POST /graphql Mutation.logout destruye la sesion en el servidor e invalida reutilizar la cookie sid'` |
| 46 (18) | Autenticación y sesiones | `un usuario sin rol admin NO puede entrar al panel` | `017` | `tests/graphql/017-administracion.http.test.ts` — `'CA-1: POST /graphql rechaza operaciones de administracion con UNAUTHENTICATED sin cookie sid y con FORBIDDEN sin rol ADMIN'` y `'CA-4: POST /api/admin/imagenes rechaza anonimo con 401 y rol cliente con 403'` |
| 47 (19) | Autenticación y sesiones | `un usuario NO puede cambiar su propio rol a admin` | `017` | `tests/graphql/017-administracion.http.test.ts` — `'CA-1: POST /graphql rechaza operaciones de administracion con UNAUTHENTICATED sin cookie sid y con FORBIDDEN sin rol ADMIN'` y `'CA-2: POST /graphql cambiarRol con usuarioId propio del ADMIN responde BAD_USER_INPUT'` |
| 48 (20) | Inyección de comandos | `el endpoint de conexión NO ejecuta el comando inyectado` | `017` | `tests/graphql/017-administracion.http.test.ts` — `'CA-3: POST /graphql probarConexion con inyeccion de comandos responde BAD_USER_INPUT sin reflejar el host'` y `017-administracion.unit.test.ts` — `'CA-9: probarConexion en servicio ejecuta ping con shell false y devuelve true ante codigo 0'` |
| 49 (21) | Inyección de comandos | `el endpoint de conexión NO ejecuta un segundo comando encadenado` | `017` | `tests/graphql/017-administracion.http.test.ts` — `'CA-3: POST /graphql probarConexion con inyeccion de comandos responde BAD_USER_INPUT sin reflejar el host'` y `017-administracion.resolver.test.ts` — `'CA-3: probarConexion rechaza host con metacaracteres o fuera de lista blanca con BAD_USER_INPUT sin invocar spawn'` |
| 50 (22) | Configuración y exposición | `el endpoint de diagnóstico NO expone secretos` | **`020`** | `tests/graphql/020-falla-32-tamano-y-limpieza-rest.http.test.ts` — `'CA-2: GET /api/_diagnostico responde 404 Ruta no encontrada sin exponer secretos ni process.env'` |
| 51 (23) | Configuración y exposición | `la API NO devuelve stack traces al cliente` | `001` | `tests/graphql/001-endpoint-unico.unit.test.ts` — `'CA-5: formatearErrorGraphQL oculta stack trace y detalles SQL devolviendo INTERNAL_SERVER_ERROR'` y `001-endpoint-unico.resolver.test.ts` — `'CA-5: executeOperation enmascara excepciones inesperadas sin filtrar stack ni SQL'` |
| 52 (24) | Configuración y exposición | `el sitio envía cabeceras de seguridad` | `019` | `tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts` — `'CA-2: el sitio envia cabeceras de seguridad'` |

### 6. `tests/seguridad-login.test.ts` (3 tests)

| # | Nombre exacto del test REST | Rama | Archivo y nombre exacto del test equivalente en Vitest |
|---|---|---|---|
| 53 | `los mensajes de login son genéricos (sin enumeración de usuarios)` | `002` | `tests/graphql/002-seguridad-login.http.test.ts` — `'CA-2: los mensajes de login en GraphQL son genericos e identicos sin enumeracion de usuarios'` |
| 54 | `el login NO acepta el bypass con payload SQL` | `002` | `tests/graphql/002-seguridad-login.http.test.ts` — `'CA-9: login en GraphQL bloquea bypass SQL OR 1=1 y no deja sesion abierta en Query.yo'` |
| 55 | `el login NO acepta el payload que comenta la contraseña` | `002` | `tests/graphql/002-seguridad-login.http.test.ts` — `'CA-10: login en GraphQL bloquea payload admin con comentario SQL sin contrasena valida'` |

### 7. `tests/seguridad-fuerza-bruta.test.ts` (2 tests)

| # | Nombre exacto del test REST | Rama | Archivo y nombre exacto del test equivalente en Vitest |
|---|---|---|---|
| 56 | `el login bloquea o limita los intentos repetidos` | `005` | `tests/graphql/005-falla-26-alias.http.test.ts` — `'CA-4: POST /graphql bloquea intentos repetidos de login sobre una cuenta con TOO_MANY_REQUESTS mientras otra cuenta en otra IP sigue operativa'` y `'CA-6: POST /graphql bloquea password spraying desde la misma IP tras 10 intentos aunque cambie de usuario e ignora X-Forwarded-For falso'` |
| 57 | `el login correcto sigue funcionando después de un bloqueo` | `005` | `tests/graphql/005-falla-26-alias.http.test.ts` — `'CA-4: POST /graphql bloquea intentos repetidos de login sobre una cuenta con TOO_MANY_REQUESTS mientras otra cuenta en otra IP sigue operativa'` *(verifica bloqueo con clave correcta en la cuenta afectada mientras otra cuenta sigue operativa)* y `005-falla-26-alias.unit.test.ts` — `'CA-7: rateLimit reinicia fallos tras login exitoso previo al bloqueo y libera al vencer la ventana de 15 minutos'` *(verifica recuperación tras vencer la ventana)* |
