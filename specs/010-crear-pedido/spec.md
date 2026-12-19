# Especificación 010 — Crear pedido (`Mutation.crearPedido`)

## 1. Resumen

Funcionalidad 4 del TP Final. Expone la creación de pedidos de Cafetería Origen por `POST /graphql` mediante `Mutation.crearPedido(input: NuevoPedidoInput!): Pedido!`, incorporando la entidad `mesas` (mesas 1 a 10 sembradas en la base) y reutilizando el dominio del TP4 (`src/services/pedidos.service.ts` y `calcularPrecio()` de `src/catalogo.ts`):

1. `Mutation.crearPedido(input)` es una mutación **pública** (no exige sesión: los clientes pueden pedir desde la mesa o para retirar en barra).
2. Recibe un `mesaId` opcional (`Int`): si se envía, verifica que la mesa exista en la tabla `mesas`; si se omite o es `null`, el pedido se crea para retirar en barra (`mesa: null`).
3. Recibe entre **1 y 20 ítems** (`items: [ItemPedidoInput!]!`), cada uno con `productoId` (`ID!`) y `cantidad` entera entre **1 y 20**.
4. Verifica que todos los productos existan y estén **activos** (`activo = true`), calcula cada precio unitario **exclusivamente** con `calcularPrecio()` y persiste el pedido en estado inicial `PENDIENTE` (`'pendiente'` en base) junto con sus `pedido_items`.
5. Resuelve los campos del tipo `Pedido` (`id`, `estado`, `total`, `creadoEn`, `mesa`, `items`), de `Mesa` (`id`, `numero`) y de `ItemPedido` (`cantidad`, `subtotal`, `producto`) mediante *field resolvers* delgados apoyados en `mappers` de GraphQL Codegen (sin `any`).

### Reglas de dominio y seguridad

