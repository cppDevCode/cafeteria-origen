# Plan Técnico 007 — Pantalla Cola de la Barra (`barra.html`) y Entorno Test (`resetear` / `sembrar`)

## 1. Archivos a Crear o Modificar

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `src/db.ts` | Modificar | Guardar `backupInicialMemoria` (`baseMemoria.backup()`) al crear `poolMemoria` y exportar `restaurarBaseMemoria(): boolean` (devuelve `true` en memoria `pg-mem`, `false` en PostgreSQL real). |
| `src/graphql/seguridad.ts` | Modificar | Exportar `esEntornoTest(entorno?: string): boolean` (`(entorno ?? process.env.NODE_ENV) === 'test'`). |
| `src/services/test-entorno.service.ts` | Crear | Implementar `resetearEntornoTest()` y `sembrarEntornoTest()` con SQL 100% parametrizado compatible con `pg-mem` y `origen_app` (solo `SELECT/INSERT/UPDATE/DELETE`), limpiando sesiones y rate limit. |
| `src/graphql/resolvers/test.resolvers.ts` | Crear | Definir `TYPE_DEFS_TEST` (`extend type Mutation { resetear: Boolean! sembrar: Boolean! }`), contrato estricto `ResolversEntornoTest` (cero `any`) y `testResolvers` con guard defensivo `esEntornoTest()` delegando en `test-entorno.service.ts`. |
| `src/graphql/servidor.ts` | Modificar | Extender `combinarResolvers` para aceptar múltiples objetos parciales de resolvers tipados sin `any`, registrar `TYPE_DEFS_TEST` + `testResolvers` en `crearServidorApollo` **solo** cuando `esEntornoTest(entornoEfectivo)` es `true`, y mantener 3 instancias perezosas aisladas en `crearMiddlewareGraphQL()` (`production`, `development`, `test`). |
| `src/public/barra.html` | Crear | Pantalla de Cola de la Barra con header unificado (`index.html`), `#vista-login`, `#vista-sin-permisos`, `#vista-barra` (`#lista-pendientes`, `#lista-en-preparacion`, `#lista-listos`, `#barra-feedback`, `#btn-refrescar`, `#btn-logout`, `#estado-refresco`), cargando `<script type="module" src="/js/barra.js"></script>` sin inline JS/CSS/eventos. |
| `src/public/js/barra.js` | Crear | Módulo ES importando `{ consultar, ErrorGraphQL }` de `./graphql.js`. Exporta constantes de operaciones nombradas (`QUERY_SESION_ACTUAL`, `QUERY_COLA_DE_LA_BARRA`, `MUTATION_CAMBIAR_ESTADO_PEDIDO`, `MUTATION_LOGIN_BARRA`, `MUTATION_LOGOUT_BARRA`), constantes de dominio (`INTERVALO_REFRESCO_MS = 10_000`, mapas de transición), helpers puros y controladores testeables + inicializador protegido con `typeof document !== 'undefined'`. |
| `src/public/css/styles.css` | Modificar | Agregar estilos de la vista de barra (`/* ============================== BARRA ============================== */`: grilla de columnas, tarjetas de pedido, lista de ítems y badges `.badge-pendiente` / `.badge-en-preparacion`). |
| `tests/types/public-js.d.ts` | Modificar | Agregar `declare module '*public/js/barra.js'` con tipos estrictos (cero `any`) para importar `barra.js` desde Vitest con `tsc --noEmit` limpio. |
| `tests/graphql/007-frontend-cola-barra.unit.test.ts` | Crear *(fase roja)* | Tests unitarios de helpers puros de `barra.js`, AST/selección/costo de `ColaDeLaBarra`, `esEntornoTest`, `resetearEntornoTest`, `sembrarEntornoTest` y auditoría estática (`barra.html`/`barra.js`). |
| `tests/graphql/007-frontend-cola-barra.resolver.test.ts` | Crear *(fase roja)* | Tests de controladores de `barra.js` (`cargarColaConCliente`, `avanzarEstadoConCliente`, `iniciarRefrescoAutomatico`) sobre `ApolloServer.executeOperation` y tests directos de `testResolvers` (`test` vs `production`/`development`). |
| `tests/graphql/007-frontend-cola-barra.http.test.ts` | Crear *(fase roja)* | Tests HTTP reales (`supertest`) contra Express: `GET /barra.html`, `GET /js/barra.js`, `POST /graphql` con `ColaDeLaBarra` y `CambiarEstadoPedido` vía `consultar()`, y ciclo completo `resetear` → `sembrar` → `crearPedido` → `ColaDeLaBarra` → `CambiarEstadoPedido`. |
| `tests/graphql/007-seguridad-entorno-test.http.test.ts` | Crear *(fase roja)* | Tests de seguridad HTTP (`test:seguridad`): verifica que `resetear` y `sembrar` no existen ni son introspectables en `NODE_ENV=production` y `NODE_ENV=development` (ni tras alternar `NODE_ENV` desde `test`). |

