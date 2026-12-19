# Especificación 018 — Falla #30: Autorización por Campo (`Mesa.pedidos`) y Compatibilidad `limit` (`013` + `015`)

## 1. Contexto y Objetivo

Esta especificación define la mitigación de la **Falla #30 — Autorización por campo ausente** en la API GraphQL (`POST /graphql`) de **Cafetería Origen** (rama de trabajo: `feat/018-falla-30-auth-campo`, rama base: `develop`), junto con la resolución de la compatibilidad pendiente entre la rama `013` (Falla #28 — argumento `limit: Int`) y la rama `015` (`Query.pedidos` y `listarPedidos`).

En una API GraphQL, proteger únicamente la query raíz (`Query.pedidos`) no alcanza si un campo relacional sensible es alcanzable atravesando el grafo desde una operación pública. En Cafetería Origen, `Query.pedido(id)` y `Mutation.crearPedido(input)` son públicas y devuelven `Pedido`, que expone `mesa: Mesa`, y `Mesa` expone `pedidos(estado, limit): [Pedido!]!`. Sin verificación de rol explícita dentro del *field resolver* `Mesa.pedidos`, un cliente anónimo o con rol `CLIENTE` que conozca o cree un pedido de una mesa podría pivotear mediante `pedido(id: "1") { mesa { pedidos { id total } } }` para leer pedidos ajenos de esa mesa.

Sus objetivos son:

1. Implementar el *field resolver* `Mesa.pedidos(estado, limit)` en `src/graphql/resolvers/mesa.resolvers.ts` respetando estrictamente el orden **`exigirRol(context, ['barista', 'mozo', 'admin'])` → validación `zod` → servicio (`listarPedidos`)**, bloqueando a usuarios anónimos con `UNAUTHENTICATED` y a `CLIENTE` con `FORBIDDEN` antes de validar argumentos o consultar la base de datos.
2. Fijar el comportamiento exacto de **respuesta parcial** de GraphQL al fallar `Mesa.pedidos`: como `Pedido.mesa` es nullable (`Mesa`) y `Mesa.pedidos` no acepta `null` (`[Pedido!]!`), el resto del pedido consultado (que es público) permanece visible en `data.pedido`, `data.pedido.mesa` se resuelve como `null`, el error se informa en `errors` con `path: ["pedido", "mesa", "pedidos"]` (o `["crearPedido", "mesa", "pedidos"]`) y ningún dato (`id`, `total`, etc.) de otros pedidos de la mesa llega al cliente.
3. Reutilizar `listarPedidos` de `src/services/pedidos.service.ts` pasando `mesaId: mesa.id`, `estado` y `limit` validado con `esquemaLimiteListado` (`1..100`, defecto `LIMITE_LISTADO_DEFECTO = 50`), sin duplicar consultas SQL ni generar consultas de más.
4. Resolver la **compatibilidad `013` + `015`** en `src/services/pedidos.service.ts` y `src/graphql/resolvers/pedido.resolvers.ts`, para que `Query.pedidos(mesaId, estado, limit)` acepte, valide y aplique `limit` con el mismo criterio usado por la `013` en `resenas` y `usuarios`, sin modificar los tests existentes de la `015`.
5. Documentar el relevamiento completo de los campos relacionales alcanzables desde operaciones públicas del esquema, confirmando que `Mesa.pedidos` es el único campo relacional sensible.
6. Integrar la pirámide de tests en `tests/graphql/018-falla-30-auth-campo.{unit,resolver,http}.test.ts` de modo que ingresen automáticamente a `npm run test:seguridad` por el patrón `tests/graphql/**/*falla-*.test.ts`.

### Trazabilidad con el contrato del equipo (Rama 3.4)

