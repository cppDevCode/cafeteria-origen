# Tareas 021 — Migración del Panel de Administración (`admin.html` / `admin.js`) y Pruebas E2E con Playwright

**Rama de trabajo:** `feat/021-frontend-admin-y-e2e` (rama base: `develop`).

Cada tarea detalla los archivos involucrados y el nombre exacto de cada test automatizado (`'CA-N: ...'`) en `tests/graphql/021-frontend-admin-y-e2e.{unit,resolver,http}.test.ts` y en `e2e/flujo-pedidos-barra.spec.ts`.

> **Orden obligatorio de commits TDD (`AGENTS.md` §4.2 y §4.3):**
> 1. **`spec: especificar 021-frontend-admin-y-e2e`** — Alta de `specs/021-frontend-admin-y-e2e/{spec,plan,tasks}.md`.
> 2. **`test: 021-frontend-admin-y-e2e (rojo)`** — Crea `tests/graphql/021-frontend-admin-y-e2e.{unit,resolver,http}.test.ts`, `playwright.config.ts` y `e2e/flujo-pedidos-barra.spec.ts`; actualiza `tests/types/public-js.d.ts`, `tsconfig.json` y `.gitignore`. **No** modifica `src/public/admin.html`, `src/public/js/admin.js` ni `src/inicializar.ts`. En esta fase **fallan 17 de 18 tests** (los 16 tests de Vitest y el E2E de `CA-3`) y **pasa 1 de 18** (el E2E de `CA-2`, que ejercita el sitio público ya integrado en la `014`).
> 3. **`feat: 021-frontend-admin-y-e2e (verde)`** — Migra `src/public/admin.html` y `src/public/js/admin.js` y habilita `process.env.BARISTA_PASSWORD` (con respaldo `'cafe123'`) en `src/inicializar.ts`, poniendo en verde los 18 tests y toda la rutina de verificación.

---

## Lista de Tareas

- [ ] **T-1: Tipado de pruebas, configuración de TypeScript, `.gitignore` y configuración de Playwright (`commit test:`)**
  - **Archivos:** `tests/types/public-js.d.ts`, `tsconfig.json`, `.gitignore`, `playwright.config.ts`.
  - **Detalle:** Declarar `*public/js/admin.js` sin `any` en `tests/types/public-js.d.ts`; sumar `"e2e/**/*.ts"` y `"playwright.config.ts"` a `"include"` de `tsconfig.json`; agregar `playwright-report/` y `test-results/` a `.gitignore`; crear `playwright.config.ts` (proyecto único `chromium`, `workers: 1`, `fullyParallel: false`, puerto `3100`, `webServer` con `NODE_ENV=test` sobre `/api/salud`, `reuseExistingServer: false` y generación efímera con `crypto.randomBytes` para `BARISTA_PASSWORD`, `ADMIN_PASSWORD`, `DB_PASSWORD` y `SESSION_SECRET` sin contraseñas literales ni lectura de `.env`).

