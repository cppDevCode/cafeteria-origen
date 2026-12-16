# Especificación 003 — DataLoader sin Consultas N+1 (Funcionalidad 10)

## 1. Contexto y Objetivo

Esta especificación aborda la **Funcionalidad 10 — Optimización relacional con `DataLoader` sin consultas N+1** en **Ola 3** sobre la API GraphQL de Cafetería Origen.

Actualmente, los field resolvers de `Pedido` e `ItemPedido` en `src/graphql/resolvers/pedido.resolvers.ts` resuelven cada relación mediante consultas SQL individuales por registro (`obtenerMesaPorId(pedido.mesa_id)`, `obtenerItemsPorPedido(pedido.id)` y `obtener(item.producto_id)`). Para una consulta de `20` pedidos donde cada pedido tiene mesa asignada e ítems con sus productos, la API ejecuta `1` consulta de listado más hasta `20` consultas de mesas, `20` consultas de ítems y `M` consultas de productos — un volumen proporcional a `N` (superando con facilidad las `80` sentencias SQL para `20` pedidos con múltiples ítems).

Sus objetivos son:

1. Implementar funciones batch 100% parametrizadas con `= ANY($1)` en `src/services/catalogo.service.ts` (`obtenerProductosPorIds`) y `src/services/pedidos.service.ts` (`obtenerMesasPorIds`, `obtenerItemsPorPedidoIds`, `obtenerPedidosPorMesaIds`), respetando el cálculo de precios exclusivo vía `calcularPrecio()` y conservando intactas las funciones individuales existentes.
2. Instanciar en `src/graphql/loaders.ts` (`crearLoaders()`) cuatro instancias frescas de `DataLoader` (`dataloader@2.2.3`) por petición HTTP (`productoPorId`, `mesaPorId`, `itemsPorPedidoId`, `pedidosPorMesaId`), conectadas al contexto `crearContexto(req, res)` en `src/graphql/contexto.ts`, garantizando que nunca se comparta caché entre peticiones o usuarios distintos.
3. Cablear `Pedido.mesa`, `Pedido.items` e `ItemPedido.producto` en `src/graphql/resolvers/pedido.resolvers.ts` para consumir `context.loaders`, reduciendo el total de consultas SQL para `20` pedidos con múltiples ítems, productos y mesas a un **número constante `<= 4` de sentencias SQL** (`1` de pedidos + `1` batch de mesas + `1` batch de ítems + `1` batch de productos; `<= 3` si todos los pedidos son para barra con `mesa_id = null`).

### Dependencias y alcance con otras ramas