| Requisito del contrato del equipo / decisiones | Criterios de esta spec |
|---|---|
| `CA-1` (contrato): desde `pedido(id)` pública, anónimo o `CLIENTE` que anida `pedido(id: "1") { mesa { pedidos { id total } } }` queda bloqueado en `Mesa.pedidos` con `UNAUTHENTICATED` / `FORBIDDEN` sin filtrar otros pedidos de la mesa | `CA-1` |
| `CA-2` (contrato): `BARISTA`, `MOZO` o `ADMIN` que ejecuta `pedido(id: "1") { mesa { pedidos { id } } }` resuelve `Mesa.pedidos` normalmente | `CA-2` |
| Argumentos `estado` y `limit` de `Mesa.pedidos`, validación Zod y respuesta parcial `mesa: null` | `CA-3` |
| Pedido para retirar en barra (`mesa: null`) y consultas que no seleccionan `Mesa.pedidos` (cero consultas de más) | `CA-4` |
| Compatibilidad `013` + `015`: `Query.pedidos` y `listarPedidos` aceptan, validan y aplican `limit` | `CA-5` |
| Interacción con la regla de costo de la `013` (`limiteDeCosto(1000)`) | `CA-6` |

---

## 2. Referencia al Contrato SDL (`src/graphql/schema.graphql`)

El contrato SDL **ya existe** en `src/graphql/schema.graphql` (actualizado por la rama `013` con `limit: Int`). **Esta especificación lo cita únicamente como referencia y NO lo modifica:**

```graphql
enum EstadoPedido {
  PENDIENTE
  EN_PREPARACION
  LISTO
  ENTREGADO
  CANCELADO
}

enum Rol {
  ADMIN
  BARISTA
  MOZO
  CLIENTE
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

type Mutation {
  crearPedido(input: NuevoPedidoInput!): Pedido!
}
```

Los tipos generados en `src/graphql/generated/types.ts` (`MesaPedidosArgs` y `QueryPedidosArgs`) ya reflejan exactamente estas firmas.

---

## 3. Reglas de Dominio, Seguridad y Relevamiento

### 3.1 Autorización por campo en `Mesa.pedidos`, orden de chequeos y respuesta parcial
- **Orden estricto dentro del *field resolver* `Mesa.pedidos`:**
  1. `exigirRol(context, ['barista', 'mozo', 'admin'])` → lanza `errorNoAutenticado()` (`UNAUTHENTICATED`: `"Necesitás iniciar sesión para realizar esta operación."`) si `context.usuario === null`, o `errorProhibido()` (`FORBIDDEN`: `"No tenés permisos para realizar esta operación."`) si el rol es `cliente`.
  2. `validarConZod(esquemaFiltroPedidosDeMesa, args)` → valida `estado` (opcional/nullable contra `esquemaEstadoPedido`) y `limit` (opcional/nullable contra `esquemaLimiteListado`: entero `1..100`, mensaje `"El límite de resultados debe ser un entero entre 1 y 100."`), rechazando claves desconocidas con `.strict(MENSAJE_INPUT_INVALIDO)`.
  3. Delegación en `listarPedidos({ mesaId: mesa.id, estado: filtro.estado ?? null, limit: filtro.limit ?? LIMITE_LISTADO_DEFECTO })`, traduciendo cualquier `ErrorValidacion` a `errorEntradaInvalida(err.message)`.
- **Precedencia de autorización sobre validación:** si un usuario anónimo o `CLIENTE` envía argumentos inválidos que superan la coerción GraphQL (por ejemplo `limit: 500`, `limit: 0` o `limit: -1`), `exigirRol` siempre rechaza primero con `UNAUTHENTICATED` / `FORBIDDEN`, sin ejecutar Zod ni consultar `pedidos`.
- **Frontera con coerción de GraphQL (`015` / `019`):** los valores incompatibles con el tipo declarado en el SDL (por ejemplo variable `$limit: 1.5` o `$estado: "INVALIDO"`) son rechazados antes de ejecutar cualquier resolver con `BAD_USER_INPUT` y `MENSAJE_VARIABLES_INVALIDAS` (`"Los datos enviados en las variables de la consulta no son válidos."`).
- **Respuesta parcial por nulabilidad del SDL:**
  - `Mesa.pedidos` es no-nulo (`[Pedido!]!`), mientras que `Pedido.mesa` acepta `null` (`Mesa`).
  - Por las reglas de propagación de nulos de GraphQL (*non-null bubbling*), cuando `Mesa.pedidos` lanza un error (`UNAUTHENTICATED`, `FORBIDDEN` o `BAD_USER_INPUT`), el error sube hasta el ancestro nullable más cercano (`Pedido.mesa`).
  - En consecuencia, en `Query.pedido(id)` el servidor responde HTTP `200` con:
    - `data.pedido`: contiene los campos públicos solicitados del pedido (`id`, `total`, `estado`, `creadoEn`, `items`) y **`mesa: null`**;
    - `errors`: contiene el error con `extensions: { code: "UNAUTHENTICATED" | "FORBIDDEN" | "BAD_USER_INPUT" }`, `message` en castellano y **`path: ["pedido", "mesa", "pedidos"]`** (sin `stacktrace` ni metadatos internos);
    - **cero filtración:** ningún `id`, `total` ni campo de otros pedidos de la mesa aparece en la respuesta.
  - En `Mutation.crearPedido(input)` (también pública), el pedido se crea normalmente y la propagación anula `data.crearPedido.mesa: null` con `errors[0].path` igual a `["crearPedido", "mesa", "pedidos"]`, sin exponer otros pedidos de la mesa.
