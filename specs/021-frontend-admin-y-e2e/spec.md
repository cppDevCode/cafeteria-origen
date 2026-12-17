# Especificación 021 — Migración del Panel de Administración (`admin.html` / `admin.js`) y Pruebas E2E con Playwright

**Rama de trabajo:** `feat/021-frontend-admin-y-e2e` (rama base: `develop`).

## 1. Contexto y Objetivo

Esta especificación corresponde al cierre de la **Ola 4** (Rama 3.7 del plan del equipo) sobre `develop` con la rama `020` ya integrada. Su propósito es completar la migración del frontend a GraphQL (`POST /graphql`) y validar los recorridos críticos de extremo a extremo contra la aplicación real con **Playwright**:

1. **Migración completa del panel de administración (`src/public/admin.html` y `src/public/js/admin.js`):**
   - Convertir `src/public/js/admin.js` de script clásico (IIFE con `fetch` directo y llamadas REST ya eliminadas en la `020`) a **módulo ES** (`<script type="module" src="/js/admin.js"></script>`) que importa `consultar`, `ErrorGraphQL` y `subirImagenAdmin` desde `./graphql.js` —único módulo del frontend autorizado a invocar `fetch`— y exporta sus operaciones, helpers y controladores con cliente inyectable para pruebas en Vitest (mismo patrón que `src/public/js/barra.js`).
   - Acotar `src/public/admin.html` únicamente a las funciones respaldadas por el contrato y por `src/graphql/schema.graphql`:
     - **Autenticación y control de acceso:** detección inicial vía `Query.yo`, inicio de sesión (`Mutation.login`), cierre de sesión (`Mutation.logout`) y vista explícita de acceso denegado (`#vista-sin-permisos`) para sesiones sin rol `ADMIN`.
     - **Pestaña `Usuarios` (activa por defecto):** listado (`Query.usuarios`) y actualización de rol (`Mutation.cambiarRol`), manteniendo habilitado el selector de la fila propia para reflejar en UI la defensa de la Falla #19.
     - **Pestaña `Reportes`:** consulta de ventas por origen con filtros opcionales de fecha `desde` y `hasta` (`Query.reportePorOrigen`).
     - **Pestaña `Herramientas`:** prueba de conexión contra lista blanca (`Mutation.probarConexion`) y subida segura de imágenes mediante `subirImagenAdmin` de `src/public/js/graphql.js` hacia `POST /api/admin/imagenes`.
   - Retirar de `admin.html` las secciones heredadas sin respaldo en el contrato (CRUD de productos, cambio de contraseña, KPIs de facturación/ticket promedio/más vendido, diagnóstico del servidor y pestaña de pedidos —reemplazada por enlace directo a `/barra.html` en la navegación—) y eliminar el bloque de usuarios/contraseñas de prueba del login.
   - Garantizar cero `fetch` y cero referencias a `/api/` fuera de `src/public/js/graphql.js`, cero `innerHTML`/`outerHTML`/`document.write`, cero `alert()`/`confirm()`, cero scripts/estilos/`on*=` inline y renderización exclusiva con `textContent` y nodos DOM.

2. **Pruebas E2E con Playwright contra el servidor real (`playwright.config.ts` y `e2e/flujo-pedidos-barra.spec.ts`):**
   - Configurar `playwright.config.ts` (proyecto único `chromium`, `workers: 1`, `fullyParallel: false`, puerto propio `3100`, `webServer` levantando la app real con `NODE_ENV=test` sobre `pg-mem`, variables de entorno en la configuración compatibles con Windows PowerShell y sin reutilizar servidores previos).
   - Generar en tiempo de ejecución contraseñas y secretos efímeros (`BARISTA_PASSWORD`, `ADMIN_PASSWORD`, `DB_PASSWORD`, `SESSION_SECRET`) cuando no vengan definidos en `process.env`, pasándolos a `webServer.env` sin escribir contraseñas literales en ningún archivo de test o configuración ni leer `.env`. Para ello, `src/inicializar.ts` incorpora soporte de `process.env.BARISTA_PASSWORD` con respaldo retrocompatible.
   - Implementar `e2e/flujo-pedidos-barra.spec.ts` en modo serial (`test.describe.serial`) con `resetear` + `sembrar` en `beforeAll`, cubriendo el recorrido completo cliente en `index.html` (`CA-2`) → barista en `barra.html` hasta `LISTO` con verificación directa en `POST /graphql` (`CA-3`), sin modificar `index.html`, `app.js`, `barra.html` ni `barra.js`.

