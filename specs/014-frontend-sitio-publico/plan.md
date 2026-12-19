# Plan técnico 014 — Frontend Sitio Público (`graphql.js` + `index.html` / `app.js`)

## 1. Archivos a crear o modificar

| Archivo | Cambio |
|---|---|
| `src/public/js/graphql.js` | *(Nuevo)* Módulo ES cliente único del frontend: `ErrorGraphQL`, `consultar(operacion, variables)` (`POST /graphql`), y `subirImagenAdmin({ nombre, contenidoBase64 })` (`POST /api/admin/imagenes` con `X-CSRF-Token` opcional). Único módulo que invoca `fetch`. |
| `src/public/js/app.js` | Migración completa a ES module importando `consultar` desde `./graphql.js`. Exporta las constantes de operaciones nombradas (`QUERY_LISTAR_PRODUCTOS_MENU`, `MUTATION_CREAR_PEDIDO`, `QUERY_CONSULTAR_PEDIDO`, `QUERY_LISTAR_RESENAS`, `MUTATION_CREAR_RESENA`), helpers puros (`construirVariablesFiltro`, `construirInputPedido`, `enviarPedidoConCliente`, `enviarResenaConCliente`) y el inicializador del navegador (ejecutado sólo cuando existe `document`). Cero `fetch`, cero `/api/`, cero `innerHTML`/`outerHTML`/`document.write`. |
| `src/public/index.html` | Actualizar `<script type="module" src="/js/app.js"></script>`, ajustar chips de tipo a enums GraphQL (`EXPRESO`, `FILTRADO`, `PASTELERIA`), adaptar `#form-pedido` a `mesaId` (`select` con `"Retirar en barra"` + Mesas 1..10, sin campo `cliente` obsoleto), agregar formulario compacto de seguimiento de pedido (`#form-seguir-pedido`, `#seguimiento-resultado`), adaptar `#form-resena` (sin campo `autor` obsoleto y `maxlength="500"`), y enlazar `/barra.html` en navegación. |
| `tests/types/public-js.d.ts` | *(Nuevo)* Declaraciones TypeScript estrictas (cero `any`) para importar `src/public/js/graphql.js` y `src/public/js/app.js` desde los tests en Vitest manteniendo `tsc --noEmit` limpio sin dependencias nuevas en `package.json`. |
| `tests/graphql/014-frontend-sitio-publico.{unit,resolver,http}.test.ts` | *(Nuevos, fase roja)* Tests unitarios del cliente/helpers/estáticos, tests de integración del flujo de `app.js` con cliente GraphQL y tests HTTP reales contra Express + `/graphql` + `/api/admin/imagenes`. |

No se modifica `src/public/js/admin.js` (corresponde a `feat/021-frontend-admin-y-e2e`), ni `package.json` (no hacen falta dependencias adicionales).

## 2. Diseño de `src/public/js/graphql.js`

```js
export const ENDPOINT_GRAPHQL = '/graphql';
export const ENDPOINT_IMAGENES_ADMIN = '/api/admin/imagenes';
export const ENDPOINT_CSRF_TOKEN = '/api/csrf-token';

export class ErrorGraphQL extends Error {
  constructor(mensaje, opciones = {}) {
    super(mensaje);
    this.name = 'ErrorGraphQL';
    this.code = opciones.code ?? null;
    this.status = opciones.status ?? null;
    this.errors = opciones.errors ?? [];
  }
}

export async function consultar(operacion, variables = {}) { ... }
export async function subirImagenAdmin({ nombre, contenidoBase64 }) { ... }
```

Detalles clave:
1. `consultar(operacion, variables)`:
   - Valida que `operacion` sea un string no vacío.
   - Invoca `fetch('/graphql', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: operacion, variables: variables ?? {} }) })`.
   - Parsea el cuerpo JSON de forma segura (`catch(() => null)`).
   - Verifica **primero** `Array.isArray(cuerpo?.errors) && cuerpo.errors.length > 0` (incluso si `respuesta.status === 200`): toma `cuerpo.errors[0].message` y `cuerpo.errors[0].extensions?.code` y lanza `new ErrorGraphQL(...)`.
   - Luego verifica `!respuesta.ok`: lanza `ErrorGraphQL` con mensaje seguro en castellano.
   - Finalmente valida que exista `cuerpo.data` y devuelve `cuerpo.data`.
2. `subirImagenAdmin({ nombre, contenidoBase64 })`:
   - Solicita opcionalmente `/api/csrf-token` (`credentials: 'same-origin'`); si devuelve `{ csrfToken }`, incluye `X-CSRF-Token`.
   - Envía `POST /api/admin/imagenes` con `Content-Type: application/json`, `credentials: 'same-origin'` y `{ nombre, contenidoBase64 }`.
   - Si `!respuesta.ok`, lanza `ErrorGraphQL` con `cuerpo?.error || 'No se pudo subir la imagen.'`; si ok, retorna `cuerpo`.

## 3. Diseño de `src/public/js/app.js` y `src/public/index.html`

- **Operaciones nombradas constantes:**
  - `QUERY_LISTAR_PRODUCTOS_MENU`: pide `{ id tipo nombre tamanio precio variedad { nombre descripcion } }` — **sin `gramosCafe`**.
  - `MUTATION_CREAR_PEDIDO`: pide `{ id estado total creadoEn mesa { id numero } }`.
  - `QUERY_CONSULTAR_PEDIDO`: pide `{ id estado total creadoEn mesa { numero } items { cantidad subtotal producto { nombre } } }`.
  - `QUERY_LISTAR_RESENAS`: pide `{ id autor texto puntaje creadaEn }`.
  - `MUTATION_CREAR_RESENA`: pide `{ id autor texto puntaje creadaEn }`.