- [ ] **T-2: Escribir suites Vitest (`unit`, `resolver`, `http`) y suite Playwright E2E en fase roja (`commit test:`)**
  - **Archivos:** `tests/graphql/021-frontend-admin-y-e2e.unit.test.ts`, `tests/graphql/021-frontend-admin-y-e2e.resolver.test.ts`, `tests/graphql/021-frontend-admin-y-e2e.http.test.ts`, `e2e/flujo-pedidos-barra.spec.ts`.
  - **Tests en `tests/graphql/021-frontend-admin-y-e2e.unit.test.ts` (5 tests):**
    - `'CA-1: las 7 operaciones de admin.js son nombradas, usan variables sin interpolacion, seleccion minima y cumplen limites AST'`
    - `'CA-4: esAdmin autoriza exclusivamente rol ADMIN y rechaza BARISTA, MOZO, CLIENTE o nulo'`
    - `'CA-5: construirVariablesReporte omite fechas vacias o con espacios y extraerBase64DeDataUrl extrae el contenido limpio'`
    - `'CA-6: graphql.js es el unico archivo de src/public/js con fetch y /api/ y ningun modulo usa innerHTML, outerHTML, document.write, alert, confirm ni exec'`
    - `'CA-6: admin.html carga js/admin.js como module sin inline JS/CSS/eventos, conserva marca y excluye secciones retiradas y contrasenas de prueba'`
  - **Tests en `tests/graphql/021-frontend-admin-y-e2e.resolver.test.ts` (7 tests):**
    - `'CA-4: verificarSesionAdminConCliente distingue anonimo, no-ADMIN y ADMIN sin consultar datos administrativos sin permiso'`
    - `'CA-4: iniciarSesionAdminConCliente y cerrarSesionAdminConCliente ejecutan LoginAdmin y LogoutAdmin y manejan errores con textContent'`
    - `'CA-1: cargarUsuariosConCliente y cambiarRolConCliente actualizan rol de otro usuario via consultar() y renderizan confirmacion con textContent'`
    - `'CA-5: cambiarRolConCliente ante auto-cambio de rol (Falla #19) muestra error del servidor con textContent y revierte el select'`
    - `'CA-1: consultarReporteConCliente consulta ReportePorOrigenAdmin con y sin fechas y muestra errores de fecha invalida con textContent'`
    - `'CA-5: probarConexionConCliente diferencia true, false y host no permitido con textContent sin reflejar entrada'`
    - `'CA-5: subirImagenConCliente delega en subirImagenAdmin, valida archivo seleccionado y muestra resultado o error con textContent'`
  - **Tests en `tests/graphql/021-frontend-admin-y-e2e.http.test.ts` (4 tests):**
    - `'CA-6: Express sirve GET /admin.html (module, 3 pestanas, enlace a barra, sin secciones retiradas ni contrasenas) y GET /js/admin.js con HTTP 200'`
    - `'CA-1: POST /graphql ejecuta LoginAdmin, SesionActualAdmin, ListarUsuariosAdmin, CambiarRolAdmin y LogoutAdmin mediante consultar() con cookie sid'`
    - `'CA-1: POST /graphql ejecuta ReportePorOrigenAdmin y ProbarConexionAdmin mediante consultar() y rechaza entradas invalidas con BAD_USER_INPUT'`
    - `'CA-1: subirImagenAdmin via graphql.js sube un PNG valido a POST /api/admin/imagenes con sesion ADMIN y CSRF, y rechaza firma falsa con 400'`
  - **Tests en `e2e/flujo-pedidos-barra.spec.ts` (2 tests en `test.describe.serial`):**
    - `'CA-2: cliente agrega productos del catalogo sembrado en index.html, elige Mesa 4 y confirma pedido en estado PENDIENTE'`
    - `'CA-3: barista inicia sesion en barra.html, visualiza el pedido de Mesa 4, lo avanza hasta LISTO y se persiste en la API real'`

- [ ] **T-3: Reestructurar `src/public/admin.html` (`commit feat:`)**
  - **Archivos:** `src/public/admin.html`.
  - **Detalle:** Conservar `"Cafetería Origen"` y `"panel de administración"`; agregar `<nav class="nav">` (`Inicio`, `Barra`, `Panel`); incluir `#vista-login` (sin texto de usuarios/contraseñas), `#vista-sin-permisos` (`#btn-logout-sin-permiso`) y `#vista-panel` con las 3 pestañas (`Usuarios`, `Reportes`, `Herramientas`); retirar secciones obsoletas (resumen/KPIs, pedidos, CRUD productos, cambio de contraseña, diagnóstico); incluir `#usuarios-feedback`, `#form-reporte` (`#reporte-desde`, `#reporte-hasta`), `#form-conexion` con `<datalist id="hosts-permitidos">`, `#form-upload`, y `<script type="module" src="/js/admin.js"></script>` sin scripts, estilos ni manejadores `on*=` inline.
  - **Tests que la cubren:** tests de `CA-6` en `021-frontend-admin-y-e2e.unit.test.ts` y `021-frontend-admin-y-e2e.http.test.ts`.