---

## 2. Referencia al Contrato SDL (`src/graphql/schema.graphql`) y Operaciones del Panel

**Esta especificación NO modifica `src/graphql/schema.graphql`.** Tampoco modifica `src/public/js/graphql.js`, `src/public/index.html`, `src/public/js/app.js`, `src/public/barra.html`, `src/public/js/barra.js` ni `vitest.config.ts`.

### 2.1 Operaciones GraphQL nombradas de `src/public/js/admin.js` (selección mínima)

Todas las operaciones se declaran como constantes nombradas e inmutables, con variables tipadas (cero interpolación) y solicitando únicamente los campos que renderiza el panel (sin `nombre`, sin `password`, sin overfetching, cumpliendo `MAX_ALIAS = 5`, `MAX_DEPTH = 6` y `MAX_COSTO = 1000`):

```graphql
query SesionActualAdmin {
  yo {
    id
    usuario
    rol
  }
}

mutation LoginAdmin($usuario: String!, $contrasena: String!) {
  login(usuario: $usuario, contrasena: $contrasena) {
    id
    usuario
    rol
  }
}

mutation LogoutAdmin {
  logout
}

query ListarUsuariosAdmin {
  usuarios {
    id
    usuario
    rol
  }
}

mutation CambiarRolAdmin($usuarioId: ID!, $rol: Rol!) {
  cambiarRol(usuarioId: $usuarioId, rol: $rol) {
    id
    usuario
    rol
  }
}

query ReportePorOrigenAdmin($desde: String, $hasta: String) {
  reportePorOrigen(desde: $desde, hasta: $hasta) {
    origen
    unidades
    facturado
  }
}

mutation ProbarConexionAdmin($host: String!) {
  probarConexion(host: $host)
}
```

### 2.2 Excepción REST de subida de imágenes

La subida de archivos desde la pestaña `Herramientas` invoca exclusivamente `subirImagenAdmin({ nombre, contenidoBase64 })` importada desde `src/public/js/graphql.js`, que gestiona el token anti-CSRF (`GET /api/csrf-token`) y envía `POST /api/admin/imagenes`.

---

## 3. Reglas de Comportamiento

### 3.1 Detección de sesión al cargar `admin.html` y control de acceso en UI
- Las tres vistas raíz (`#vista-login`, `#vista-sin-permisos` y `#vista-panel`) inician con atributo `hidden` para evitar parpadeos antes de resolver la sesión.
- Al inicializar, `admin.js` ejecuta `query SesionActualAdmin` (`Query.yo`) vía `consultar()`:
  - **`yo === null`:** muestra `#vista-login`; no consulta `usuarios` ni `reportePorOrigen`.
  - **`yo.rol !== 'ADMIN'` (`CLIENTE`, `BARISTA`, `MOZO`):** muestra `#vista-sin-permisos` con mensaje claro en `#mensaje-sin-permisos` (`"Necesitás rol de administración para acceder a este panel."`) y botón `#btn-logout-sin-permiso` para cerrar sesión; no consulta `usuarios` ni `reportePorOrigen`.
  - **`yo.rol === 'ADMIN'`:** muestra `#vista-panel`, renderiza en `#admin-user` y `#panel-bienvenida` el `usuario` y el `rol` mediante nodos DOM/`textContent` (sin el parámetro obsoleto `?vista=`), deja activa la pestaña `Usuarios` y carga inicialmente `ListarUsuariosAdmin` y `ReportePorOrigenAdmin` (sin filtros).