`src/graphql/schema.graphql` **no se modifica**.

---

## 2. Diseño del Entorno Test (`resetear` y `sembrar`)

### 2.1 Por qué no modificar `src/graphql/schema.graphql`
`AGENTS.md` §6.8 exige que `resetear` y `sembrar` **sólo existan en el esquema cuando `NODE_ENV === 'test'`** y jamás se registren en producción ni en desarrollo normal. Si estuvieran en `schema.graphql`, existirían en el SDL de todos los entornos y quedarían expuestas en `codegen` / introspección en desarrollo.

Por ello:
- `src/graphql/resolvers/test.resolvers.ts` exporta:
  ```ts
  export const TYPE_DEFS_TEST = `
    extend type Mutation {
      resetear: Boolean!
      sembrar: Boolean!
    }
  `;
  ```
- En `src/graphql/servidor.ts`:
  - `crearServidorApollo(resolversExtra?, opciones?)` calcula `const entornoEfectivo = opciones?.entorno ?? process.env.NODE_ENV;` y `const enTest = esEntornoTest(entornoEfectivo);`.
  - Solo cuando `enTest` es `true`, construye `typeDefs: [typeDefsBase, TYPE_DEFS_TEST]` y pasa `testResolvers` dentro de `combinarResolvers`.
  - `crearMiddlewareGraphQL()` mantiene **tres** instancias perezosas separadas:
    1. `promesaMiddlewareProduccion` (`'production'`)
    2. `promesaMiddlewareDesarrollo` (`'development'`)
    3. `promesaMiddlewareTest` (`'test'`)
  - De este modo, si en un test se cambia `process.env.NODE_ENV` entre `'test'`, `'development'` y `'production'` (como ya hace `004-falla-25-introspeccion.http.test.ts`), cada entorno enruta a una instancia aislada sin contaminar el esquema de los demás entornos.
- Como defensa en profundidad adicional, dentro de `testResolvers.Mutation.resetear` y `testResolvers.Mutation.sembrar` se comprueba `if (!esEntornoTest()) throw errorProhibido('Las mutaciones de prueba solo están habilitadas en entorno de test.');` antes de delegar al servicio.