- **Precio único (`AGENTS.md` §2.1):** ni el resolver ni el cliente envían ni recalculan precios; `precio_unitario` y `total` salen únicamente de `calcularPrecio(producto)`.
- **Validación estricta de entradas (Falla #9 del TP4):** se validan tipo, formato y rango con `zod` antes de consultar o modificar la base (`mesaId` entero en `1..2147483647` si se informa; `items` de longitud `1..20`; `productoId` entero positivo en texto `<= 2147483647`; `cantidad` entera en `1..20`). El esquema `zod` es estricto (`.strict()`) para rechazar campos inesperados.
- **Sin escrituras parciales:** si la mesa no existe o algún producto de la lista no existe o está inactivo, la operación falla con `BAD_USER_INPUT` **antes** de ejecutar cualquier `INSERT` en `pedidos` o `pedido_items`.
- **Inyección SQL (Fallas #1–#4):** toda consulta en `src/services/pedidos.service.ts` usa exclusivamente marcadores posicionales (`$1, $2, ...`).
- **Prevención de XSS (Fallas #5–#7):** ningún mensaje de error refleja los valores enviados por el cliente.
- **Transporte seguro (Falla #8 + Funcionalidad 1):** las mutaciones sólo operan sobre `POST /graphql` con `Content-Type: application/json`; cualquier intento por `GET` es rechazado.
- **Compatibilidad con el resto del proyecto:** la tabla `pedidos` agrega `mesa_id INTEGER REFERENCES mesas(id)` manteniendo la columna heredada `mesa TEXT` y el servicio REST (`crear`, `listar`, `obtenerConItems`, `cambiarEstado`) intactos para que `tests/pedidos.test.ts`, `tests/seguridad.test.ts` y `017-administracion` sigan en verde hasta la limpieza REST de la rama `020`.

### Alcance y límites con otras ramas

| Tema | Rama responsable |
|---|---|
| `Mutation.crearPedido`, tabla `mesas` + carga inicial 1..10, columna `pedidos.mesa_id`, `mappers` de `Pedido`/`Mesa`/`ItemPedido` y *field resolvers* necesarios para devolver el `Pedido` creado (`Pedido.*`, `Mesa.id`, `Mesa.numero`, `ItemPedido.*`) | `feat/010-crear-pedido` *(esta rama)* |
| `Query.pedido(id)` (seguimiento público por ID) y migración completa de `tests/pedidos.test.ts` a GraphQL | `feat/011-seguir-un-pedido` |
| `Query.pedidos(mesaId, estado)` y `Mutation.cambiarEstadoPedido(id, estado)` (máquina de estados de la barra) | `feat/015-cola-de-la-barra-api` |
| `Mesa.pedidos` y su autorización por campo para roles `BARISTA`/`MOZO`/`ADMIN` (Falla #30) — **no se implementa en 010** para no exponer pedidos ajenos ni pisar la 018 | `feat/018-falla-30-auth-campo` |
| Carga por lotes con `DataLoader` para `Pedido.mesa`, `Pedido.items` e `ItemPedido.producto` (sin N+1) | `feat/003-dataloader-sin-n-mas-1` |
| Eliminación de rutas REST heredadas (`POST /api/pedidos`, etc.) | `feat/020-falla-32-tamano-y-limpieza-rest` |

## 2. Contrato SDL (`src/graphql/schema.graphql`)

El contrato ya existe desde `001-endpoint-unico-graphql`. **Esta especificación no modifica el SDL**; lo cita como referencia:

```graphql
enum EstadoPedido {
  PENDIENTE
  EN_PREPARACION
  LISTO
  ENTREGADO
  CANCELADO
}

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

input ItemPedidoInput {
  productoId: ID!
  cantidad: Int!
}

input NuevoPedidoInput {
  mesaId: Int
  items: [ItemPedidoInput!]!
}

type Mutation {
  crearPedido(input: NuevoPedidoInput!): Pedido!
}
```

Cambios de infraestructura y persistencia (sin alterar el SDL):
- `docker/initdb/01-esquema.sql`: alta de tabla `mesas (id SERIAL PRIMARY KEY, numero INTEGER NOT NULL UNIQUE)`, columna nullable `mesa_id INTEGER REFERENCES mesas(id)` en `pedidos` e índice `idx_pedidos_mesa_id`.
- `src/inicializar.ts`: carga inicial idempotente de las mesas numeradas `1` a `10` (`ON CONFLICT (numero) DO NOTHING`).
- `codegen.ts`: incorporación de `mappers` para `Pedido`, `Mesa` e `ItemPedido` apuntando a los tipos de dominio en `src/tipos.ts`, y regeneración de `src/graphql/generated/types.ts`.

## 3. Criterios de Aceptación

- **CA-1:** **Dado** las mesas `1` a `10` y el catálogo activo sembrados (`"Espresso Mediano Colombia"` = `7360`, `"Muffin de chocolate"` = `2500`), **Cuando** se ejecuta `mutation CrearPedido` con `mesaId: 4` y dos ítems (`2 × Espresso Mediano Colombia` y `1 × Muffin de chocolate`), **Entonces** crea el pedido en estado `PENDIENTE`, calcula `total: 17220` usando exclusivamente `calcularPrecio()`, devuelve `mesa { id numero }` con `numero: 4`, `creadoEn` en formato ISO 8601 y sus `items` con `cantidad`, `subtotal` (`14720` y `2500`) y `producto { id nombre precio }`.
- **CA-2:** **Dado** un `NuevoPedidoInput` válido sin `mesaId` (`null` u omitido), **Cuando** se ejecuta `crearPedido`, **Entonces** crea el pedido en estado `PENDIENTE` para retirar en barra con `mesa: null` (`mesa_id = NULL` en base) y `total` calculado por `calcularPrecio()`.
- **CA-3:** **Dado** un `NuevoPedidoInput` con lista de ítems vacía (`[]`) o con más de `20` ítems (ej. `21` ítems), **Cuando** se ejecuta `crearPedido`, **Entonces** falla con `extensions.code: "BAD_USER_INPUT"` y mensaje en castellano sin reflejar la entrada ni insertar registros en la base.
- **CA-4:** **Dado** un `NuevoPedidoInput` con un ítem cuya `cantidad` está fuera del rango entero `1..20` (`0`, negativa como `-2`, `21` o decimal `1.5`), **Cuando** se ejecuta `crearPedido`, **Entonces** falla con `extensions.code: "BAD_USER_INPUT"` y mensaje en castellano sin reflejar la entrada ni insertar registros en la base.
- **CA-5:** **Dado** un `NuevoPedidoInput` con `mesaId` inválido (`0`, `-1`, decimal o `> 2147483647`) o `productoId` con formato inválido (`""`, `"abc"`, `"0"`, `"-3"`, `"1.5"`, `"2147483648"`, `"1; DROP TABLE pedidos"`), **Cuando** se ejecuta `crearPedido`, **Entonces** falla con `extensions.code: "BAD_USER_INPUT"`, mensaje en castellano que **no refleja** el valor recibido y no ejecuta consultas SQL de inserción.
- **CA-6:** **Dado** un `NuevoPedidoInput` con un `mesaId` entero positivo inexistente en la tabla `mesas` (ej. `999`), **Cuando** se ejecuta `crearPedido`, **Entonces** falla con `extensions.code: "BAD_USER_INPUT"` (`"La mesa indicada no existe."`) y no inserta filas en `pedidos` ni `pedido_items`.
- **CA-7:** **Dado** un `NuevoPedidoInput` donde algún `productoId` no existe en la base (ej. `"999999"`) o corresponde a un producto inactivo (`activo = false`), incluso acompañado de otro ítem válido, **Cuando** se ejecuta `crearPedido`, **Entonces** falla con `extensions.code: "BAD_USER_INPUT"` (`"Uno de los productos indicados no existe o no está disponible."`) y no deja escrituras parciales en `pedidos` ni `pedido_items`.
- **CA-8:** **Dado** un usuario **anónimo** (sin cookie `sid`), **Cuando** ejecuta `mutation CrearPedido` mediante `POST /graphql` con `Content-Type: application/json`, **Entonces** responde HTTP 200 con el pedido creado; y cuando intenta ejecutar la misma mutación por `GET /graphql`, el servidor la rechaza sin crear ningún pedido.
- **CA-9:** **Dado** el proceso de inicialización `inicializarBase()` ejecutado una o más veces, **Cuando** se consulta la tabla `mesas`, **Entonces** existen exactamente las mesas `1` a `10` sin duplicados; y las operaciones SQL de creación y lectura de pedidos/mesas usan únicamente parámetros posicionales (`$1, $2...`) manteniendo intacta la compatibilidad con el servicio REST heredado.

## 4. Casos de Error Esperados

| Escenario | `extensions.code` | Mensaje en castellano |
|---|---|---|
| `input.mesaId` no entero, `<= 0` o mayor a `2147483647` | `BAD_USER_INPUT` | `"El identificador de la mesa debe ser un entero positivo."` |
| `input.items` vacío (`0` ítems) o con más de `20` ítems | `BAD_USER_INPUT` | `"El pedido debe incluir entre 1 y 20 ítems."` |
| `item.productoId` no es entero positivo o supera `2147483647` | `BAD_USER_INPUT` | `"El identificador del producto no es válido."` |
| `item.cantidad` no entero, `<= 0` o mayor a `20` | `BAD_USER_INPUT` | `"La cantidad de cada ítem debe ser un entero entre 1 y 20."` |
| `input.mesaId` válido en formato pero inexistente en `mesas` | `BAD_USER_INPUT` | `"La mesa indicada no existe."` |
| `item.productoId` inexistente en `productos` o con `activo = false` | `BAD_USER_INPUT` | `"Uno de los productos indicados no existe o no está disponible."` |
| Propiedad inesperada en `NuevoPedidoInput` o `ItemPedidoInput` | `BAD_USER_INPUT` | `"Los datos del pedido no son válidos."` |
| Intento de ejecutar `crearPedido` por `GET /graphql` | *(rechazado por Apollo Server antes de ejecutar resolvers — HTTP 405)* | — |
| Falla inesperada de base de datos | `INTERNAL_SERVER_ERROR` | `"Ocurrió un error interno."` |

`UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND` y `TOO_MANY_REQUESTS` no aplican a `crearPedido`: es una mutación pública de creación y las referencias inexistentes (`mesaId`, `productoId`) corresponden a `BAD_USER_INPUT` según `AGENTS.md` §5 y `docs/Planificacion.md`.

## 5. Trazabilidad con el plan del equipo

| Criterio del plan (`docs/Planificacion.md`, rama 2.3) | Criterio de esta spec |
|---|---|
| `CA-1`: `NuevoPedidoInput` válido (`mesaId: 4`, 2 expresos medianos Colombia + 1 muffin) → `PENDIENTE`, `total: 17220` vía `calcularPrecio()` | CA-1 |
| `CA-2`: sin `mesaId` (`null`) → pedido para retirar en barra (`mesa: null`) | CA-2 |
| `CA-3`: ítems vacíos, `> 20` ítems, o `cantidad` fuera de `1..20` (`0`, negativa, `21`, decimal) → `BAD_USER_INPUT` en castellano (Falla #9) | CA-3, CA-4 |
| `CA-4`: `mesaId` o `productoId` inexistente → `BAD_USER_INPUT` | CA-6, CA-7 |
| Borde: `mesaId`/`productoId` fuera de rango o malformados, productos inactivos, sin reflejar entrada, sin escrituras parciales | CA-5, CA-7 |
| Mutación pública por `POST /graphql` (y rechazo por `GET`) | CA-8 |
| Tabla `mesas` + carga inicial 1..10 idempotente + compatibilidad REST y SQL parametrizado | CA-9 |