- Si `LoginAdmin` autentica una cuenta válida cuyo `rol !== 'ADMIN'`, limpia el formulario y pasa a `#vista-sin-permisos` sin invocar operaciones administrativas.
- Al pulsar `#btn-logout` o `#btn-logout-sin-permiso`, ejecuta `LogoutAdmin`, limpia el estado en memoria (aun si falla la llamada remota), limpia `#admin-user` y regresa a `#vista-login`.

### 3.2 Estructura del panel (`admin.html` / `admin.js`)
- **Cabecera y marca:** conserva `"Cafetería Origen"` en `<title>` y `"panel de administración"` en el encabezado (compatibilidad con el test de regresión de la `020`), incorpora `<nav class="nav">` con enlaces a `/` (`Inicio`), `/barra.html` (`Barra`) y `/admin.html` (`Panel`), y elimina el párrafo de usuarios/contraseñas de prueba.
- **Pestaña `Usuarios` (por defecto):**
  - Tabla `#tabla-usuarios` con columnas `#`, `Usuario`, `Rol` y `Acciones` (sin columna `Nombre`, inexistente en `Usuario` GraphQL).
  - Cada fila incluye `<select class="sel-rol" data-usuario="<id>">` con los valores enum en mayúsculas (`CLIENTE`, `MOZO`, `BARISTA`, `ADMIN`).
  - **Falla #19 en UI:** el `<select>` de la fila del propio `ADMIN` permanece **habilitado**. Si el administrador intenta cambiar su propio rol, la petición viaja a `CambiarRolAdmin`; ante el error del servidor (`BAD_USER_INPUT`: `"No podés modificar tu propio rol."`) o cualquier error, `admin.js` muestra el mensaje en `#usuarios-feedback` con `textContent`, **revierte** el valor visual del `<select>` a su rol anterior y conserva la tabla sin usar `alert()` ni `confirm()`.
- **Pestaña `Reportes`:**
  - Formulario `#form-reporte` con `<input type="date" id="reporte-desde">` y `<input type="date" id="reporte-hasta">` opcionales y botón de consulta.
  - Al armar `variables`, cualquier fecha vacía o compuesta solo por espacios se **omite** (nunca se envía `""`, porque `017` rechaza cadenas vacías con `BAD_USER_INPUT`).
  - Renderiza `#tabla-ventas` con columnas `Origen`, `Unidades` y `Facturado` (formateado en `es-AR` / `ARS`) o estado vacío `"No hay ventas registradas para ese período."`, y muestra confirmaciones o errores en `#reporte-feedback` vía `textContent`.
- **Pestaña `Herramientas` (grilla `.two-col`):**
  - **Tarjeta 1 — Probar conexión (`#form-conexion`):** `<input type="text" id="conexion-host" list="hosts-permitidos" placeholder="localhost">` acompañado de `<datalist id="hosts-permitidos">` con los 4 hosts permitidos (`127.0.0.1`, `localhost`, `google.com`, `8.8.8.8`). El campo permanece editable para poder ingresar hosts inválidos y observar el rechazo del servidor. En `#salida-conexion` se muestra mediante `textContent`:
    - `"Conexión exitosa."` cuando `probarConexion` devuelve `true`;
    - `"No se pudo establecer conexión con el host."` cuando devuelve `false`;
    - `err.message` (o `"Error de conexión con el servidor."`) ante `ErrorGraphQL` o fallo de red.
  - **Tarjeta 2 — Subir imagen (`#form-upload`):** `<input type="file" id="archivo-subida">` y botón de envío. Si no hay archivo seleccionado muestra `"Elegí un archivo primero."` en `#upload-feedback` sin llamar al cliente. Al enviar, lee el archivo como Base64 y delega en `subirImagenAdmin({ nombre, contenidoBase64 })`, mostrando `"Imagen subida en <url>"` o el mensaje de error en `#upload-feedback` con `textContent`.