### 2.2 Compatibilidad con `pg-mem` y con usuario de mínimos privilegios (`origen_app`, Falla #24)
- **Problema en `pg-mem@3.0.14`:** no soporta `TRUNCATE TABLE t1, t2 ...` (múltiples tablas) ni `ALTER SEQUENCE ... RESTART WITH 1` / `setval(...)` sobre secuencias implícitas `SERIAL`, por lo que `DELETE FROM mesas` seguido de `INSERT INTO mesas (numero)` deja los `id` incrementando (`11, 12, ...`) en vez de `1..10`.
- **Problema en PostgreSQL real con `origen_app`:** según `docker/initdb/02-usuario-aplicacion.sh`, `origen_app` tiene únicamente `SELECT, INSERT, UPDATE, DELETE` sobre tablas y `USAGE, SELECT` sobre secuencias — **no** es propietario de las tablas, por lo que `TRUNCATE` o `ALTER SEQUENCE` fallarían por falta de privilegios.
- **Solución limpia en `src/db.ts` + `src/services/test-entorno.service.ts`:**
  1. En `src/db.ts`, al inicializar `poolMemoria` (`NODE_ENV === 'test' && USE_REAL_DB !== 'true'`), se guarda `const backupInicialMemoria = baseMemoria.backup();` (snapshot vacío del esquema recién creado) y se exporta `restaurarBaseMemoria(): boolean`, que restaura el snapshot (reseteando tablas y contadores `SERIAL` en memoria) y retorna `true`, o retorna `false` cuando se usa `poolReal`.
  2. `resetearEntornoTest()` en `src/services/test-entorno.service.ts`:
     - Siempre ejecuta `sesiones.clear()` y `reiniciarRateLimitLogin()`.
     - Invoca `restaurarBaseMemoria()`. Si retorna `false` (PostgreSQL real en E2E/Docker), ejecuta en orden seguro de claves foráneas:
       - `DELETE FROM pedido_items`
       - `DELETE FROM pedidos`
       - `DELETE FROM comentarios`
       - `DELETE FROM mesas`
       - `DELETE FROM productos`
       - `DELETE FROM usuarios`
  3. `sembrarEntornoTest()` en `src/services/test-entorno.service.ts`:
     - Inserta/actualiza los `5` usuarios de `USUARIOS_INICIALES` (hasheando con `bcrypt.hash(password, 12)`, `ON CONFLICT (username) DO UPDATE SET password = EXCLUDED.password, rol = EXCLUDED.rol, nombre = EXCLUDED.nombre`).
     - Inserta/actualiza los `20` productos de `CATALOGO` (`18` cafés y `2` pastelerías; `ON CONFLICT (nombre) DO UPDATE SET tipo = EXCLUDED.tipo, variedad = EXCLUDED.variedad, tamano = EXCLUDED.tamano, gramos = EXCLUDED.gramos, precio_base = EXCLUDED.precio_base, precio_por_gramo = EXCLUDED.precio_por_gramo, descripcion = EXCLUDED.descripcion, activo = TRUE`).
     - Inserta las `10` mesas con `id` explícito igual al número (`INSERT INTO mesas (id, numero) VALUES ($1, $2) ON CONFLICT (numero) DO NOTHING`, pasando `[numero, numero]` para `1..10`). Esto asegura determinismo exacto entre `<select id="pedido-mesa">` de `index.html` (`value="1".."10"`) y `mesas.id` tanto en `pg-mem` como en PostgreSQL real con `origen_app`, sin necesitar permisos DDL ni alterar secuencias.

---

## 3. Diseño de `src/public/barra.html` y `src/public/js/barra.js`

### 3.1 Estructura de `src/public/barra.html`
- Usa `/css/styles.css` y carga exclusivamente `<script type="module" src="/js/barra.js"></script>` al pie (cero scripts inline, cero estilos inline, cero `on*=`).
- Reutiliza el mismo header y navegación del sitio (`/` Inicio, `/barra.html` Barra, `/admin.html` Panel).
- Secciones principales:
  - `#vista-login`: formulario `#form-login-barra` con `#login-usuario`, `#login-password` y `#login-feedback`.
  - `#vista-sin-permisos`: tarjeta de acceso denegado para rol `CLIENTE` con botón `#btn-logout-sin-permiso`.
  - `#vista-barra`:
    - Cabecera operativa con `#barra-usuario`, `#estado-refresco` (indica actualización automática cada 10 s), `#btn-refrescar` y `#btn-logout`.
    - `#barra-feedback` para confirmaciones y errores (vía `textContent`).
    - Dos columnas principales para la cola activa:
      - `#lista-pendientes` (pedidos `PENDIENTE`).
      - `#lista-en-preparacion` (pedidos `EN_PREPARACION`).
    - Sección de historial reciente de la sesión `#seccion-listos` con `#lista-listos` donde quedan visibles los pedidos marcados como `LISTO` (mostrando `#id`, destino y badge `LISTO` vía `textContent`).

### 3.2 Diseño modular de `src/public/js/barra.js`
- **Importación única de transporte:** `import { consultar, ErrorGraphQL } from './graphql.js';` (prohibido `fetch` directo).
- **Constantes exportadas (para trazabilidad y testing):**
  - `INTERVALO_REFRESCO_MS = 10_000`
  - `ROLES_VER_BARRA = ['BARISTA', 'MOZO', 'ADMIN']`
  - `ROLES_OPERAR_BARRA = ['BARISTA', 'ADMIN']`
  - `SIGUIENTE_ESTADO_BARRA = { PENDIENTE: 'EN_PREPARACION', EN_PREPARACION: 'LISTO' }`
  - `ETIQUETA_ACCION_ESTADO = { PENDIENTE: 'Iniciar preparación', EN_PREPARACION: 'Marcar listo', CANCELADO: 'Cancelar' }`
  - `QUERY_SESION_ACTUAL`, `QUERY_COLA_DE_LA_BARRA`, `MUTATION_CAMBIAR_ESTADO_PEDIDO`, `MUTATION_LOGIN_BARRA`, `MUTATION_LOGOUT_BARRA`