- [ ] **T-4: Migrar `src/public/js/admin.js` a módulo ES sobre `graphql.js` (`commit feat:`)**
  - **Archivos:** `src/public/js/admin.js`.
  - **Detalle:** Importar `{ consultar, ErrorGraphQL, subirImagenAdmin }` de `./graphql.js`; exportar las 7 operaciones nombradas, constantes, helpers puros (`esAdmin`, `construirVariablesReporte`, `extraerBase64DeDataUrl`) y los 8 controladores con cliente inyectable; renderizar todo contenido y error con `textContent` y nodos DOM (cero `fetch`, cero `/api/`, cero `innerHTML`/`outerHTML`/`document.write`, cero `alert()`/`confirm()`, cero `.exec(`); mantener habilitado el `<select>` propio para la Falla #19 con reversión ante error; proteger el arranque DOM con `typeof document !== 'undefined'`.
  - **Tests que la cubren:** los 16 tests de `CA-1`, `CA-4`, `CA-5` y `CA-6` en `tests/graphql/021-frontend-admin-y-e2e.{unit,resolver,http}.test.ts`.

- [ ] **T-5: Habilitar `process.env.BARISTA_PASSWORD` en `src/inicializar.ts` (`commit feat:`)**
  - **Archivos:** `src/inicializar.ts` *(archivo base del TP4 consumido por `sembrarEntornoTest` de la `007`)*.
  - **Detalle:** Actualizar únicamente la línea de `password` del usuario `barista` en `USUARIOS_INICIALES` a `process.env.BARISTA_PASSWORD || 'cafe123'`, preservando compatibilidad con toda la suite previa y habilitando el uso de contraseña efímera en `playwright.config.ts` sin literales en `e2e/`.
  - **Tests que la cubren:** `'CA-3: barista inicia sesion en barra.html, visualiza el pedido de Mesa 4, lo avanza hasta LISTO y se persiste en la API real'` en `e2e/flujo-pedidos-barra.spec.ts` (y no regresión en `007`).

- [ ] **T-6: Verificación integral de tipado, suites Vitest, seguridad y Playwright E2E**
  - **Prerrequisito manual (si no se instaló antes):** `npx playwright install chromium`.
  - **Comandos:** `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:seguridad`, `npm run check:security`, `npm run test:e2e`.
  - **Criterio:** Cero `any` (incluyendo `e2e/` y `playwright.config.ts`), Vitest (`npm test`) en verde sin recoger `e2e/`, `npm run test:seguridad` en verde, `npm run check:security` en `37/37` críticos con `0` avisos, y `npm run test:e2e` en verde (`CA-2` y `CA-3`).

---

## Matriz de Estado Esperado en Fase Roja (`test:`) vs. Fase Verde (`feat:`)

