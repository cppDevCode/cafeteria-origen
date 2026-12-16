# Especificación 011 — Seguir un pedido (`Query.pedido`)

## 1. Resumen

Funcionalidad 5 del TP Final. Expone el seguimiento público de un pedido por su identificador mediante `Query.pedido(id: ID!): Pedido` sobre `POST /graphql`, completando la lectura de `Pedido`, `Pedido.items`, `ItemPedido.subtotal` e `ItemPedido.producto`, y migrando a GraphQL los escenarios aplicables de `tests/pedidos.test.ts` (conservando intacto el archivo REST heredado hasta la rama `020`):

1. `Query.pedido(id)` es una consulta **pública** (no exige sesión: cualquier cliente puede consultar el estado y el detalle de su pedido con su `id`).
2. Si el `id` tiene formato válido pero no existe ningún pedido con ese identificador, devuelve `null` **sin errores** (nunca `NOT_FOUND` ni `INTERNAL_SERVER_ERROR`, siguiendo `AGENTS.md` §5).
3. Si el `id` es inválido (vacío, no numérico, `<= 0`, decimal, `> 2147483647` o contiene payloads SQLi/XSS), falla con `BAD_USER_INPUT` antes de consultar la base de datos y sin reflejar la entrada.
4. Reutiliza los *field resolvers* de `Pedido`, `ItemPedido` y `Mesa` introducidos en `010-crear-pedido` (`Pedido.estado`, `Pedido.total`, `Pedido.creadoEn` en ISO 8601, `Pedido.mesa`, `Pedido.items`, `ItemPedido.cantidad`, `ItemPedido.subtotal`, `ItemPedido.producto` devolviendo `ProductoConPrecio`), verificando explícitamente la selección mínima (si no se piden `mesa` ni `items`, no se ejecutan esas consultas) y la integridad histórica (productos desactivados posteriormente siguen resolviendo en `ItemPedido.producto`, y `subtotal` se calcula con el `precio_unitario` persistido en `pedido_items`).

### Reglas de dominio y seguridad