- **Helpers puros exportados:**
  - `puedeVerBarra(rol)`: `true` para `BARISTA`, `MOZO`, `ADMIN`.
  - `puedeOperarBarra(rol)`: `true` para `BARISTA`, `ADMIN`.
  - `formatearDestinoPedido(mesa)`: devuelve `mesa && Number.isInteger(mesa.numero) ? \`Mesa ${mesa.numero}\` : 'Barra'`.
  - `obtenerSiguienteEstado(estadoActual)`: devuelve `'EN_PREPARACION'` para `'PENDIENTE'`, `'LISTO'` para `'EN_PREPARACION'`, o `null` para el resto.
- **Controladores testeables exportados (inyección de `consultarFn`, sin acoplarse al DOM global):**
  - `cargarColaConCliente({ consultarFn, estado, feedbackEl, renderColaFn })`: ejecuta `QUERY_COLA_DE_LA_BARRA` con una sola llamada; ante éxito actualiza `estado.pendientes` y `estado.enPreparacion`, invoca `renderColaFn()` y limpia errores previos; ante fallo muestra `err.message` en `feedbackEl.textContent` (`is-error`) sin vaciar `estado.pendientes` ni `estado.enPreparacion`.
  - `avanzarEstadoConCliente({ consultarFn, pedidoId, nuevoEstado, estado, feedbackEl, renderColaFn, renderListosFn })`: ejecuta `MUTATION_CAMBIAR_ESTADO_PEDIDO` con `{ id: String(pedidoId), estado: nuevoEstado }`; si `nuevoEstado === 'LISTO'`, agrega/actualiza el pedido en `estado.listosRecientes` y llama a `renderListosFn()`; muestra confirmación vía `textContent`, recarga la cola mediante `cargarColaConCliente` y ante error muestra `err.message` vía `textContent` preservando la cola actual.
  - `iniciarRefrescoAutomatico({ intervaloMs = INTERVALO_REFRESCO_MS, refrescarFn, estaEnCursoFn })`: programa `setInterval` cada `10 000 ms` evitando solapamientos cuando `estaEnCursoFn()` es `true`, y devuelve una función `detener()` (`clearInterval`).
- **Prevención estricta de XSS:** cada tarjeta, etiqueta de ítem, destino y feedback se construye con `document.createElement`, `document.createTextNode`, `replaceChildren` y `textContent`.

---

## 4. Controles de Seguridad y Calidad Verificados

| Control | Verificación |
|---|---|
| **Cero `any`** | `test.resolvers.ts`, `test-entorno.service.ts`, `servidor.ts`, `tests/types/public-js.d.ts` y los 4 archivos de test tipados estrictamente con `tsc --noEmit`. |
| **Aislamiento de `resetear`/`sembrar`** | Ausentes en `schema.graphql`, ausentes en `ApolloServer` de `development` y `production`, y rechazados defensivamente en los propios resolvers si `NODE_ENV !== 'test'`. |
| **Falla #24 (mínimos privilegios DB)** | `resetearEntornoTest` y `sembrarEntornoTest` usan únicamente `SELECT/INSERT/UPDATE/DELETE` parametrizados (sin `TRUNCATE`, sin `ALTER SEQUENCE`, sin `${...}` en SQL). |
| **Límites AST (#26, #27, #28)** | `ColaDeLaBarra` usa `2 <= 5` alias, profundidad `4 <= 6` y costo estático `630 <= 1000`. |
| **XSS & CSP (`XSS-01`, `XSS-03`)** | Cero `innerHTML`/`outerHTML`/`document.write`; `<script type="module" src="/js/barra.js">` sin scripts, estilos ni `on*=` inline. |
| **Transporte único (`AGENTS.md` §3.5)** | `barra.js` importa `consultar()` desde `./graphql.js`; cero `fetch` y cero `/api/` en `barra.js`. |