| # | Archivo | Nombre exacto del test | Fase roja (`test:`) | Fase verde (`feat:`) | Motivo en fase roja |
|---|---|---|---|---|---|
| 1 | `021-frontend-admin-y-e2e.unit.test.ts` | `'CA-1: las 7 operaciones de admin.js son nombradas, usan variables sin interpolacion, seleccion minima y cumplen limites AST'` | **FALLA** | PASA | `admin.js` es un IIFE sin exports. |
| 2 | `021-frontend-admin-y-e2e.unit.test.ts` | `'CA-4: esAdmin autoriza exclusivamente rol ADMIN y rechaza BARISTA, MOZO, CLIENTE o nulo'` | **FALLA** | PASA | `esAdmin` aún no existe en `admin.js`. |
| 3 | `021-frontend-admin-y-e2e.unit.test.ts` | `'CA-5: construirVariablesReporte omite fechas vacias o con espacios y extraerBase64DeDataUrl extrae el contenido limpio'` | **FALLA** | PASA | Helpers aún no existen en `admin.js`. |
| 4 | `021-frontend-admin-y-e2e.unit.test.ts` | `'CA-6: graphql.js es el unico archivo de src/public/js con fetch y /api/ y ningun modulo usa innerHTML, outerHTML, document.write, alert, confirm ni exec'` | **FALLA** | PASA | `admin.js` todavía usa `fetch`, `/api/`, `alert` y `confirm`. |
| 5 | `021-frontend-admin-y-e2e.unit.test.ts` | `'CA-6: admin.html carga js/admin.js como module sin inline JS/CSS/eventos, conserva marca y excluye secciones retiradas y contrasenas de prueba'` | **FALLA** | PASA | `admin.html` aún no usa `type="module"` y conserva secciones retiradas y contraseñas. |
| 6 | `021-frontend-admin-y-e2e.resolver.test.ts` | `'CA-4: verificarSesionAdminConCliente distingue anonimo, no-ADMIN y ADMIN sin consultar datos administrativos sin permiso'` | **FALLA** | PASA | Controlador aún no exportado por `admin.js`. |
| 7 | `021-frontend-admin-y-e2e.resolver.test.ts` | `'CA-4: iniciarSesionAdminConCliente y cerrarSesionAdminConCliente ejecutan LoginAdmin y LogoutAdmin y manejan errores con textContent'` | **FALLA** | PASA | Controladores aún no exportados por `admin.js`. |
| 8 | `021-frontend-admin-y-e2e.resolver.test.ts` | `'CA-1: cargarUsuariosConCliente y cambiarRolConCliente actualizan rol de otro usuario via consultar() y renderizan confirmacion con textContent'` | **FALLA** | PASA | Controladores aún no exportados por `admin.js`. |
| 9 | `021-frontend-admin-y-e2e.resolver.test.ts` | `'CA-5: cambiarRolConCliente ante auto-cambio de rol (Falla #19) muestra error del servidor con textContent y revierte el select'` | **FALLA** | PASA | Controlador aún no exportado por `admin.js`. |
| 10 | `021-frontend-admin-y-e2e.resolver.test.ts` | `'CA-1: consultarReporteConCliente consulta ReportePorOrigenAdmin con y sin fechas y muestra errores de fecha invalida con textContent'` | **FALLA** | PASA | Controlador aún no exportado por `admin.js`. |
| 11 | `021-frontend-admin-y-e2e.resolver.test.ts` | `'CA-5: probarConexionConCliente diferencia true, false y host no permitido con textContent sin reflejar entrada'` | **FALLA** | PASA | Controlador aún no exportado por `admin.js`. |
| 12 | `021-frontend-admin-y-e2e.resolver.test.ts` | `'CA-5: subirImagenConCliente delega en subirImagenAdmin, valida archivo seleccionado y muestra resultado o error con textContent'` | **FALLA** | PASA | Controlador aún no exportado por `admin.js`. |
| 13 | `021-frontend-admin-y-e2e.http.test.ts` | `'CA-6: Express sirve GET /admin.html (module, 3 pestanas, enlace a barra, sin secciones retiradas ni contrasenas) y GET /js/admin.js con HTTP 200'` | **FALLA** | PASA | `admin.html` y `admin.js` aún no fueron migrados. |
| 14 | `021-frontend-admin-y-e2e.http.test.ts` | `'CA-1: POST /graphql ejecuta LoginAdmin, SesionActualAdmin, ListarUsuariosAdmin, CambiarRolAdmin y LogoutAdmin mediante consultar() con cookie sid'` | **FALLA** | PASA | Operaciones aún no exportadas por `admin.js`. |
| 15 | `021-frontend-admin-y-e2e.http.test.ts` | `'CA-1: POST /graphql ejecuta ReportePorOrigenAdmin y ProbarConexionAdmin mediante consultar() y rechaza entradas invalidas con BAD_USER_INPUT'` | **FALLA** | PASA | Operaciones aún no exportadas por `admin.js`. |
| 16 | `021-frontend-admin-y-e2e.http.test.ts` | `'CA-1: subirImagenAdmin via graphql.js sube un PNG valido a POST /api/admin/imagenes con sesion ADMIN y CSRF, y rechaza firma falsa con 400'` | **FALLA** | PASA | Archivo importa operaciones de `admin.js` (IIFE sin exports) y verifica el flujo completo con `LoginAdmin`. |
| 17 | `e2e/flujo-pedidos-barra.spec.ts` | `'CA-2: cliente agrega productos del catalogo sembrado en index.html, elige Mesa 4 y confirma pedido en estado PENDIENTE'` | **PASA** | PASA | Ejercita el flujo público de `index.html`/`app.js` ya integrado en `develop` (`014`). |
| 18 | `e2e/flujo-pedidos-barra.spec.ts` | `'CA-3: barista inicia sesion en barra.html, visualiza el pedido de Mesa 4, lo avanza hasta LISTO y se persiste en la API real'` | **FALLA** | PASA | `src/inicializar.ts` aún no lee `BARISTA_PASSWORD` (va en `feat:`), por lo que la barista no puede autenticarse con la clave efímera. |