| Tema / Dependencia | Estado / Rama responsable |
|---|---|
| `loaders.ts` base, `contexto.ts`, `dataloader@2.2.3`, `formatearErrorGraphQL` | Ya integrada en `develop` (`001-endpoint-unico-graphql`) |
| `catalogo.service.ts`, `calcularPrecio()`, `Producto` | Ya integradas en `develop` (`008`, `009`) |
| Tabla `mesas`, `Pedido.mesa`, `Pedido.items`, `ItemPedido.producto`, `crearPedido` | Ya integradas en `develop` (`010`, `011`) |
| Límites AST `limiteDeProfundidad(6)` y `limiteDeCosto(1000)` | Ya integradas en `develop` (`012`, `013`) — una consulta completa de `20` pedidos tiene profundidad `4 <= 6`, costo estático `475 <= 1000` y `0 <= 5` alias |
| `Query.pedidos` y `listarPedidos` parametrizado | Ya integrada en `develop` (`015-cola-de-la-barra-api`) |
| `obtenerPedidosPorMesaIds` + loader `pedidosPorMesaId` (preparado sin exponer campo) | `feat/003-dataloader-sin-n-mas-1` *(esta rama)* |
| Exposición de `Mesa.pedidos` y autorización de rol (`BARISTA`/`MOZO`/`ADMIN`, Falla #30) | `feat/018-falla-30-auth-campo` *(Julieta)* — en `003` **no** se modifica `src/graphql/resolvers/mesa.resolvers.ts` para no abrir la Falla #30 ni generar conflictos |

### Nota sobre compatibilidad con `pg-mem` 3.0.14 en entorno de test

En pruebas sin Docker (`NODE_ENV === 'test' && USE_REAL_DB !== 'true'`), `pg-mem@3.0.14` falla al ejecutar `WHERE id = ANY($1)` (`cannot cast type text to integer`) y devuelve resultados vacíos ante `WHERE id = ANY($1::int[])`. Para mantener SQL PostgreSQL estándar en los servicios y sin contaminar la capa de negocio ni el entorno productivo:

- Todos los servicios escriben exclusivamente SQL PostgreSQL nativo y parametrizado (`WHERE columna = ANY($1)`), verificable directamente mediante espías sobre `db.query`.
- Únicamente dentro del adaptador en memoria de `src/db.ts` (`poolMemoria.query` en test sin Docker), una función pura traduce `= ANY($N)` a `IN ($a, $b, ...)` parametrizado (o `IN (NULL)` cuando el arreglo está vacío) sin interpolación alguna de valores ni modificación del pool real de PostgreSQL.

---

## 2. Referencia al Contrato SDL (`src/graphql/schema.graphql`)

Esta unidad **no** agrega ni modifica tipos, campos, argumentos ni operaciones en `src/graphql/schema.graphql`. Optimiza la resolución de las relaciones del contrato ya vigente:

```graphql
type Producto {
  id: ID!
  tipo: TipoProducto!
  nombre: String!
  tamanio: String
  gramosCafe: Int
  variedad: Variedad
  precio: Int!
}

type ItemPedido {
  producto: Producto!
  cantidad: Int!
  subtotal: Int!
}

type Mesa {
  id: ID!
  numero: Int!
  pedidos(estado: EstadoPedido, limit: Int): [Pedido!]!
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
  pedidos(mesaId: Int, estado: EstadoPedido, limit: Int): [Pedido!]!
}
```

*(Nota: `Mesa.pedidos` existe en el SDL desde `013`, pero su field resolver permanece sin implementar hasta `018-falla-30-auth-campo`.)*

---

## 3. Criterios de Aceptación (Dado / Cuando / Entonces)

- **CA-1 (Número constante `<= 4` de consultas SQL para 20 pedidos con relaciones — Sin N+1):**  
  **Dado** una base con `20` pedidos con múltiples ítems, productos variados y mesas asignadas (incluyendo opcionalmente pedidos para barra con `mesa_id = null`),  
  **Cuando** un usuario autenticado con rol `BARISTA` o `ADMIN` ejecuta `pedidos { id estado total mesa { numero } items { cantidad subtotal producto { nombre precio } } }`,  
  **Entonces** la respuesta devuelve los `20` pedidos completos con sus datos exactos (totales, subtotales y precios calculados por `calcularPrecio()`), y el número total de consultas SQL registradas sobre `db.query` durante la petición es constante (**`<= 4` sentencias**, resolviendo mesas, ítems y productos por lotes con `= ANY($1)`) y nunca proporcional a los `20` pedidos (`<= 3` sentencias si todos los pedidos son para barra).

- **CA-2 (Aislamiento estricto de caché entre peticiones GraphQL independientes):**  
  **Dadas** dos peticiones GraphQL independientes (tanto mediante `crearContexto(req, res)` / `server.executeOperation` como mediante dos `POST /graphql` consecutivos con `supertest`),  
  **Cuando** ambas resuelven las mismas entidades (`producto`, `mesa`, `items`),  
  **Entonces** cada petición instancia `DataLoader` frescos, nunca comparten caché entre peticiones distintas, ambas ejecutan sus consultas a base de datos de manera independiente y la segunda petición refleja inmediatamente cambios persistidos en la base entre ambas solicitudes.

- **CA-3 (Contrato de funciones batch parametrizadas y alineación/agrupación en `loaders.ts`):**  
  **Dadas** listas de IDs con elementos repetidos, desordenados, inexistentes o vacíos pasadas a `obtenerProductosPorIds`, `obtenerMesasPorIds`, `obtenerItemsPorPedidoIds`, `obtenerPedidosPorMesaIds` y a los cuatro cargadores de `crearLoaders()` (`productoPorId`, `mesaPorId`, `itemsPorPedidoId`, `pedidosPorMesaId`),  
  **Cuando** se resuelven,  
  **Entonces**:
  1. devuelven resultados en el **mismo orden y longitud** que las claves solicitadas (`null` para claves 1:1 inexistentes; `[]` para claves 1:N sin hijos),
  2. calculan `ProductoConPrecio.precio` exclusivamente mediante `calcularPrecio()` e incluyen productos desactivados (`activo = false`) para no romper pedidos históricos,
  3. ante una lista vacía no ejecutan ninguna consulta SQL (`0` llamadas a `db.query`), y
  4. toda sentencia SQL utiliza únicamente marcadores parametrizados (`= ANY($1)`) sin interpolación `${...}`.

- **CA-4 (Deduplicación y agrupación dentro de una misma petición GraphQL):**  
  **Dada** una única petición GraphQL donde múltiples pedidos comparten una misma mesa y múltiples ítems referencian los mismos productos,  
  **Cuando** se resuelven `Pedido.mesa`, `Pedido.items` e `ItemPedido.producto`,  
  **Entonces** `DataLoader` agrupa las llamadas del mismo tick y deduplica las claves, ejecutando una única consulta batch por tipo de entidad y enviando cada identificador una sola vez en `$1`.

- **CA-5 (Compatibilidad integral con calidad, seguridad y límites AST):**  
  **Dada** la configuración del proyecto en Ola 3,  
  **Cuando** se ejecutan `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad` y `npm run check:security`,  
  **Entonces** todas las suites pasan en verde con cero ocurrencias de `any`, la consulta completa de `20` pedidos respeta `limiteDeProfundidad(6)` y `limiteDeCosto(1000)`, se conservan los `37/37` controles críticos de `check:security`, permanecen intactas las funciones individuales usadas por tests anteriores y `Mesa.pedidos` continúa reservado para `018`.

---

## 4. Casos de Error y Bordes Esperados

| Escenario | Comportamiento / `extensions.code` | Mensaje / Detalle esperado |
|---|---|---|
| `Query.pedidos` sin sesión activa | `UNAUTHENTICATED` | Rechazado por `exigirRol` antes de consultar pedidos o loaders |
| `Query.pedidos` con rol `CLIENTE` | `FORBIDDEN` | Rechazado por `exigirRol` antes de consultar pedidos o loaders |
| `ItemPedido.producto` apunta a un producto inexistente físicamente en la tabla | `INTERNAL_SERVER_ERROR` | Error capturado por `formatearErrorGraphQL` con mensaje genérico `"Ocurrió un error interno."` sin filtrar `stacktrace` |
| Pedido histórico cuyo producto fue desactivado (`activo = false`) | Resuelve normalmente | `obtenerProductosPorIds` no filtra `activo = true`, preservando el historial |
| Pedido para retirar en barra (`mesa_id = null`) | `mesa: null` | `Pedido.mesa` devuelve `null` sin invocar `mesaPorId.load` ni consultar `mesas` |
| Listas de IDs vacías en funciones batch | Devuelve `[]` | `0` consultas SQL ejecutadas sobre `db.query` |