- **Validación estricta del `id`:** `esquemaIdPedido` (mismo patrón estricto de `008` y `010`: texto `/^[1-9][0-9]{0,9}$/` con `.refine((v) => Number(v) <= 2147483647)`), más validación en capas con tope `INT4` en `obtenerPedidoPorId(id)` en `src/services/pedidos.service.ts`.
- **Inyección SQL (Fallas #1–#4):** `obtenerPedidoPorId`, `obtenerMesaPorId` y `obtenerItemsPorPedido` usan exclusivamente marcadores posicionales `$1`.
- **Prevención de XSS (Fallas #5–#7):** ningún mensaje de error refleja el `id` enviado por el cliente.
- **Autorización por campo / Falla #30:** `Query.pedido` es pública, pero **no se implementa `Mesa.pedidos` en esta rama** (corresponde a `feat/018-falla-30-auth-campo`, donde Julieta protege `Mesa.pedidos` para `BARISTA`/`MOZO`/`ADMIN`). Así nunca se filtran pedidos de otros clientes de la misma mesa.
- **Convivencia con pedidos heredados de REST:** `Pedido.mesa` resuelve únicamente la FK `pedidos.mesa_id` (`null` si `mesa_id` es `NULL`, como en pedidos para retirar en barra). `Pedido.estado` traduce tanto estados canónicos (`pendiente`, `en_preparacion`, `listo`, `entregado`, `cancelado`) como heredados de REST (`abierto` → `PENDIENTE`, `preparando` → `EN_PREPARACION`).

### Migración de `tests/pedidos.test.ts` y límites con otras ramas

`tests/pedidos.test.ts` se conserva intacto (sigue pasando en `npm run test:rest`) hasta la eliminación de rutas REST en `020`. La cobertura equivalente en GraphQL se reparte respetando las responsabilidades de cada rama:

| Test en `tests/pedidos.test.ts` | Cobertura GraphQL | Rama responsable |
|---|---|---|
| `POST /api/pedidos calcula el total del pedido` (`2 × Espresso Pocillo Colombia + 1 × Muffin = 13980`) | `Mutation.crearPedido` + `Query.pedido(id)` | `010` + `011` *(migrado en 011)* |
| `el total es la suma de calcularPrecio() por cantidad` (`3 × Filtrado Taza grande Brasil = 20100`) | `Mutation.crearPedido` + `Query.pedido(id)` | `011` *(migrado en 011)* |
| `GET /api/pedidos/:id devuelve el pedido con sus items` (`1 × Espresso Taza grande Etiopía = 11140`, mesa `7`) | `Query.pedido(id)` | `011` *(migrado en 011)* |
| `GET /api/pedidos lista los pedidos de todas las mesas` | `Query.pedidos(mesaId, estado)` (roles `BARISTA`/`MOZO`/`ADMIN`) | `feat/015-cola-de-la-barra-api` *(Julieta)* |
| `el estado de un pedido se puede actualizar` | `Mutation.cambiarEstadoPedido(id, estado)` (`BARISTA`/`ADMIN`) | `feat/015-cola-de-la-barra-api` *(Julieta)* |

| Otro tema relacionado | Rama responsable |
|---|---|
| `Mesa.pedidos` con verificación de rol (Falla #30) | `feat/018-falla-30-auth-campo` |
| `DataLoader` para `Pedido.mesa`, `Pedido.items` e `ItemPedido.producto` (sin N+1) | `feat/003-dataloader-sin-n-mas-1` |
| Eliminación de `src/routes/pedidos.routes.ts` y limpieza REST | `feat/020-falla-32-tamano-y-limpieza-rest` |

## 2. Contrato SDL (`src/graphql/schema.graphql`)

El contrato ya existe desde `001-endpoint-unico-graphql`. **Esta especificación no modifica el SDL**; lo cita como referencia:

```graphql
type ItemPedido {
  producto: Producto!
  cantidad: Int!
  subtotal: Int!
}

type Mesa {
  id: ID!
  numero: Int!
  pedidos(estado: EstadoPedido): [Pedido!]!
}

type Pedido {
  id: ID!
  mesa: Mesa
  estado: EstadoPedido!
  items: [ItemPedido!]!
  total: Int!
  creadoEn: String!
}

type Query {
  pedido(id: ID!): Pedido
}
```

Los `mappers` en `codegen.ts` (`Producto`, `Pedido`, `Mesa`, `ItemPedido`) ya quedaron configurados en `009` y `010`; no requieren cambios.

## 3. Criterios de Aceptación

- **CA-1:** **Dado** un pedido existente asociado a una mesa (creado con `crearPedido`), **Cuando** un cliente **no autenticado** ejecuta `query ConsultarPedido($id: ID!)`, **Entonces** recibe `id`, `estado`, `total`, `creadoEn` (en formato ISO 8601), `mesa { id numero }` e `items { cantidad subtotal producto { id nombre precio } }`, donde cada `subtotal` equivale a `precio_unitario × cantidad`.
- **CA-2:** **Dado** un pedido existente para retirar en barra (`mesaId: null`), **Cuando** un cliente no autenticado ejecuta `query ConsultarPedido($id: ID!)`, **Entonces** recibe el pedido con `mesa: null`, `estado: PENDIENTE`, `total`, `creadoEn` ISO 8601 y sus `items` con `subtotal` y `producto { nombre }`.
- **CA-3:** **Dado** un `id` entero positivo válido que no corresponde a ningún pedido en la base (ej. `"2147483647"` o `"999999"`), **Cuando** se ejecuta `query ConsultarPedido($id: ID!)`, **Entonces** devuelve `data.pedido: null` sin errores (nunca `NOT_FOUND` ni `INTERNAL_SERVER_ERROR`).
- **CA-4:** **Dado** un `id` inválido o fuera del rango `INT4` (`""`, `"abc"`, `"0"`, `"-1"`, `"1.5"`, `"2147483648"`, `"9999999999"`, `"1; DROP TABLE pedidos"`, `"<script>alert(1)</script>"`), **Cuando** se ejecuta `pedido(id)`, **Entonces** falla con `extensions.code: "BAD_USER_INPUT"`, mensaje `"El identificador del pedido no es válido."` sin reflejar la entrada y **sin ejecutar ninguna consulta SQL**.
- **CA-5:** **Dado** un pedido existente cuyo producto fue desactivado posteriormente (`activo = false`) o cuyo estado en la base corresponde a distintos valores del ciclo (`en_preparacion`, `listo`, `entregado`, `cancelado`, o heredados `abierto`/`preparando`), **Cuando** se consulta `pedido(id)`, **Entonces** `ItemPedido.producto` sigue resolviendo el producto sin error, `ItemPedido.subtotal` calcula `precio_unitario × cantidad` con el precio persistido y `Pedido.estado` traduce al enum `EstadoPedido` correspondiente.
- **CA-6:** **Dado** los escenarios de creación y consulta migrados desde `tests/pedidos.test.ts` (`2 × Espresso Pocillo Colombia + 1 × Muffin = 13980` en mesa `3`, `3 × Filtrado Taza grande Brasil = 20100` en mesa `1`, `1 × Espresso Taza grande Etiopía = 11140` en mesa `7`), **Cuando** se crean por `crearPedido` y se consultan por `pedido(id)`, **Entonces** los totales, subtotales, cantidades, mesas e ítems coinciden exactamente con `calcularPrecio() × cantidad`.
- **CA-7:** **Dado** un usuario **anónimo** (sin cookie `sid`), **Cuando** envía `query ConsultarPedido($id: ID!)` por `POST /graphql` con `Content-Type: application/json`, **Entonces** responde HTTP 200 con los campos pedidos; si la consulta no solicita `mesa` ni `items`, esos *field resolvers* no consultan las tablas `mesas` ni `pedido_items`; y las consultas SQL en `obtenerPedidoPorId` y `obtenerItemsPorPedido` usan exclusivamente parámetros `$1`.

## 4. Casos de Error Esperados

| Escenario | `extensions.code` | Mensaje en castellano |
|---|---|---|
| `pedido(id)` con `id` no entero positivo, vacío o mayor a `2147483647` | `BAD_USER_INPUT` | `"El identificador del pedido no es válido."` |
| `pedido(id)` con `id` válido pero inexistente en `pedidos` | *(sin error, devuelve `null`)* | — |
| Falla inesperada de base de datos | `INTERNAL_SERVER_ERROR` | `"Ocurrió un error interno."` |

`UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND` y `TOO_MANY_REQUESTS` no aplican a `Query.pedido(id)`: es una consulta pública que devuelve `null` ante un recurso inexistente (`AGENTS.md` §5).

## 5. Trazabilidad con el plan del equipo

| Criterio del plan (`docs/Planificacion.md`, rama 2.4) | Criterio de esta spec |
|---|---|
| `CA-1`: cliente no autenticado ejecuta `query ConsultarPedido($id: ID!)` y recibe `id`, `estado`, `total`, `creadoEn` (ISO 8601), `mesa` e `items { cantidad subtotal producto { nombre } }` | CA-1, CA-2, CA-7 |
| `CA-2`: `id` inexistente → `Query.pedido` devuelve `null` | CA-3 |
| Borde: `id` inválido / overflow `INT4` / SQLi / XSS → `BAD_USER_INPUT` sin reflejar entrada | CA-4 |
| Verificación de `Pedido.items`, `ItemPedido.subtotal`, `ItemPedido.producto` (incluso inactivo) y traducción de estados | CA-5, CA-7 |
| Migración de `tests/pedidos.test.ts` a GraphQL (sin borrar el REST) | CA-6 |
