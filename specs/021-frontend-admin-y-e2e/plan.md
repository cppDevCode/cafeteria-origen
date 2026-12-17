# Plan Técnico 021 — Migración del Panel de Administración (`admin.html` / `admin.js`) y Pruebas E2E con Playwright

**Rama de trabajo:** `feat/021-frontend-admin-y-e2e` (rama base: `develop`).

---

## 1. Archivos a Crear o Modificar y Asignación por Commit

> **Secuencia TDD obligatoria (`AGENTS.md` §4.2):**
> 1. `spec: especificar 021-frontend-admin-y-e2e` — Alta de `specs/021-frontend-admin-y-e2e/{spec,plan,tasks}.md`.
> 2. `test: 021-frontend-admin-y-e2e (rojo)` — Infraestructura de testing/tipado y todas las suites nuevas (Vitest + Playwright).
> 3. `feat: 021-frontend-admin-y-e2e (verde)` — Migración de `admin.html`/`admin.js` y soporte `BARISTA_PASSWORD` en `src/inicializar.ts`.

| Archivo | Acción | Commit | Responsabilidad |
|---|---|---|---|
| `tests/types/public-js.d.ts` | Modificar | `test:` | Agregar `declare module '*public/js/admin.js'` con tipos estrictos (cero `any`) para importar constantes, helpers y controladores de `admin.js` en Vitest manteniendo `tsc --noEmit` limpio desde la fase roja. |
| `tests/graphql/021-frontend-admin-y-e2e.unit.test.ts` | Crear | `test:` | Tests unitarios de operaciones nombradas/AST/selección mínima de `admin.js`, helpers puros (`esAdmin`, `construirVariablesReporte`, `extraerBase64DeDataUrl`), auditoría estática global de `src/public/js/` (`fetch`, `/api/`, `XSS-01`, `CMD-01`, `alert`/`confirm`) y auditoría estática de `admin.html`. |
| `tests/graphql/021-frontend-admin-y-e2e.resolver.test.ts` | Crear | `test:` | Tests de controladores inyectables de `admin.js` conectados a `ApolloServer.executeOperation` (vía `consultar`) y dobles de prueba: detección `yo` (anónimo/no-admin/admin), login/logout, usuarios + `cambiarRol` (incluida Falla #19 y reversión del `<select>`), `reportePorOrigen`, `probarConexion` (`true`/`false`/error) y `subirImagenAdmin`. |
| `tests/graphql/021-frontend-admin-y-e2e.http.test.ts` | Crear | `test:` | Tests HTTP reales (`supertest`) contra Express: `GET /admin.html` (módulo ES, 3 pestañas, enlace a `/barra.html`, sin secciones retiradas ni contraseñas), `GET /js/admin.js`, y ejecución de todas las operaciones exportadas de `admin.js` y `subirImagenAdmin` contra `POST /graphql` y `POST /api/admin/imagenes` con cookie `sid` y `X-CSRF-Token`. |
| `playwright.config.ts` | Crear | `test:` | Configuración de Playwright (`testDir: './e2e'`, `chromium`, `workers: 1`, `fullyParallel: false`, puerto `3100`, `webServer` con `NODE_ENV=test` y secretos efímeros generados en runtime sin contraseñas literales ni lectura de `.env`). |
| `e2e/flujo-pedidos-barra.spec.ts` | Crear | `test:` | Suite E2E serial (`CA-2` y `CA-3`) con `resetear` + `sembrar` en `beforeAll`, pedido de cliente en `index.html` y avance hasta `LISTO` por la barista en `barra.html` + verificación directa en `POST /graphql`. |
| `tsconfig.json` | Modificar | `test:` | Agregar `"e2e/**/*.ts"` y `"playwright.config.ts"` en `"include"` para que `npm run typecheck` valide estrictamente (sin `any`) la configuración y los tests Playwright. |
| `.gitignore` | Modificar | `test:` | Incorporar `playwright-report/` y `test-results/` para que las corridas de `npm run test:e2e` no ensucien `git status`. |
| `src/public/admin.html` | Modificar | `feat:` | Reestructurar el panel a 3 vistas (`#vista-login`, `#vista-sin-permisos`, `#vista-panel`) y 3 pestañas (`Usuarios`, `Reportes`, `Herramientas`), agregar `<nav class="nav">` con enlace a `/barra.html`, retirar secciones sin respaldo y párrafo de contraseñas, conservar `"Cafetería Origen"` y `"panel de administración"`, y cargar `<script type="module" src="/js/admin.js"></script>`. |
| `src/public/js/admin.js` | Modificar | `feat:` | Reescribir como módulo ES importando `{ consultar, ErrorGraphQL, subirImagenAdmin }` de `./graphql.js`. Exportar constantes de operaciones, helpers puros y controladores con cliente inyectable; cero `fetch`, cero `/api/`, cero `innerHTML`/`outerHTML`/`document.write`, cero `alert()`/`confirm()`, cero `.exec(`. |
| `src/inicializar.ts` | Modificar | `feat:` | **Nota:** archivo de la base del TP4 que consume `sembrarEntornoTest()` de la rama `007`. Cambio mínimo de 1 línea en el usuario `barista`: `password: process.env.BARISTA_PASSWORD || 'cafe123'` (100 % retrocompatible con los tests existentes cuando `BARISTA_PASSWORD` no está definida). |

### Archivos que NO se modifican
- `src/graphql/schema.graphql` (no se agregan ni alteran tipos, queries ni mutaciones).
- `src/public/js/graphql.js` (ya exporta `consultar`, `ErrorGraphQL` y `subirImagenAdmin` desde la `014`).
- `src/public/index.html`, `src/public/js/app.js`, `src/public/barra.html` y `src/public/js/barra.js` (sus selectores ya son estables y `barra.js` refresca sin esperar 10 s).
- `vitest.config.ts` y `vitest.seguridad.config.ts` (su `include` ya acota a `tests/graphql/**/*.test.ts`, excluyendo `e2e/`).
- `package.json` (`@playwright/test` y `"test:e2e": "playwright test"` ya están declarados; no se instalan dependencias nuevas).

---

## 2. Diseño de `src/public/admin.html`

- **Cabecera (`<header class="site-header admin-header">`):**
  - Marca con `<strong>Origen</strong>` y `<small>panel de administración</small>` (conservando `<title>Panel — Cafetería Origen</title>` para compatibilidad con el test de la `020`).
  - `<nav class="nav">` con enlaces a `/` (`Inicio`), `/barra.html` (`Barra`) y `/admin.html` (`Panel`), alineado con `index.html` y `barra.html`.
  - Contenedor `#admin-user` para mostrar sesión activa (`Sesión de <usuario> · rol: <rol>`).
- **Tres vistas raíz (todas con atributo `hidden` inicial):**
  1. `#vista-login`: formulario `#form-login` con `#login-usuario`, `#login-password`, botón submit `Entrar` y `#login-feedback`. **Sin** el párrafo heredado de usuarios y contraseñas de prueba.
  2. `#vista-sin-permisos`: tarjeta `Acceso restringido` con `#mensaje-sin-permisos` (`"Necesitás rol de administración para acceder a este panel."`) y botón `#btn-logout-sin-permiso` (`Cerrar sesión`).
  3. `#vista-panel`:
     - Encabezado `.panel-head` con `<h1 id="panel-bienvenida">Panel</h1>` y acciones `#btn-refrescar` (`Actualizar`) y `#btn-logout` (`Cerrar sesión`).
     - Navegación de 3 pestañas (`#tabs`):
       - `<button type="button" class="tab is-active" data-vista="usuarios">Usuarios</button>`
       - `<button type="button" class="tab" data-vista="reportes">Reportes</button>`
       - `<button type="button" class="tab" data-vista="herramientas">Herramientas</button>`
     - **Panel `data-panel="usuarios"` (`.is-active`):** tarjeta con `<h3>Usuarios del sistema</h3>`, `<p class="form-feedback" id="usuarios-feedback"></p>` y `<div class="table-wrap" id="tabla-usuarios"></div>` como contenedor que `admin.js` reemplaza con `replaceChildren`.
     - **Panel `data-panel="reportes"`:** tarjeta `<h3>Ventas por origen</h3>`, formulario `#form-reporte` con `<input type="date" id="reporte-desde">`, `<input type="date" id="reporte-hasta">` y botón submit `#btn-reporte-origen` (`Consultar`), `<p class="form-feedback" id="reporte-feedback"></p>` y `<div class="table-wrap" id="tabla-ventas"></div>` como contenedor que `admin.js` reemplaza con `replaceChildren`.
     - **Panel `data-panel="herramientas"`:** grilla `.two-col` con:
       - Tarjeta **Probar conexión con el proveedor:** `#form-conexion`, `<input type="text" id="conexion-host" list="hosts-permitidos" placeholder="localhost">`, `<datalist id="hosts-permitidos">` con las 4 opciones (`127.0.0.1`, `localhost`, `google.com`, `8.8.8.8`), botón submit y `<pre class="output" id="salida-conexion"></pre>`.
       - Tarjeta **Subir imagen:** `#form-upload`, `<input type="file" id="archivo-subida" accept=".png,.jpg,.jpeg,.gif,.webp,.pdf">`, botón submit (`Subir imagen`) y `<p class="form-feedback" id="upload-feedback"></p>`.
- **Script único:** `<script type="module" src="/js/admin.js"></script>` al pie de `<body>`, sin scripts inline, sin `style="..."` inline y sin atributos `on*=`.

---

## 3. Diseño de `src/public/js/admin.js`

### 3.1 Imports y constantes exportadas
```js
import { consultar, ErrorGraphQL, subirImagenAdmin } from './graphql.js';
```
- `ROLES_USUARIO = Object.freeze(['CLIENTE', 'MOZO', 'BARISTA', 'ADMIN'])`
- `HOSTS_PERMITIDOS_UI = Object.freeze(['127.0.0.1', 'localhost', 'google.com', '8.8.8.8'])`
- `MENSAJE_CONEXION_OK = 'Conexión exitosa.'`
- `MENSAJE_CONEXION_FALLIDA = 'No se pudo establecer conexión con el host.'`
- `MENSAJE_SIN_PERMISOS_ADMIN = 'Necesitás rol de administración para acceder a este panel.'`
- `QUERY_SESION_ACTUAL_ADMIN`, `MUTATION_LOGIN_ADMIN`, `MUTATION_LOGOUT_ADMIN`, `QUERY_USUARIOS_ADMIN`, `MUTATION_CAMBIAR_ROL_ADMIN`, `QUERY_REPORTE_POR_ORIGEN_ADMIN`, `MUTATION_PROBAR_CONEXION_ADMIN` (con los documentos exactos de `spec.md` §2.1).

### 3.2 Helpers puros exportados
- `esAdmin(rol)`: devuelve `rol === 'ADMIN'`.
- `construirVariablesReporte({ desde, hasta } = {})`: aplica `.trim()` si el valor es `string`; incluye `desde` y/o `hasta` en el objeto devuelto únicamente si resultan no vacíos (evitando enviar `""` al resolver).
- `extraerBase64DeDataUrl(dataUrl)`: dada una cadena `data:...;base64,<payload>`, devuelve la porción posterior a la primera coma usando `indexOf(',')` / `slice()` (sin expresiones regulares ni `.exec(`).
- Helper interno `mensajeDeErrorSeguro(err)`: devuelve `err.message` si `err` es `ErrorGraphQL` (o `err instanceof Error && err.name === 'ErrorGraphQL'`), o `'Error de conexión con el servidor.'` ante fallos de red/desconocidos.

### 3.3 Controladores exportados (cliente inyectable, sin acoplamiento al DOM global)
Todos los controladores reciben sus dependencias (`consultarFn` o `subirImagenFn`, `estado`, elementos de feedback mínimos `{ className, textContent }` y callbacks de render), permitiendo pruebas unitarias y contra `ApolloServer.executeOperation` en Vitest (`environment: 'node'`):

1. `verificarSesionAdminConCliente({ consultarFn, onSinSesion, onSinPermisos, onAutorizado, feedbackEl })`:
   - Llama `consultarFn(QUERY_SESION_ACTUAL_ADMIN)`.
   - Si `!yo` → `onSinSesion()`; si `!esAdmin(yo.rol)` → `onSinPermisos(yo)`; si `esAdmin(yo.rol)` → `onAutorizado(yo)`.
   - En `catch` → `onSinSesion()` y escribe `mensajeDeErrorSeguro(err)` en `feedbackEl.textContent` (`is-error`).
2. `iniciarSesionAdminConCliente({ consultarFn, usuario, contrasena, feedbackEl, onSinPermisos, onAutorizado, resetFormFn })`:
   - Llama `consultarFn(MUTATION_LOGIN_ADMIN, { usuario, contrasena })`.
   - Si `!esAdmin(yo?.rol)` → limpia `feedbackEl`, resetea formulario y llama `onSinPermisos(yo)`.
   - Si `esAdmin(yo.rol)` → limpia `feedbackEl`, resetea formulario y llama `onAutorizado(yo)`.
   - En `catch` → escribe `mensajeDeErrorSeguro(err)` en `feedbackEl.textContent` (`is-error`) y retorna `false`.
3. `cerrarSesionAdminConCliente({ consultarFn, estado, onCerrado })`:
   - Llama `consultarFn(MUTATION_LOGOUT_ADMIN)` dentro de `try/catch` (ignorando fallo remoto para garantizar limpieza local).
   - Limpia `estado.usuario = null`, `estado.usuarios = []`, `estado.reporte = []` y ejecuta `onCerrado()`.
4. `cargarUsuariosConCliente({ consultarFn, estado, feedbackEl, renderUsuariosFn })`:
   - Llama `consultarFn(QUERY_USUARIOS_ADMIN)`.
   - Actualiza `estado.usuarios` y llama `renderUsuariosFn()`.
   - Ante error conserva `estado.usuarios` y escribe `mensajeDeErrorSeguro(err)` en `feedbackEl.textContent` (`is-error`).
5. `cambiarRolConCliente({ consultarFn, usuarioId, nuevoRol, rolAnterior, selectEl, estado, feedbackEl, renderUsuariosFn })`:
   - Llama `consultarFn(MUTATION_CAMBIAR_ROL_ADMIN, { usuarioId: String(usuarioId), rol: nuevoRol })`.
   - Ante éxito actualiza el usuario en `estado.usuarios`, actualiza `selectEl.dataset.rolActual = actualizado.rol` (si se provee), llama `renderUsuariosFn()` y muestra `"Rol de <usuario> actualizado a <rol>."` en `feedbackEl.textContent` (`is-ok`).
   - Ante error (incluida la **Falla #19** `"No podés modificar tu propio rol."`): muestra `mensajeDeErrorSeguro(err)` en `feedbackEl.textContent` (`is-error`), **revierte `selectEl.value = rolAnterior`** (sin llamar `alert()`) y conserva intacto `estado.usuarios`.
6. `consultarReporteConCliente({ consultarFn, desde, hasta, estado, feedbackEl, renderReporteFn })`:
   - Arma `variables = construirVariablesReporte({ desde, hasta })` y llama `consultarFn(QUERY_REPORTE_POR_ORIGEN_ADMIN, variables)`.
   - Actualiza `estado.reporte`, llama `renderReporteFn()` y muestra `"Reporte actualizado."` (o `"No hay ventas registradas para ese período."` si viene vacío) en `feedbackEl.textContent` (`is-ok`).
   - Ante error conserva la tabla previa (o no rompe el DOM) y escribe `mensajeDeErrorSeguro(err)` en `feedbackEl.textContent` (`is-error`).
7. `probarConexionConCliente({ consultarFn, host, salidaEl })`:
   - Escribe `'Probando…'` en `salidaEl.textContent` y llama `consultarFn(MUTATION_PROBAR_CONEXION_ADMIN, { host: String(host ?? '') })`.
   - Si `data.probarConexion === true` → `MENSAJE_CONEXION_OK`; si `false` → `MENSAJE_CONEXION_FALLIDA`.
   - Ante error → `mensajeDeErrorSeguro(err)` en `salidaEl.textContent`.
8. `subirImagenConCliente({ subirImagenFn, archivo, leerComoBase64Fn, feedbackEl, resetFormFn })`:
   - Si `!archivo` → muestra `'Elegí un archivo primero.'` en `feedbackEl.textContent` (`is-error`) y retorna `false` sin invocar `subirImagenFn`.
   - Obtiene `contenidoBase64` con `await leerComoBase64Fn(archivo)`, llama `subirImagenFn({ nombre: archivo.name, contenidoBase64 })`, muestra `Imagen subida en ${resp.url}` en `feedbackEl.textContent` (`is-ok`) y resetea el formulario.
   - Ante error → escribe `mensajeDeErrorSeguro(err)` en `feedbackEl.textContent` (`is-error`).

### 3.4 Inicialización en navegador y cuidado con `check:security`
- La inicialización del DOM (`iniciarPanelAdmin`) queda protegida con `if (typeof document !== 'undefined')` (igual que `app.js` y `barra.js`).
- **Prevención de falso positivo en `CMD-01`:** `scripts/check-security.ts` prohíbe `/\bexec\s*\(|shell\s*:\s*true/` en toda la carpeta `src/`. Por lo tanto `admin.js` **nunca** debe invocar `.exec(...)` (ni sobre expresiones regulares).

---

## 4. Diseño de Playwright (`playwright.config.ts` y `e2e/flujo-pedidos-barra.spec.ts`)

### 4.1 `playwright.config.ts`
- Utiliza `crypto.randomBytes(16).toString('hex')` para generar valores efímeros si no vienen definidos en `process.env`:
  - `process.env.BARISTA_PASSWORD ||= generarSecretoEfimero()`
  - `process.env.ADMIN_PASSWORD ||= generarSecretoEfimero()`
  - `process.env.DB_PASSWORD ||= generarSecretoEfimero()`
  - `process.env.SESSION_SECRET ||= generarSecretoEfimero()`
  - **Cómo se comparte entre servidor y worker:** Playwright evalúa `playwright.config.ts` primero en el proceso coordinador (donde se generan los valores y quedan en `process.env`), los pasa explícitamente a `webServer.env` y luego los workers heredan `process.env` del coordinador, de modo que `||=` mantiene idéntico `BARISTA_PASSWORD` en ambos procesos sin escribir ninguna contraseña literal ni leer `.env`.
- Configuración:
  - `testDir: './e2e'`
  - `fullyParallel: false`, `workers: 1`, `retries: 0`
  - `timeout: 60_000`, `expect: { timeout: 10_000 }`
  - `use: { baseURL: 'http://127.0.0.1:3100', trace: 'on-first-retry' }`
  - `projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }]`
  - `webServer`:
    - `command: 'npm start'` (compatible con Windows PowerShell sin prefijos `NODE_ENV=test` en shell)
    - `url: 'http://127.0.0.1:3100/api/salud'`
    - `reuseExistingServer: false`
    - `timeout: 60_000`
    - `env`: `NODE_ENV: 'test'`, `PORT: '3100'`, `DB_HOST: 'localhost'`, `DB_PORT: '5432'`, `DB_NAME: 'origen_test'`, `DB_USER: 'origen_app'`, más las 4 variables efímeras (`DB_PASSWORD`, `SESSION_SECRET`, `ADMIN_PASSWORD`, `BARISTA_PASSWORD`).

### 4.2 `e2e/flujo-pedidos-barra.spec.ts`
- Bloque `test.describe.serial('021 — E2E flujo completo pedidos (index.html) -> cola de barra (barra.html)', ...)`:
  - Variable de estado compartida en el bloque serial: `let pedidoIdCreado = '';`.
  - Helper `ejecutarGraphQL(request, query, variables?)` sobre `POST /graphql` con `Content-Type: application/json`, verificando HTTP `200` y `errors === undefined`.
  - `test.beforeAll(async ({ request }) => { ... })`: ejecuta `mutation { resetear }` y `mutation { sembrar }` verificando `resetear === true` y `sembrar === true`.
  - **Test 1 (`CA-2`):**
    1. Navega a `/` (`index.html`), espera la carga de `#productos-grid .product-card`.
    2. Agrega `2×` `Espresso Mediano Colombia` y `1×` `Muffin de chocolate` mediante `page.locator('.product-card', { hasText: ... }).locator('.btn-agregar')`.
    3. Verifica que `#carrito` muestra ambos ítems y `#resumen-total` refleja el total (`17.220`).
    4. Selecciona `'4'` (`Mesa 4`) en `#pedido-mesa` y envía `#form-pedido button[type="submit"]`.
    5. Verifica que `#pedido-feedback` tiene clase `is-ok` y contiene `PENDIENTE` y `Mesa 4`, que `#carrito` muestra `'El carrito está vacío.'`, y obtiene `pedidoIdCreado` desde `#seguimiento-id` (verificando que sea entero positivo).
  - **Test 2 (`CA-3`):**
    1. Lee `const contrasenaBarista = process.env.BARISTA_PASSWORD;` (falla con aserción explícita si faltara).
    2. Navega a `/barra.html`, espera `#vista-login` visible, completa `#login-usuario` con `'barista'` y `#login-password` con `contrasenaBarista`, y envía `#form-login-barra button[type="submit"]`.
    3. Espera `#vista-barra` visible (carga inmediata sin esperar 10 s) y verifica la tarjeta `#lista-pendientes .pedido-card[data-pedido-id="${pedidoIdCreado}"]` con `Mesa 4`, `2× Espresso Mediano Colombia`, `1× Muffin de chocolate` y badge `PENDIENTE`.
    4. Pulsa `.btn-avanzar-estado[data-estado="EN_PREPARACION"]` dentro de esa tarjeta y verifica que la tarjeta pasa a `#lista-en-preparacion` con badge `EN_PREPARACION`.
    5. Pulsa `.btn-avanzar-estado[data-estado="LISTO"]` y verifica que:
       - la tarjeta desaparece de `#lista-pendientes` y `#lista-en-preparacion`;
       - `#seccion-listos` es visible y `#lista-listos .pedido-card[data-pedido-id="${pedidoIdCreado}"]` muestra `.badge-listo` con texto `LISTO`;
       - `#barra-feedback` contiene `#${pedidoIdCreado}` y `LISTO`;
       - al consultar la API real vía `request.post('/graphql')` con `query ($id: ID!) { pedido(id: $id) { id estado } }`, la respuesta devuelve `{ pedido: { id: pedidoIdCreado, estado: 'LISTO' } }`.
- Sin usar `page.evaluate` (no requiere `"DOM"` en `tsconfig.json`).

---

## 5. Controles de Seguridad y Rutina de Verificación

### 5.1 Riesgos y controles aplicados

| Riesgo | Control aplicado | Verificación |
|---|---|---|
| **XSS en panel admin (`XSS-01`, `XSS-03`)** | Cero `innerHTML`/`outerHTML`/`document.write`; `<script type="module" src="/js/admin.js">` sin inline JS/CSS/`on*=`; todos los mensajes y datos con `textContent` y `document.createElement`. | `CA-1`, `CA-6`, `npm run check:security`, `019` controles generales. |
| **Transporte disperso / llamadas REST residuales** | `fetch` y rutas `/api/` existen exclusivamente en `src/public/js/graphql.js`; `admin.js` importa `consultar`, `ErrorGraphQL` y `subirImagenAdmin`. | `CA-1`, `CA-6`. |
| **Falla #18 / #19 (RBAC y auto-cambio de rol)** | UI oculta el panel a no-`ADMIN` (`#vista-sin-permisos`) sin confiar solo en el frontend; selector propio habilitado muestra rechazo del servidor y revierte el `<select>`. | `CA-4`, `CA-5`, `017`. |
| **Falla #20 y falso positivo `CMD-01`** | `ProbarConexionAdmin` envía `host` por variable tipada; `admin.js` evita `.exec(`. | `CA-5`, `CA-6`, `npm run check:security`. |
| **Exposición de contraseñas en código o HTML** | Se elimina la leyenda de usuarios/contraseñas de `admin.html`; `playwright.config.ts` genera secretos efímeros en runtime sin literales ni lectura de `.env`. | `CA-3`, `CA-6`, revisión de `playwright.config.ts` y `e2e/`. |
| **Fugas de tipos (`any`) en E2E** | `tsconfig.json` suma `e2e/**/*.ts` y `playwright.config.ts` bajo `"strict": true`. | `npm run typecheck`. |

### 5.2 Rutina de verificación antes de cerrar `feat:`

```powershell
# 1. (Solo la primera vez en el equipo, a mano) Instalar Chromium de Playwright
npx playwright install chromium

# 2. Verificación completa de calidad, seguridad y E2E
npm run codegen
npm run typecheck
npm test
npm run test:seguridad
npm run check:security
npm run test:e2e
```