- **Compatibilidad con `NODE_ENV=production` (`019`):** `UNAUTHENTICATED`, `FORBIDDEN` y `BAD_USER_INPUT` pertenecen a `CODIGOS_CONTROLADOS` en `src/graphql/seguridad.ts`, por lo que `formatearErrorGraphQL` conserva intactos sus códigos y mensajes en castellano también en producción sin exponer `stacktrace`.

### 3.2 Semántica de resultados, pedido sin mesa y ausencia de consultas de más
- **Semántica al resolver `Mesa.pedidos` (roles `BARISTA`, `MOZO` y `ADMIN`):**
  - Reutiliza `listarPedidos` con `mesaId = mesa.id` (el `id` entero de la fila `Mesa` recibida como `parent`), `estado = filtro.estado ?? null` y `limit = filtro.limit ?? LIMITE_LISTADO_DEFECTO` (`50`).
  - Devuelve los pedidos cuyo `mesa_id = mesa.id` en orden FIFO (`ORDER BY creado_en ASC, id ASC`), **incluyendo** el propio pedido desde el que se consultó `pedido(id)` si satisface el filtro `estado`, y **excluyendo** pedidos de otras mesas y pedidos heredados de REST con `mesa_id = NULL`.
  - El filtro `estado` reconoce tanto formas canónicas como heredadas de REST (`FORMAS_DB_POR_ESTADO`: `PENDIENTE` → `'pendiente'`, `'abierto'`; `EN_PREPARACION` → `'en_preparacion'`, `'preparando'`).
- **Pedido sin mesa (para retirar en barra, `mesa_id = NULL`):**
  - En `pedido(id) { id total mesa { id numero pedidos { id total } } }`, `Pedido.mesa` devuelve `null` directamente sin consultar `mesas`.
  - GraphQL detiene la resolución de ese subárbol: **`Mesa.pedidos` no se ejecuta**, no se lanza error de autenticación/permisos (`errors` queda `undefined`), `data.pedido.mesa` es `null` y solo se ejecuta 1 consulta SQL (`SELECT * FROM pedidos WHERE id = $1`).
- **Cero consultas de más en `Mesa.pedidos`:**
  - Si `Mesa.pedidos` es bloqueado (`UNAUTHENTICATED` / `FORBIDDEN`) o rechazado por Zod (`BAD_USER_INPUT`), ejecuta **0 consultas SQL** sobre `pedidos` (en `Query.pedido(id) { mesa { pedidos { ... } } }` solo corren las 2 consultas previas: `obtenerPedidoPorId` y `obtenerMesaPorId`).
  - Si el cliente pide `pedido(id) { id total mesa { id numero } }` sin seleccionar `pedidos`, `Mesa.pedidos` no se invoca (**0 consultas adicionales**).
  - Si `Mesa.pedidos` resuelve con éxito para un rol autorizado, ejecuta **exactamente 1 consulta SQL** parametrizada (`listarPedidos` sobre `pedidos` con `mesa_id = $1` y `LIMIT $N`), sin volver a consultar `mesas`.