- **Helpers puros exportados (para TDD limpio y alta cohesión):**
  - `construirVariablesFiltro({ tipo, origen, texto })`: arma `{ filtro }` omitiendo claves vacías o sólo espacios, sin interpolar nunca en el documento GraphQL.
  - `construirInputPedido(mesaValor, carrito)`: convierte `mesaValor` vacío a `null` o entero (`Number(mesaValor)`), y cada ítem del carrito a `{ productoId: String(item.id), cantidad: item.cantidad }`.
  - `enviarPedidoConCliente({ consultarFn, mesaValor, estado, feedbackEl, guardarCarritoFn, renderCarritoFn, resetFormFn, mostrarSeguimientoFn })`: ejecuta `MUTATION_CREAR_PEDIDO`; si falla, escribe `err.message` en `feedbackEl.textContent` (`className = 'form-feedback is-error'`) y **no toca `estado.carrito`** ni invoca `guardarCarritoFn` ni `resetFormFn`. Si tiene éxito, muestra `#id`, `estado`, total y mesa/`Barra` en `feedbackEl.textContent`, vacía el carrito, guarda, re-renderiza y resetea el formulario.
  - `enviarResenaConCliente({ consultarFn, texto, puntaje, feedbackEl, resetFormFn, recargarResenasFn })`: ejecuta `MUTATION_CREAR_RESENA`; ante error escribe `err.message` en `feedbackEl.textContent` sin resetear el formulario; ante éxito muestra confirmación, resetea y recarga reseñas.
- **Guardia de entorno:** el `init()` del navegador sólo se suscribe a `DOMContentLoaded` cuando `typeof document !== 'undefined'`, permitiendo importar el módulo directamente en Vitest (`environment: 'node'`).
- **Prevención XSS:** toda renderización (`renderProductos`, `renderCarrito`, `renderSeguimiento`, `renderResenas`, feedback de errores) usa exclusivamente `document.createElement`, `document.createTextNode`, `replaceChildren` y `textContent`.

## 4. Estrategia de Testing (Sin dependencias nuevas)

1. **`tests/graphql/014-frontend-sitio-publico.unit.test.ts`:**
   - Tests unitarios de `consultar()` y `subirImagenAdmin()` stubbeando `globalThis.fetch` (`vi.stubGlobal`): verifica `POST /graphql`, `Content-Type: application/json`, lanzamiento de `ErrorGraphQL` ante HTTP `200` con `body.errors`, HTTP `500`, fallo de red y subida admin con CSRF.
   - Tests de helpers puros de `app.js` (`construirVariablesFiltro`, `construirInputPedido`) y de las constantes de operación (`ListarProductosMenu` sin `gramosCafe`, cero interpolación).
   - Auditoría estática de `src/public/js/graphql.js`, `src/public/js/app.js` y `src/public/index.html` (cero `fetch` en `app.js`, cero `/api/` en `app.js`, cero `innerHTML`/`outerHTML`/`document.write`, `<script type="module" src="/js/app.js">` sin handlers inline).
2. **`tests/graphql/014-frontend-sitio-publico.resolver.test.ts`:**
   - Tests del flujo de `enviarPedidoConCliente` y `enviarResenaConCliente` conectando `consultar()` a un `fetch` falso o a `crearServidorApollo().executeOperation`:
     - Ante error de negocio (`BAD_USER_INPUT` con HTTP `200` en `CrearPedido`), verifica `feedbackEl.textContent === errors[0].message` y que `estado.carrito` y `localStorage` permanecen intactos.
     - Ante éxito en `CrearPedido` (con mesa y para retirar en barra), verifica confirmación con `PENDIENTE`, total exacto `17220` y vaciado del carrito.
     - Ante `CrearResena` sin sesión (`UNAUTHENTICATED`), verifica `feedbackEl.textContent` y conservación del formulario.
3. **`tests/graphql/014-frontend-sitio-publico.http.test.ts`:**
   - Tests HTTP reales contra `app` (Express + Apollo Server + `pg-mem`):
     - `GET /`, `GET /js/graphql.js`, `GET /js/app.js` devuelven HTTP `200`.
     - Ejecuta las constantes exportadas de `app.js` (`QUERY_LISTAR_PRODUCTOS_MENU`, `MUTATION_CREAR_PEDIDO`, `QUERY_CONSULTAR_PEDIDO`, `QUERY_LISTAR_RESENAS`, `MUTATION_CREAR_RESENA`) pasando por `consultar()` real conectado a Express (`supertest`) verificando todo el contrato end-to-end (sin `gramosCafe`, total `17220`, error `BAD_USER_INPUT` con HTTP `200`, y `subirImagenAdmin` contra `POST /api/admin/imagenes`).

## 5. Controles de seguridad

| Control | Aplicación |
|---|---|
| XSS (`XSS-01` en `check:security` + `AGENTS.md` §6.2) | Cero `innerHTML`, `outerHTML`, `document.write`; todo texto dinámico con `textContent`. |
| CSP (`XSS-03`) | `<script type="module" src="/js/app.js">` sin scripts ni atributos `on*` inline. |
| Transporte único (`AGENTS.md` §3.5) | `fetch` existe únicamente en `src/public/js/graphql.js`; `app.js` no llama `fetch` ni `/api/`. |
| Cero interpolación GraphQL | Toda entrada del usuario viaja exclusivamente en el objeto `variables` JSON. |
| Selección mínima | `ListarProductosMenu` no pide `gramosCafe`. |
| Cero `any` | Tests tipados con `tests/types/public-js.d.ts` y `tsc --noEmit` en verde. |