### 3.3 Recorridos E2E con Playwright (`e2e/flujo-pedidos-barra.spec.ts`)
- **Aislamiento de entorno:** `playwright.config.ts` levanta la aplicación real mediante `webServer` (`npm start`) con `NODE_ENV=test` (`pg-mem`), `PORT=3100`, `url: 'http://127.0.0.1:3100/api/salud'`, `reuseExistingServer: false`, `workers: 1`, `fullyParallel: false`, `timeout: 60_000`, `expect.timeout: 10_000`, `webServer.timeout: 60_000`, únicamente en `chromium`.
- **Credenciales sin literales:** `playwright.config.ts` genera con `crypto.randomBytes(16).toString('hex')` las variables `BARISTA_PASSWORD`, `ADMIN_PASSWORD`, `DB_PASSWORD` y `SESSION_SECRET` cuando no existen en `process.env`, las asigna a `process.env` (heredado por el worker) y las pasa a `webServer.env`. Ningún archivo de test ni configuración contiene contraseñas literales ni lee `.env`.
- **Preparación determinística:** en `beforeAll` de un bloque `test.describe.serial`, el test invoca `mutation { resetear }` y luego `mutation { sembrar }` por `POST /graphql` (verificando HTTP `200` y `{ resetear: true }` / `{ sembrar: true }`), dejando los 5 usuarios (con la clave efímera de `barista`), los 20 productos del catálogo y las 10 mesas (`id = numero`, `1..10`) sin pedidos previos.
- **Datos sembrados y selectores estables (sin modificar `index.html` ni `barra.html`):**
  - En `CA-2` (`index.html`): agrega `2× Espresso Mediano Colombia` (`2 × 7360 = 14720`) y `1× Muffin de chocolate` (`2500`, total `17220`) usando `.product-card` filtrada por texto + `.btn-agregar`, selecciona `Mesa 4` en `#pedido-mesa` (`value="4"`), envía `#form-pedido` y verifica en `#pedido-feedback` la confirmación con `#<id>`, `PENDIENTE`, `Mesa 4` y el total formateado, además del vaciado de `#carrito` y la precarga de `#seguimiento-id`. Guarda el `pedidoId` para el recorrido siguiente.
  - En `CA-3` (`barra.html`): abre `/barra.html`, inicia sesión en `#form-login-barra` con usuario `barista` y `process.env.BARISTA_PASSWORD` (sin depender del polling de 10 s, ya que `barra.js` ejecuta `ColaDeLaBarra` al autenticarse y tras cada transición), verifica la tarjeta `.pedido-card[data-pedido-id="<id>"]` en `#lista-pendientes` con `Mesa 4` y los ítems, pulsa `.btn-avanzar-estado[data-estado="EN_PREPARACION"]` (`Iniciar preparación`), verifica su paso a `#lista-en-preparacion`, pulsa `.btn-avanzar-estado[data-estado="LISTO"]` (`Marcar listo`), verifica que queda visible en `#lista-listos` con `.badge-listo` (`LISTO`) y `#barra-feedback`, y confirma en la API real mediante `POST /graphql` (`query { pedido(id: $id) { id estado } }`) que `estado === 'LISTO'`.

### 3.4 Comportamiento esperado en la fase roja de TDD
En el commit `test: 021-frontend-admin-y-e2e (rojo)` se incorporan los tests Vitest, `tests/types/public-js.d.ts`, `playwright.config.ts`, `e2e/flujo-pedidos-barra.spec.ts`, `tsconfig.json` y `.gitignore`, pero **no** se modifican `src/public/admin.html`, `src/public/js/admin.js` ni `src/inicializar.ts` (que corresponden al commit `feat:`):
- **Fallan en fase roja (17 de 18 tests):** los 16 tests de Vitest (`CA-1`, `CA-4`, `CA-5`, `CA-6`, porque `admin.js` sigue siendo un IIFE sin exports con `fetch`/`/api/` y `admin.html` conserva las secciones retiradas) **y** el test E2E de `CA-3` (porque `src/inicializar.ts` todavía no lee `process.env.BARISTA_PASSWORD`, de modo que el login de la barista con la contraseña efímera falla con `UNAUTHENTICATED`).
- **Pasa en fase roja (1 de 18 tests):** el test E2E de `CA-2`, porque valida el flujo público de `index.html` / `app.js` ya implementado e integrado en `develop` desde la rama `014`.