### 3.3 Compatibilidad con la `013` (`Query.pedidos` y `listarPedidos` con `limit`)
- **Estado verificado en `develop` antes de esta rama:**
  - `src/graphql/schema.graphql` (línea 99) ya declara `pedidos(mesaId: Int, estado: EstadoPedido, limit: Int): [Pedido!]!`, incorporado por la `013`.
  - La `015` se integró después de la `013` dejando `esquemaFiltroPedidos` como `.strict()` con solo `mesaId` y `estado` (`src/graphql/resolvers/pedido.resolvers.ts`, líneas 94-102), `Query.pedidos` sin leer ni pasar `limit` (líneas 136-143), `FiltroPedidosGraphQL` sin `limit` (`src/services/pedidos.service.ts`, líneas 43-46) y `listarPedidos` sin cláusula `LIMIT` (líneas 454-493).
  - En consecuencia, enviar `pedidos(limit: 5)` hoy falla con `BAD_USER_INPUT` (`"Los datos del pedido no son válidos."`) y omitir `limit` no aplica el tope por defecto `50`.
- **Corrección incorporada en esta rama (mismo criterio que la `013` en `resenas`, `usuarios` y `productos`):**
  - `FiltroPedidosGraphQL` incorpora `readonly limit?: number | null`.
  - `listarPedidos` valida defensivamente `esEnteroEnRango(filtro.limit, MIN_LIMITE_LISTADO, MAX_LIMITE_LISTADO)` cuando `filtro.limit !== undefined && filtro.limit !== null` (lanzando `ErrorValidacion(MENSAJE_LIMITE_LISTADO)` si está fuera de `1..100`) y anexa `LIMIT $N` parametrizado tras `ORDER BY creado_en ASC, id ASC`. Cuando `filtro.limit` es `undefined` o `null`, no agrega `LIMIT` (preservando intactas las invocaciones directas del servicio en los tests unitarios de la `015`).
  - `esquemaFiltroPedidos` agrega `limit: esquemaLimiteListado` (manteniendo `.strict(MENSAJE_INPUT_INVALIDO)` y **sin `.default()`**, para no alterar la forma de salida `{}` verificada por los tests unitarios existentes de la `015`).
  - Tanto `Query.pedidos` como `Mesa.pedidos` pasan `limit: filtro.limit ?? LIMITE_LISTADO_DEFECTO` (`50`) a `listarPedidos`, siempre después de `exigirRol`.
  - **Tests existentes de la `015`:** no se modifica ningún archivo de `tests/graphql/015-cola-de-la-barra-api.*.test.ts`. Verificado que en la base de tests (`pg-mem` vacía al iniciar cada suite, `0` pedidos semilla en `src/inicializar.ts` y `docker/initdb/01-esquema.sql`), los tests sin filtros de la `015` insertan `6` (`.http.test.ts`) y `7` (`.resolver.test.ts`) pedidos, muy por debajo de `LIMITE_LISTADO_DEFECTO = 50`.

### 3.4 Relevamiento de campos relacionales alcanzables desde operaciones públicas
Se relevaron todas las operaciones públicas de `src/graphql/schema.graphql` (`Query.productos`, `Query.producto`, `Query.pedido`, `Query.resenas`, `Query.yo`, `Mutation.login`, `Mutation.logout`, `Mutation.crearPedido`) y todos los campos relacionales alcanzables desde ellas:

| Camino desde operación pública | Tipo destino | Qué datos expone | ¿Sensible? | Acción en `018` |
|---|---|---|---|---|
| `Query.productos` / `Query.producto` → `Producto.variedad` | `Variedad` | `nombre` y `descripcion` estática de notas de cata (`NOTAS_ORIGEN`). | No | Sin control adicional. |
| `Query.pedido` / `Mutation.crearPedido` → `Pedido.mesa` | `Mesa` (`id`, `numero`) | Identificador y número de la mesa del propio pedido consultado o creado. | No | Sin control adicional en `Pedido.mesa` ni en `Mesa.id` / `Mesa.numero`. |
| `Query.pedido` / `Mutation.crearPedido` → `Pedido.items` | `[ItemPedido!]!` | `cantidad` y `subtotal` únicamente de los ítems del propio pedido consultado o creado. | No | Sin control adicional. |
| `Pedido.items` → `ItemPedido.producto` → `Producto.variedad` | `Producto!` / `Variedad` | Datos públicos del catálogo (incluidos productos históricos desactivados). | No | Sin control adicional. |
| `Query.pedido` / `Mutation.crearPedido` → `Pedido.mesa` → **`Mesa.pedidos`** | **`[Pedido!]!`** | **Todos los pedidos asociados a esa mesa (pedidos ajenos: `id`, `total`, `estado`, `items`, `creadoEn`).** | **Sí (Falla #30)** | **Protegido con `exigirRol(context, ['barista', 'mozo', 'admin'])` en `Mesa.pedidos`.** |

Ningún otro campo relacional alcanzable desde una consulta o mutación pública expone datos sensibles ni permite pivotear a pedidos o registros ajenos, por lo que no se agregan controles innecesarios sobre ellos.

### 3.5 Interacción con la regla de costo de la `013` (`limiteDeCosto(1000)`)
`src/graphql/seguridad.ts` define `MAX_COSTO_CONSULTA = 1000`, `COSTO_CAMPO_ESCALAR = 1`, `COSTO_CAMPO_OBJETO = 2`, `COSTO_BASE_LISTA = 5`, `FACTOR_LISTA_DEFECTO = 10`, `FACTOR_LISTA_CORTA = 5` y `factor = Math.ceil(limit / 5)` cuando `limit` es un literal entero en `1..100` (si se omite, viene por variable o está fuera de `1..100`, usa `FACTOR_LISTA_DEFECTO = 10`).

| Consulta | Profundidad | Costo estático | Resultado en validación AST |
|---|---|---|---|
| `pedido(id: "1") { mesa { pedidos { id } } }` (`CA-2`) | `4` (`<= 6`) | `2 + 2 + (5 + 10 × 1) = 19` | Pasa (`<= 1000`) → llega a `Mesa.pedidos`. |
| `pedido(id: "1") { mesa { pedidos { id total } } }` (`CA-1`) | `4` (`<= 6`) | `2 + 2 + (5 + 10 × 2) = 29` | Pasa (`<= 1000`) → llega a `Mesa.pedidos` (`exigirRol`). |
| `pedido(id: "1") { id total mesa { id numero pedidos { id total } } }` (`CA-1` parcial) | `4` (`<= 6`) | `2 + 1 + 1 + (2 + 1 + 1 + 25) = 33` | Pasa (`<= 1000`) → llega a `Mesa.pedidos` (`exigirRol`). |
| `pedido(id: "1") { id total mesa { id numero pedidos(limit: 500) { id total } } }` | `4` (`<= 6`) | `33` *(literal `> 100` usa factor `10`)* | Pasa (`<= 1000`) → llega a `exigirRol` y luego a Zod (`BAD_USER_INPUT`). |
| `pedido(id: "1") { mesa { pedidos(limit: 100) { id estado total } } }` | `4` (`<= 6`) | `2 + 2 + (5 + 20 × 3) = 69` | Pasa (`<= 1000`) → prueba `limit: 100` sin chocar con la `013`. |
| `pedido(id: "1") { mesa { pedidos(limit: 100) { id estado total creadoEn items { cantidad subtotal producto { id tipo nombre tamanio gramosCafe precio } } } } }` | `6` (`<= 6`) | `2 + 2 + (5 + 20 × (4 + 55)) = 1189` | Rechazada por `limiteDeCosto` (`TOO_MANY_REQUESTS`) antes de ejecutar resolvers. |

---

## 4. Criterios de Aceptación (Dado / Cuando / Entonces)

- **CA-1 (Bloqueo de `Mesa.pedidos` para anónimo y `CLIENTE`, respuesta parcial `mesa: null`, orden de chequeos y cobertura en ambas puertas públicas):**  
  **Dado** un pedido existente asociado a una mesa donde existe al menos otro pedido de esa misma mesa (con distinto `id` y `total`), y un cliente anónimo (`context.usuario === null`) o autenticado con rol `CLIENTE`:
  - **Cuando** ejecuta la consulta pública `pedido(id: $id) { id total mesa { id numero pedidos { id total } } }` —incluso enviando argumentos inválidos que superan la coerción GraphQL como `limit: 500`, `limit: 0` o `limit: -1`—, **Entonces** el *field resolver* `Mesa.pedidos` ejecuta primero `exigirRol(context, ['barista', 'mozo', 'admin'])`: el anónimo recibe `extensions.code: "UNAUTHENTICATED"` (`"Necesitás iniciar sesión para realizar esta operación."`) y `CLIENTE` recibe `extensions.code: "FORBIDDEN"` (`"No tenés permisos para realizar esta operación."`), sin ejecutar Zod ni consultar `pedidos`; la respuesta conserva los campos públicos de `data.pedido` (`id`, `total`), devuelve `data.pedido.mesa === null`, incluye el error en `errors[0]` con `path: ["pedido", "mesa", "pedidos"]` (sin `stacktrace` ni metadatos internos) y **no** filtra ningún `id` ni `total` de los otros pedidos de la mesa;
  - **Y cuando** un anónimo o `CLIENTE` ejecuta `Mutation.crearPedido(input)` seleccionando `id total mesa { id numero pedidos { id total } }`, **Entonces** `Mesa.pedidos` bloquea igualmente con `UNAUTHENTICATED` / `FORBIDDEN`, `data.crearPedido.mesa === null` y `path: ["crearPedido", "mesa", "pedidos"]`, sin filtrar otros pedidos de la mesa.

- **CA-2 (Resolución normal de `Mesa.pedidos` para `BARISTA`, `MOZO` y `ADMIN`):**  
  **Dado** una mesa con múltiples pedidos en distintos timestamps (incluido el pedido consultado y otros pedidos de la misma mesa), además de pedidos de otras mesas y un pedido heredado de REST con texto `mesa` coincidente pero `mesa_id = NULL`,  
  **Cuando** un usuario autenticado con rol `BARISTA`, `MOZO` o `ADMIN` ejecuta `pedido(id: $id) { id mesa { id numero pedidos { id estado total } } }` (o `pedido(id: $id) { mesa { pedidos { id } } }`),  
  **Entonces** `Mesa.pedidos` resuelve normalmente sin errores reutilizando `listarPedidos`: devuelve todos los pedidos de esa mesa (`mesa_id = mesa.id`, incluido el propio pedido consultado) ordenados en FIFO (`creado_en ASC, id ASC`), excluye los pedidos de otras mesas y los pedidos REST con `mesa_id = NULL`, y ejecuta exactamente 1 consulta SQL parametrizada sobre `pedidos` para resolver `Mesa.pedidos` (sin re-consultar `mesas`).

- **CA-3 (Argumentos `estado` y `limit` en `Mesa.pedidos`, validación Zod y respuesta parcial ante `BAD_USER_INPUT`):**  
  **Dado** un usuario autenticado con rol `BARISTA`, `MOZO` o `ADMIN` y múltiples pedidos asociados a una misma mesa en distintos estados (incluyendo formas heredadas REST `'abierto'` / `'preparando'` con `mesa_id` asignado y formas canónicas):
  - **Cuando** consulta `Mesa.pedidos(estado: $estado)` (ej. `PENDIENTE` o `EN_PREPARACION`), **Entonces** devuelve únicamente los pedidos de esa mesa cuyo estado coincide en orden FIFO;
  - **Cuando** consulta `Mesa.pedidos(limit: $limit)` con un entero válido en `1..100` (solo o combinado con `estado`), **Entonces** devuelve como máximo `limit` pedidos de esa mesa en orden FIFO; y si omite `limit` o envía `null`, aplica `LIMITE_LISTADO_DEFECTO = 50`;
  - **Cuando** consulta `Mesa.pedidos(limit: $limit)` con `limit` fuera de `1..100` (`0`, `-1`, `-5`, `101`, `500`), **Entonces** `esquemaFiltroPedidosDeMesa` rechaza antes de consultar `pedidos` con `extensions.code: "BAD_USER_INPUT"` y mensaje `"El límite de resultados debe ser un entero entre 1 y 100."` sin reflejar el valor ingresado, y GraphQL devuelve respuesta parcial con `data.pedido` visible, `data.pedido.mesa === null` y `errors[0].path` igual a `["pedido", "mesa", "pedidos"]`;
  - **Cuando** envía una variable incompatible con el tipo SDL (ej. `$limit: 1.5`), **Entonces** la coerción GraphQL + `formatearErrorGraphQL` rechaza antes de ejecutar resolvers con `BAD_USER_INPUT` y `"Los datos enviados en las variables de la consulta no son válidos."`.

- **CA-4 (Pedido sin mesa para retirar en barra y consulta sin seleccionar `Mesa.pedidos`):**  
  **Dado** un pedido existente para retirar en barra (`mesa_id = NULL`) y un pedido existente con mesa asignada:
  - **Cuando** un cliente anónimo, `CLIENTE` o `BARISTA`/`MOZO`/`ADMIN` ejecuta `pedido(id) { id total mesa { id numero pedidos { id total } } }` sobre el pedido para retirar en barra, **Entonces** `data.pedido.mesa` es `null`, `errors` es `undefined`, `Mesa.pedidos` no se ejecuta y solo se ejecuta 1 consulta SQL (`SELECT * FROM pedidos WHERE id = $1`);
  - **Cuando** un cliente anónimo o `CLIENTE` ejecuta `pedido(id) { id total mesa { id numero } }` sobre el pedido con mesa sin seleccionar `pedidos`, **Entonces** devuelve el pedido y la mesa sin errores y `Mesa.pedidos` no se ejecuta (0 consultas adicionales sobre `pedidos`).

- **CA-5 (Compatibilidad `013` + `015` — `Query.pedidos` y `listarPedidos` aceptan, validan y aplican `limit`):**  
  **Dado** múltiples pedidos persistidos en la base y el contrato SDL `Query.pedidos(mesaId: Int, estado: EstadoPedido, limit: Int): [Pedido!]!`:
  - **Cuando** se invoca `listarPedidos({ mesaId, estado, limit })` directamente en el servicio con `limit` entero en `1..100`, **Entonces** aplica `LIMIT $N` parametrizado al final de la consulta SQL tras `ORDER BY creado_en ASC, id ASC`; si `limit` se omite o es `null`, no agrega cláusula `LIMIT`; y si `limit` está fuera de `1..100` o es decimal, lanza `ErrorValidacion` con `"El límite de resultados debe ser un entero entre 1 y 100."` sin ejecutar SQL;
  - **Cuando** un usuario anónimo o `CLIENTE` ejecuta `Query.pedidos(limit: 500)`, **Entonces** `exigirRol` rechaza antes que Zod con `UNAUTHENTICATED` / `FORBIDDEN` sin consultar la base;
  - **Cuando** un usuario con rol `BARISTA`, `MOZO` o `ADMIN` ejecuta `Query.pedidos` con `limit` válido en `1..100` (solo o combinado con `mesaId`/`estado`), **Entonces** recibe como máximo `limit` pedidos en orden FIFO; si omite `limit` o envía `null`, aplica el tope por defecto `50`; y si envía `limit` en `{0, -1, 101, 500}`, recibe `BAD_USER_INPUT` (`"El límite de resultados debe ser un entero entre 1 y 100."`) sin reflejar el valor ni consultar la base.

- **CA-6 (Interacción con la regla de costo de la `013` — `limiteDeCosto(1000)`):**  
  **Dado** el servidor Apollo con `limiteDeCosto(MAX_COSTO_CONSULTA = 1000)` activo:
  - **Cuando** se envían las consultas de `Mesa.pedidos` usadas en la operación normal y en las pruebas (`pedido(id) { id total mesa { id numero pedidos { id total } } }` de costo `33`, `pedido(id) { mesa { pedidos { id } } }` de costo `19`, `Mesa.pedidos(limit: 500)` de costo `33` y `Mesa.pedidos(limit: 100) { id estado total }` de costo `69`), **Entonces** todas superan `limiteDeCosto(1000)` sin error de costo y llegan a los resolvers;
  - **Cuando** se envía `pedido(id) { mesa { pedidos(limit: 100) { id estado total creadoEn items { cantidad subtotal producto { id tipo nombre tamanio gramosCafe precio } } } } }` (profundidad `6`, `0` alias, costo `1189 > 1000`), **Entonces** la regla AST `limiteDeCosto(1000)` la rechaza antes de ejecutar resolvers ni consultar la base con `extensions.code: "TOO_MANY_REQUESTS"` y mensaje `"La consulta supera el presupuesto máximo de costo permitido."`.

---

## 5. Contrato de Errores Esperados

| Operación / Escenario | `extensions.code` | `path` esperado | Mensaje al cliente (castellano) |
|---|---|---|---|
| `Mesa.pedidos` sin sesión (`context.usuario === null`), incluso con `limit` inválido (`500`, `0`, `-1`) | `UNAUTHENTICATED` | `["pedido", "mesa", "pedidos"]` *(o `["crearPedido", "mesa", "pedidos"]`)* | `"Necesitás iniciar sesión para realizar esta operación."` *(con `mesa: null` en `data`)* |
| `Mesa.pedidos` con rol `CLIENTE`, incluso con `limit` inválido (`500`, `0`, `-1`) | `FORBIDDEN` | `["pedido", "mesa", "pedidos"]` *(o `["crearPedido", "mesa", "pedidos"]`)* | `"No tenés permisos para realizar esta operación."` *(con `mesa: null` en `data`)* |
| `Mesa.pedidos` con rol autorizado (`BARISTA`/`MOZO`/`ADMIN`) y `limit` entero fuera de `1..100` (`0`, `-1`, `101`, `500`) | `BAD_USER_INPUT` | `["pedido", "mesa", "pedidos"]` | `"El límite de resultados debe ser un entero entre 1 y 100."` *(con `mesa: null` en `data`)* |
| `Query.pedidos` sin sesión o con rol `CLIENTE` (incluso con `limit: 500`) | `UNAUTHENTICATED` / `FORBIDDEN` | `["pedidos"]` | `"Necesitás iniciar sesión para realizar esta operación."` / `"No tenés permisos para realizar esta operación."` |
| `Query.pedidos` con rol autorizado y `limit` entero fuera de `1..100` (`0`, `-1`, `101`, `500`) | `BAD_USER_INPUT` | `["pedidos"]` | `"El límite de resultados debe ser un entero entre 1 y 100."` |
| `Mesa.pedidos` o `Query.pedidos` con variable `$limit` decimal (`1.5`), `> 2147483647` o `$estado` fuera del enum | `BAD_USER_INPUT` | *(validación / coerción previa)* | `"Los datos enviados en las variables de la consulta no son válidos."` |
| Consulta sobre `Mesa.pedidos(limit: 100)` con subárbol que supera `MAX_COSTO_CONSULTA = 1000` | `TOO_MANY_REQUESTS` | *(validación AST previa)* | `"La consulta supera el presupuesto máximo de costo permitido."` |
| Error inesperado en base de datos durante `Mesa.pedidos` o `Query.pedidos` | `INTERNAL_SERVER_ERROR` | `["pedido", "mesa", "pedidos"]` / `["pedidos"]` | `"Ocurrió un error interno."` *(enmascarado por `formatearErrorGraphQL`)* |

---

## 6. Limitaciones Conocidas

1. **Sin `DataLoader` (posibles consultas N+1 al anidar listas):** `Mesa.pedidos` llama directamente a `listarPedidos` en `src/services/pedidos.service.ts`. En consultas sobre un único pedido (`Query.pedido(id) { mesa { pedidos { ... } } }`) ejecuta exactamente 1 consulta SQL, pero si un usuario autorizado anida `Mesa.pedidos` dentro de una lista (`Query.pedidos { mesa { pedidos { id } } }`), puede generar consultas N+1 (acotadas igualmente por `limiteDeCosto(1000)` y `limiteDeProfundidad(6)`). La resolución por lotes con `DataLoader` por petición corresponde a `feat/003-dataloader-sin-n-mas-1`.
2. **Tope por defecto de 50 pedidos sobre orden FIFO (`creado_en ASC, id ASC`):** al aplicar `LIMITE_LISTADO_DEFECTO = 50` en `Query.pedidos` y `Mesa.pedidos` ordenados de los más antiguos a los más nuevos, cuando existan más de 50 pedidos acumulados en la base (o en una misma mesa), los pedidos más nuevos no aparecerán en la respuesta sin filtrar por `estado`/`mesaId` o solicitar un `limit` mayor (hasta el máximo de `100`). La paginación por cursor/offset está fuera del alcance del contrato SDL actual.
3. **Pedidos heredados de REST con `mesa_id = NULL`:** al reutilizar `listarPedidos({ mesaId: mesa.id })`, `Mesa.pedidos` filtra exclusivamente por la clave foránea `mesa_id`. Los pedidos creados por la ruta REST heredada (`POST /api/pedidos`) guardan solo texto en `mesa` con `mesa_id = NULL`, por lo que no aparecen dentro de `Mesa.pedidos`.
4. **Coexistencia con REST hasta la rama `020`:** los endpoints REST heredados y los archivos de tests heredados permanecen intactos hasta `feat/020-falla-32-tamano-y-limpieza-rest`.
