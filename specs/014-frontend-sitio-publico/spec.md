# Especificación 014 — Frontend Sitio Público (`graphql.js` + Migración `index.html` / `app.js`)

## 1. Resumen

Primera rama de la **Ola 4** (`014 → 007 → 020 → 021`). Crea el módulo cliente GraphQL único del frontend (`src/public/js/graphql.js`) y migra completamente el sitio público (`src/public/index.html` y `src/public/js/app.js`) desde la API REST heredada (`/api/productos`, `/api/pedidos`, `/api/comentarios`, `/api/csrf-token`) hacia el endpoint único `POST /graphql`:

1. **Módulo cliente único (`src/public/js/graphql.js`):**
   - Exporta `consultar(operacion, variables)` que envía `POST /graphql` con `Content-Type: application/json`, `credentials: 'same-origin'` y `{ query, variables }`.
   - Inspecciona **siempre** `body.errors` incluso cuando la respuesta tiene HTTP `200`, además de errores HTTP (`!respuesta.ok`) y respuestas malformadas, lanzando `ErrorGraphQL` con `errors[0].message`, `code` (`extensions.code`) y `status`.
   - Exporta `subirImagenAdmin({ nombre, contenidoBase64 })` encapsulando la única excepción REST del panel (`POST /api/admin/imagenes`, con soporte de `X-CSRF-Token` mientras exista `/api/csrf-token`), para que `barra.js` (`007`) y `admin.js` (`021`) jamás invoquen `fetch` fuera de `graphql.js`.