---

## 4. Criterios de Aceptación (Dado / Cuando / Entonces)

- **CA-1 (Panel de administración migrado a `graphql.js` y `subirImagenAdmin` con renderizado vía `textContent`):**  
  **Dado** `src/public/admin.html` y `src/public/js/admin.js` como módulo ES con sesión `ADMIN`,  
  **Cuando** el administrador inicia o cierra sesión (`LoginAdmin`, `LogoutAdmin`), lista usuarios (`ListarUsuariosAdmin`), modifica el rol de otro usuario (`CambiarRolAdmin`), consulta reportes por origen (`ReportePorOrigenAdmin` con o sin `desde`/`hasta`), prueba conexión (`ProbarConexionAdmin`) o sube una imagen,  
  **Entonces** todas las operaciones GraphQL viajan exclusivamente por `consultar(operacion, variables)` de `src/public/js/graphql.js` usando constantes nombradas, variables tipadas sin interpolación y selección mínima de campos (sin `nombre` ni `password`), la subida de imágenes viaja únicamente mediante `subirImagenAdmin` de `src/public/js/graphql.js` hacia `POST /api/admin/imagenes`, y tanto las confirmaciones como los errores (incluidos `body.errors` con HTTP `200`, errores HTTP y fallos de red) se muestran usando `textContent` sin `alert()` ni `confirm()`.

- **CA-2 (E2E Recorrido 1 — Pedido de cliente en `index.html` con API real reseteada y sembrada):**  
  **Dado** el servidor real iniciado con `NODE_ENV=test` (`pg-mem`) y la base reseteada y sembrada mediante `mutation { resetear }` y `mutation { sembrar }`,  
  **Cuando** un cliente abre `index.html` en Chromium, agrega productos del catálogo sembrado al carrito (`2× Espresso Mediano Colombia` y `1× Muffin de chocolate`), elige `Mesa 4` y confirma el pedido,  
  **Entonces** visualiza en `#pedido-feedback` la confirmación con el número de pedido, el total calculado por el servidor, `Mesa 4` y el estado `PENDIENTE`, el carrito queda vacío y el identificador se carga en `#seguimiento-id`.

- **CA-3 (E2E Recorrido 2 — Avance del pedido en `barra.html` por la barista hasta `LISTO`):**  
  **Dado** el pedido en estado `PENDIENTE` creado en `CA-2` (bloque serial) y la contraseña efímera de la barista compartida vía `process.env.BARISTA_PASSWORD` (sin contraseñas literales en código ni lectura de `.env`),  
  **Cuando** la barista abre `barra.html`, inicia sesión, visualiza el pedido de `Mesa 4` en `#lista-pendientes` (sin esperar el intervalo de 10 s), lo avanza a `EN_PREPARACION` (`Iniciar preparación`) y luego a `LISTO` (`Marcar listo`),  
  **Entonces** el pedido sale de la cola activa, permanece visible con estado `LISTO` en `#lista-listos` (y confirmado en `#barra-feedback`), y una consulta directa a `POST /graphql` (`query { pedido(id: $id) { id estado } }`) confirma que el estado persistido en la API real es `LISTO`.

- **CA-4 (Detección de sesión al cargar `admin.html` vía `Query.yo` y control de acceso por rol en UI):**  
  **Dado** `src/public/admin.html` y `src/public/js/admin.js`,  
  **Cuando** la página consulta `SesionActualAdmin` (`Query.yo`) al cargar o procesa `LoginAdmin` / `LogoutAdmin`,  
  **Entonces**:
  1. si `yo === null`, muestra `#vista-login` sin invocar `ListarUsuariosAdmin` ni `ReportePorOrigenAdmin`;
  2. si `yo.rol !== 'ADMIN'` (`CLIENTE`, `BARISTA`, `MOZO`), muestra `#vista-sin-permisos` con mensaje seguro vía `textContent` y botón `#btn-logout-sin-permiso`, sin invocar operaciones administrativas;
  3. si `yo.rol === 'ADMIN'`, muestra `#vista-panel` con `usuario` y `rol` y dispara la carga inicial;
  4. al cerrar sesión ejecuta `LogoutAdmin`, limpia el estado local incluso si falla la petición remota y regresa a `#vista-login`.

- **CA-5 (Bordes de operación en `admin.js`: Falla #19 en UI, normalización de fechas, `probarConexion` y subida de imágenes):**  
  **Dados** los controladores exportados de `src/public/js/admin.js` invocados con un cliente inyectable,  
  **Cuando** se ejercitan los bordes de cada sección,  
  **Entonces**:
  1. al intentar cambiar el propio rol del `ADMIN` (Falla #19), el `<select>` propio está habilitado, el error `BAD_USER_INPUT` (`"No podés modificar tu propio rol."`) se renderiza en `#usuarios-feedback` con `textContent` y el `<select>` revierte a su valor anterior;
  2. `construirVariablesReporte` omite `desde`/`hasta` cuando están vacíos o con espacios, y los errores de fecha inválida o rango invertido se muestran en `#reporte-feedback` con `textContent`;
  3. `probarConexionConCliente` muestra `"Conexión exitosa."` ante `true`, `"No se pudo establecer conexión con el host."` ante `false`, y `err.message` ante `BAD_USER_INPUT` (`"El host indicado no está permitido."`) sin reflejar el host;
  4. `subirImagenConCliente` valida que exista un archivo seleccionado (`"Elegí un archivo primero."`), extrae el contenido Base64 limpio y muestra la URL devuelta o el error de `subirImagenAdmin` en `#upload-feedback` con `textContent`.

- **CA-6 (Auditoría estática de `src/public/js/`, higiene de `admin.html` y límites AST):**  
  **Dados** todos los archivos de `src/public/js/` y `src/public/admin.html` (servidos por Express y auditados estáticamente),  
  **Cuando** se ejecutan las verificaciones estáticas, AST y HTTP sobre `/admin.html` y `/js/admin.js`,  
  **Entonces**:
  1. `src/public/js/graphql.js` es el único archivo de `src/public/js/` que invoca `fetch(` y el único que contiene `/api/`; ningún módulo en `src/public/js/` usa `innerHTML`, `outerHTML`, `document.write`, `alert(`, `confirm(` ni `.exec(`;
  2. `GET /admin.html` responde HTTP `200`, conserva `"Cafetería Origen"` y `"panel de administración"`, carga `<script type="module" src="/js/admin.js"></script>` sin scripts, estilos ni atributos `on*=` inline, incluye navegación a `/barra.html`, contiene exactamente las 3 pestañas (`Usuarios`, `Reportes`, `Herramientas`) y excluye las secciones retiradas (productos, contraseña, diagnóstico, pedidos, KPIs obsoletos) y cualquier texto de usuarios/contraseñas de prueba;
  3. las 7 operaciones exportadas por `admin.js` validan contra `src/graphql/schema.graphql` cumpliendo `limiteDeAlias(5)`, `limiteDeProfundidad(6)` y `limiteDeCosto(1000)`.

---

## 5. Contrato de Errores Esperados

| Operación / Escenario | Código (`extensions.code` o HTTP) | Mensaje al cliente en UI (castellano, vía `textContent`) y origen |
|---|---|---|
| `LoginAdmin` con campos vacíos | `BAD_USER_INPUT` | `"Debés ingresar usuario y contraseña."` en `#login-feedback` (`src/graphql/resolvers/usuario.resolvers.ts`, `MENSAJE_CAMPOS_REQUERIDOS_LOGIN`) |
| `LoginAdmin` con usuario inexistente o contraseña incorrecta | `UNAUTHENTICATED` | `"Usuario o contraseña incorrectos."` en `#login-feedback` (`src/graphql/resolvers/usuario.resolvers.ts`, `MENSAJE_CREDENCIALES_INVALIDAS`) |
| `LoginAdmin` tras superar límite de fuerza bruta | `TOO_MANY_REQUESTS` | `"Demasiados intentos de inicio de sesión. Intentá nuevamente más tarde."` en `#login-feedback` (`src/graphql/rate-limit.ts`, `MENSAJE_DEMASIADOS_INTENTOS_LOGIN`) |
| Acceso al panel con sesión válida de rol `CLIENTE`, `BARISTA` o `MOZO` | *(Control UI + `FORBIDDEN` en API)* | `"Necesitás rol de administración para acceder a este panel."` en `#vista-sin-permisos` (generado por `admin.js`) |
| Operación admin sin sesión activa en servidor | `UNAUTHENTICATED` | `"Necesitás iniciar sesión para realizar esta operación."` (`src/graphql/errores.ts`, valor por defecto de `errorNoAutenticado`) |
| Operación admin con rol distinto de `ADMIN` en servidor | `FORBIDDEN` | `"No tenés permisos para realizar esta operación."` (`src/graphql/errores.ts`, valor por defecto de `errorProhibido`) |
| `CambiarRolAdmin` sobre el propio usuario `ADMIN` (Falla #19) | `BAD_USER_INPUT` | `"No podés modificar tu propio rol."` en `#usuarios-feedback`, revierte `<select>` (`src/graphql/resolvers/admin.resolvers.ts`, `MENSAJE_AUTOCAMBIO_ROL`) |
| `CambiarRolAdmin` con `usuarioId` inválido / inexistente | `BAD_USER_INPUT` / `NOT_FOUND` | `"El identificador de usuario es inválido."` / `"El usuario solicitado no existe."` en `#usuarios-feedback`, revierte `<select>` (`src/graphql/resolvers/admin.resolvers.ts`, `MENSAJE_USUARIO_ID_INVALIDO` / `MENSAJE_USUARIO_NO_ENCONTRADO`) |
| `ReportePorOrigenAdmin` con fecha con formato inválido / inexistente / `desde > hasta` | `BAD_USER_INPUT` | `"La fecha debe tener formato YYYY-MM-DD."` / `"La fecha indicada no existe en el calendario."` / `"La fecha 'desde' no puede ser posterior a la fecha 'hasta'."` en `#reporte-feedback` (`src/services/reportes.service.ts`, `MENSAJE_FECHA_FORMATO` / `MENSAJE_FECHA_INEXISTENTE` / `MENSAJE_RANGO_FECHAS`) |
| `ProbarConexionAdmin` con host fuera de la lista blanca o con metacaracteres | `BAD_USER_INPUT` | `"El host indicado no está permitido."` en `#salida-conexion`, sin reflejar el host (`src/services/conexion.service.ts`, `MENSAJE_HOST_NO_PERMITIDO`) |
| `ProbarConexionAdmin` con host permitido sin respuesta (o `ping -c 3` en Windows) | HTTP `200` (`data.probarConexion === false`) | `"No se pudo establecer conexión con el host."` en `#salida-conexion` (generado por `admin.js`) |
| Subida de imagen sin archivo seleccionado en `#archivo-subida` | *(Validación previa en UI)* | `"Elegí un archivo primero."` en `#upload-feedback` (generado por `admin.js`) |
| `POST /api/admin/imagenes` con validación fallida (archivo faltante, *path traversal*, extensión prohibida, Base64 inválido, > 5 MB decodificados o firma binaria incompatible) | HTTP `400` | `"Falta el archivo."` / `"Nombre de archivo inválido."` / `"Extensión no permitida."` / `"Contenido Base64 inválido."` / `"Archivo demasiado grande."` / `"El contenido del archivo no coincide con la extensión declarada."` en `#upload-feedback` (`src/routes/admin.routes.ts`, literales en `manejarSubidaArchivo` y `validarFirmaImagen`) |
| `POST /api/admin/imagenes` sin sesión, sin rol `admin`, sin token CSRF válido o con `Origin` no permitido | HTTP `401` / `403` | `"Necesitás iniciar sesión."` (`src/middleware/auth.ts`, literal en `requiereSesion`/`requiereRol`) / `"No tenés permisos para esta operación."` (`src/middleware/auth.ts`, literal en `requiereRol`) / `"Token CSRF inválido"` / `"Origen no permitido"` (`src/middleware/csrf.ts`, literales en `validarCsrf`) en `#upload-feedback` |
| `POST /api/admin/imagenes` con payload mayor al límite (`8 MB`) | HTTP `413` | `"La solicitud supera el tamaño máximo permitido."` en `#upload-feedback` (`src/middleware/errores.ts`, `MENSAJE_TAMANO_EXCEDIDO_GENERAL`) |
| Error de red (`fetch` rechazado) en cualquier operación de `admin.js` | `TypeError` | `"Error de conexión con el servidor."` en el contenedor de feedback de la sección correspondiente (generado por `admin.js`) |
| Error interno inesperado en GraphQL | `INTERNAL_SERVER_ERROR` | `"Ocurrió un error interno."` (`src/graphql/seguridad.ts`, literal en `formatearErrorGraphQL`) |

---

## 6. Limitaciones Conocidas

1. **Secciones del panel heredado retiradas de `src/public/admin.html` sin ampliar `src/graphql/schema.graphql`:**  
   De acuerdo con el contrato de la Rama 3.7 y las decisiones del equipo, se eliminan definitivamente de `admin.html` y `admin.js` las secciones que no tienen operación equivalente en el esquema GraphQL ni forman parte del contrato del panel: CRUD de productos (alta, edición, borrado), cambio de contraseña, KPIs de facturación global, ticket promedio, cantidad vendida por tipo, producto más vendido y diagnóstico del servidor (`/_diagnostico`). La pestaña de **Pedidos** también se retira del panel de administración porque la operación en vivo de pedidos (para `BARISTA` y `ADMIN`) ya se provee en `/barra.html` (accesible desde la navegación del propio panel). No se agregan operaciones nuevas a `src/graphql/schema.graphql`.
2. **Comportamiento de `probarConexion` sobre Windows en desarrollo local:**  
   Tal como se documentó en `specs/017-administracion/spec.md` §6.2, `src/services/conexion.service.ts` ejecuta `spawn('ping', ['-c', '3', host], { shell: false })` pensado para Docker/Linux (`AGENTS.md` §6.7). Al ejecutar el panel manualmente sobre Windows, `ping -c 3` finaliza con código distinto de `0` y el panel muestra `"No se pudo establecer conexión con el host."` (sin fallo ni excepción).
3. **Instalación manual del navegador Chromium de Playwright:**  
   Los binarios de navegador de Playwright **no** se instalan con `npm install` ni los descarga ningún test automatizado. Antes de ejecutar `npm run test:e2e` por primera vez en una máquina nueva, cada integrante debe ejecutar manualmente:
   ```powershell
   npx playwright install chromium
   ```
4. **Separación entre `npm test` (Vitest) y `npm run test:e2e` (Playwright):**  
   `npm run test:e2e` **no forma parte de `npm test`**. Vitest (`vitest.config.ts`) ejecuta únicamente `tests/graphql/**/*.test.ts` en entorno `node` sin navegador ni servidor HTTP externo, mientras que Playwright (`npm run test:e2e`) levanta el servidor real en `NODE_ENV=test` sobre el puerto `3100` y ejecuta `e2e/flujo-pedidos-barra.spec.ts` en Chromium.