2. **Sitio público migrado (`src/public/index.html` y `src/public/js/app.js`):**
   - Carga `<script type="module" src="/js/app.js"></script>` (compatible con la CSP `script-src 'self'`, cero scripts inline).
   - Declara todas las operaciones GraphQL como **constantes nombradas e inmutables** (`ListarProductosMenu`, `CrearPedido`, `ConsultarPedido`, `ListarResenas`, `CrearResena`).
   - Envía todos los datos del usuario exclusivamente en el objeto JSON `variables` (**cero interpolación** en strings GraphQL).
   - Aplica **selección mínima** (*No Overfetching*): `ListarProductosMenu` solicita únicamente `id`, `tipo`, `nombre`, `tamanio`, `precio` y `variedad { nombre descripcion }` — **no solicita `gramosCafe`**.
   - Preserva la **resiliencia de UI**: ante un error en `CrearPedido` (incluso HTTP `200` con `errors`), muestra `errors[0].message` con `textContent` y **conserva intacto el carrito** en memoria y `localStorage`.
   - Mantiene estricta **prevención de XSS** (Fallas #5–#7): cero `innerHTML`, `outerHTML` ni `document.write`; todo contenido dinámico se inyecta con `textContent` y nodos creados con `document.createElement`.
   - **Cero llamadas a `fetch`** en `app.js` (y cero referencias a rutas `/api/`).

### Alcance y límites con otras ramas

| Tema | Rama responsable |
|---|---|
| Creación de `src/public/js/graphql.js` (`consultar`, `ErrorGraphQL`, `subirImagenAdmin`) y migración de `src/public/index.html` y `src/public/js/app.js` | `feat/014-frontend-sitio-publico` *(esta rama)* |
| Pantalla `src/public/barra.html` y `src/public/js/barra.js` (consumiendo `graphql.js`) + mutaciones de test `resetear`/`sembrar` | `feat/007-frontend-cola-barra` *(Alejandro)* |
| Límite 100kb (`Falla #32`), borrado de rutas REST viejas y adaptación de `check:security` | `feat/020-falla-32-tamano-y-limpieza-rest` *(Julieta)* |
| Migración de `src/public/admin.html` / `src/public/js/admin.js` (consumiendo `consultar` y `subirImagenAdmin` de `graphql.js`) + Playwright E2E completo | `feat/021-frontend-admin-y-e2e` *(Julieta)* |

## 2. Operaciones GraphQL Utilizadas (`src/graphql/schema.graphql`)

**Esta especificación no modifica `src/graphql/schema.graphql`.** El sitio público consume las operaciones ya integradas en `develop`:

```graphql
query ListarProductosMenu($filtro: FiltroProductos) {
  productos(filtro: $filtro) {
    id
    tipo
    nombre
    tamanio
    precio
    variedad {
      nombre
      descripcion
    }
  }
}

mutation CrearPedido($input: NuevoPedidoInput!) {
  crearPedido(input: $input) {
    id
    estado
    total
    creadoEn
    mesa {
      id
      numero
    }
  }
}

query ConsultarPedido($id: ID!) {
  pedido(id: $id) {
    id
    estado
    total
    creadoEn
    mesa {
      numero
    }
    items {
      cantidad
      subtotal
      producto {
        nombre
      }
    }
  }
}

query ListarResenas {
  resenas {
    id
    autor
    texto
    puntaje
    creadaEn
  }
}

mutation CrearResena($texto: String!, $puntaje: Int!) {
  crearResena(texto: $texto, puntaje: $puntaje) {
    id
    autor
    texto
    puntaje
    creadaEn
  }
}
```

## 3. Criterios de Aceptación

- **CA-1:** **Dado** el módulo `src/public/js/graphql.js`, **Cuando** cualquier pantalla invoca `consultar(operacion, variables)`, **Entonces** envía `POST /graphql` con `Content-Type: application/json`, `credentials: 'same-origin'` y `{ query, variables }`, evalúa tanto errores HTTP como `body.errors` (incluso con HTTP `200`, lanzando `ErrorGraphQL` con `errors[0].message` y `extensions.code`), expone `subirImagenAdmin` para `POST /api/admin/imagenes`, y es el **único archivo** del sitio público que invoca `fetch` (`app.js` no usa `fetch` ni `/api/`).
- **CA-2:** **Dada** la portada `index.html` (`app.js`), **Cuando** lista o filtra el menú, **Entonces** envía la constante nombrada `query ListarProductosMenu($filtro: FiltroProductos)` con variables tipadas (`tipo`, `origen`, `texto`, cero interpolación) y **no solicita `gramosCafe`**.
- **CA-3:** **Dado** un carrito armado en el cliente, **Cuando** `mutation CrearPedido` devuelve un error en `body.errors` (incluso con HTTP `200`) o un error de red, **Entonces** `app.js` muestra `errors[0].message` en `#pedido-feedback` mediante `textContent` y **conserva intactos todos los productos del carrito** en memoria y en `localStorage`.
- **CA-4:** **Dado** un carrito válido con mesa (`1..10`) o para retirar en barra (`mesaId: null`), **Cuando** `mutation CrearPedido` responde con éxito desde `/graphql`, **Entonces** `app.js` muestra la confirmación con `#id`, estado `PENDIENTE`, total y mesa (o `"Barra"`) vía `textContent`, vacía el carrito y permite consultar el pedido con `query ConsultarPedido($id: ID!)`.
- **CA-5:** **Dada** la sección de reseñas de `index.html` (`app.js`), **Cuando** carga `query ListarResenas` y publica con `mutation CrearResena($texto: String!, $puntaje: Int!)`, **Entonces** delega en `consultar()` con variables tipadas, renderiza el contenido exclusivamente con `textContent` (sin ejecutar HTML/scripts) y ante error muestra `errors[0].message` con `textContent` sin vaciar el texto ingresado.
- **CA-6:** **Dados** `src/public/index.html`, `src/public/js/graphql.js` y `src/public/js/app.js`, **Cuando** se sirven por Express (`GET /`, `GET /js/graphql.js`, `GET /js/app.js`) y se audita su código, **Entonces** devuelven HTTP `200`, `index.html` usa `<script type="module" src="/js/app.js"></script>` sin scripts inline, y ningún archivo JS migrado utiliza `innerHTML`, `outerHTML` ni `document.write`.

## 4. Casos de Error Esperados en el Cliente

| Escenario | Comportamiento en `graphql.js` / `app.js` |
|---|---|
| HTTP `200` con `{ errors: [{ message, extensions: { code } }] }` | `consultar()` lanza `ErrorGraphQL` con `errors[0].message` y `code`; la UI muestra `err.message` con `textContent` y conserva el estado local (ej. carrito). |
| HTTP `4xx` / `5xx` (con o sin `body.errors`) | `consultar()` lanza `ErrorGraphQL` usando `errors[0].message` si existe o un mensaje genérico en castellano; la UI conserva el estado local. |
| Fallo de red (`fetch` rechazado) | `consultar()` propaga el error o lanza `ErrorGraphQL`; `app.js` muestra `"Error de conexión con el servidor."` con `textContent` y conserva el carrito. |
| Error en `subirImagenAdmin` (HTTP `400`/`401`/`403`) | Lanza `ErrorGraphQL` con `body.error` en castellano sin reflejar datos no confiables. |

## 5. Trazabilidad con el plan del equipo

| Criterio del plan (`docs/Planificacion.md`, rama 2.7) | Criterio de esta spec |
|---|---|
| `CA-1`: `graphql.js` con `consultar(operacion, variables)` (`POST /graphql`, `Content-Type: application/json`, evalúa HTTP y `body.errors` aun con HTTP 200) y único archivo con `fetch` + helper de subida para admin | CA-1 |
| `CA-2`: `index.html`/`app.js` usa `query ListarProductosMenu` con variables (cero interpolación) sin pedir `gramosCafe` | CA-2 |
| `CA-3`: ante `errors` en `mutation CrearPedido`, muestra `errors[0].message` con `textContent` y conserva intacto el carrito | CA-3 |
| Creación/seguimiento de pedido, reseñas GraphQL, cero `innerHTML`/`outerHTML`/`document.write` y CSP | CA-4, CA-5, CA-6 |
