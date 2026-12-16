# Especificación 015 — Cola de la barra, API (`Query.pedidos` y `Mutation.cambiarEstadoPedido`)

## 1. Contexto y Objetivo

Esta especificación define la **Funcionalidad 6 — Cola de la barra, API** de **Cafetería Origen** sobre el endpoint único `POST /graphql` (rama de trabajo: `feat/015-cola-de-la-barra-api`, rama base: `develop`), conservando la coexistencia con la API REST heredada hasta la rama `020` y las defensas de seguridad del TP4 (en particular la **Falla #3 — filtro por mesa sin inyección SQL**).

Sus objetivos son:

1. Exponer `Query.pedidos(mesaId, estado)` restringida a los roles `BARISTA`, `MOZO` y `ADMIN` (`UNAUTHENTICATED` para anónimo, `FORBIDDEN` para `CLIENTE`), devolviendo los pedidos ordenados en cola FIFO (más antiguo primero: `creado_en ASC, id ASC`), con filtrado opcional por `mesaId` y/o `estado`.
2. Exponer `Mutation.cambiarEstadoPedido(id, estado)` restringida a los roles `BARISTA` y `ADMIN` (`UNAUTHENTICATED` para anónimo, `FORBIDDEN` para `MOZO` y `CLIENTE`).
3. Implementar en `src/services/pedidos.service.ts` una **máquina de estados pura** (sin acceso a base de datos) sobre el enum `EstadoPedido`, permitiendo únicamente las transiciones `PENDIENTE -> EN_PREPARACION -> LISTO -> ENTREGADO` y `PENDIENTE -> CANCELADO`, y rechazando cualquier otra transición (incluida la que repite el mismo estado) con `BAD_USER_INPUT`.
4. Garantizar el orden estricto de control dentro de cada resolver (`exigirRol` → validación `zod` → servicio), documentando la frontera con la validación/coerción previa de GraphQL.
5. Centralizar la traducción entre la columna `pedidos.estado` y el enum `EstadoPedido` sin duplicarla entre la `010` y la `015`, persistiendo siempre la forma canónica en minúsculas al escribir y aceptando valores heredados de REST (`'abierto'`, `'preparando'`) al leer y filtrar.
6. Proteger `Mutation.cambiarEstadoPedido` frente a actualizaciones concurrentes de dos baristas mediante actualización condicionada al estado leído, compatible con `pg-mem`.
7. Verificar el equivalente en GraphQL de la **Falla #3 del TP4** (fila 3 de `specs/019-falla-31-sugerencias/tasks.md`: filtro por mesa sin SQLi) y cubrir los 2 tests restantes de `tests/pedidos.test.ts` asignados a la `015` por `specs/011-seguir-un-pedido/spec.md`, manteniendo intactos los archivos REST y de tests heredados hasta la rama `020`.

### Trazabilidad con el contrato del equipo (Rama 3.1)

| Requisito del contrato del equipo / decisiones | Criterios de esta spec |
|---|---|
| `CA-1` (contrato): `pedidos(mesaId, estado)` — anónimo `UNAUTHENTICATED`, `CLIENTE` `FORBIDDEN`, `BARISTA`/`MOZO`/`ADMIN` reciben la lista filtrada | `CA-1`, `CA-4` |
| `CA-2` (contrato): `cambiarEstadoPedido(id, estado)` — `BARISTA`/`ADMIN` siguen el flujo `PENDIENTE -> EN_PREPARACION -> LISTO -> ENTREGADO` o `PENDIENTE -> CANCELADO`; `MOZO`/`CLIENTE` reciben `FORBIDDEN` (y anónimo `UNAUTHENTICATED`) | `CA-2` |
| `CA-3` (contrato): transición ilegal (incluido mismo estado) falla con `BAD_USER_INPUT`; `id` inexistente falla con `NOT_FOUND` (`id` no numérico falla con `BAD_USER_INPUT`) | `CA-3` |
| Concurrencia entre dos baristas sobre el mismo pedido | `CA-5` |
| Decisión 7 / Falla #3 TP4 (fila 3 de `specs/019-falla-31-sugerencias/tasks.md`): filtro por mesa con payload SQLi rechazado en coerción con `BAD_USER_INPUT` y mensaje genérico de la `019` | `CA-6` |

---

## 2. Referencia al Contrato SDL (`src/graphql/schema.graphql`)

El contrato SDL **ya existe** en `src/graphql/schema.graphql` desde la unidad `001-endpoint-unico-graphql`. **Esta especificación lo cita únicamente como referencia y NO lo modifica:**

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
  pedidos(mesaId: Int, estado: EstadoPedido): [Pedido!]!
}

type Mutation {
  cambiarEstadoPedido(id: ID!, estado: EstadoPedido!): Pedido!
}
```

Los *field resolvers* de `Pedido` (`id`, `mesa`, `estado`, `items`, `total`, `creadoEn`), `Mesa` (`id`, `numero`) e `ItemPedido` (`producto`, `cantidad`, `subtotal`) ya están implementados y registrados por las ramas `010` y `011`. `Mesa.pedidos` y su autorización por campo (Falla #30) pertenecen a la rama `018` (`feat/018-falla-30-auth-campo`) y **no** se implementan aquí.

### Traducción entre Base de Datos (`pedidos.estado`) y Enum `EstadoPedido`

| Valor `EstadoPedido` (GraphQL) | Valor canónico al escribir en DB | Formas reconocidas al leer / filtrar (`LOWER(estado)`) |
|---|---|---|
| `PENDIENTE` | `'pendiente'` | `'pendiente'`, `'abierto'` |
| `EN_PREPARACION` | `'en_preparacion'` | `'en_preparacion'`, `'preparando'` |
| `LISTO` | `'listo'` | `'listo'` |
| `ENTREGADO` | `'entregado'` | `'entregado'` |
| `CANCELADO` | `'cancelado'` | `'cancelado'` |

- La lectura normaliza mediante `.toLowerCase()` antes de consultar el mapa cerrado, de modo que tanto las formas canónicas en minúsculas (`'pendiente'`, `'en_preparacion'`, ...), las heredadas de REST (`'abierto'`, `'preparando'`) como posibles registros en mayúsculas (`'PENDIENTE'`, `'CANCELADO'`, ...) se traducen de forma consistente con `LOWER(p.estado) <> 'cancelado'` de `src/services/reportes.service.ts` (`017`).
- Cualquier valor en base fuera de la tabla anterior se considera corrupción de datos y dispara un error interno enmascarado como `INTERNAL_SERVER_ERROR` (`"Ocurrió un error interno."`).
- Al ejecutar `Mutation.cambiarEstadoPedido`, siempre se persiste la forma canónica en minúsculas (`'pendiente'`, `'en_preparacion'`, `'listo'`, `'entregado'` o `'cancelado'`), coherente con `crearPedido` (`010`) y `reportePorOrigen` (`017`).

---

## 3. Reglas de Dominio y Coexistencia con REST

### 3.1 Orden de chequeos, no reflejo de entradas y frontera con coerción de GraphQL
- **Orden estricto dentro de los resolvers:**
  1. `exigirRol(context, rolesPermitidos)` → `UNAUTHENTICATED` si `context.usuario === null`; `FORBIDDEN` si el rol no está permitido.
  2. `validarConZod(esquema, args)` → `BAD_USER_INPUT` con mensaje estático en castellano (cada regla de Zod define su propio mensaje en castellano).
  3. Delegación en `src/services/pedidos.service.ts` → `BAD_USER_INPUT` (reglas de dominio / transición inválida / concurrencia) o `NOT_FOUND` (pedido inexistente).
- **Frontera con el ciclo de vida de GraphQL (misma convención documentada en `016` y `019`):**
  - En Apollo Server 4 / `graphql-js`, el parseo, la validación estática del AST y la coerción de variables (`Int`, `EstadoPedido`, campos `NonNull`) ocurren **antes** de invocar cualquier resolver.
  - Por lo tanto, cuando los argumentos respetan el tipo GraphQL pero son inválidos para el dominio (`mesaId: 0`, `mesaId: -1`, `id: "abc"`, `id: "0"`, transición ilegal con un `EstadoPedido` válido), el resolver se ejecuta y `exigirRol` siempre rechaza antes que Zod (`UNAUTHENTICATED` / `FORBIDDEN`).
  - En cambio, si el cliente envía un valor incompatible con el tipo GraphQL (por ejemplo `mesaId: "' OR '1'='1"` en variables donde el SDL declara `Int`, o un valor inexistente de `EstadoPedido`), GraphQL lo rechaza antes de ejecutar el resolver con `BAD_USER_INPUT` y el mensaje genérico `MENSAJE_VARIABLES_INVALIDAS` (`"Los datos enviados en las variables de la consulta no son válidos."`) formateado por `src/graphql/seguridad.ts` (`019`), o `GRAPHQL_VALIDATION_FAILED` si es literal inline.
- **No reflejo de entradas (Fallas #5–#7 del TP4):** ningún mensaje de error refleja los valores recibidos (`mesaId`, `estado`, `id`). Todos los mensajes son constantes estáticas en castellano.

### 3.2 `Query.pedidos(mesaId, estado)`
- **Autorización:** permitida para `BARISTA`, `MOZO` y `ADMIN` (`exigirRol(context, ['barista', 'mozo', 'admin'])`). Un cliente anónimo recibe `UNAUTHENTICATED`; un usuario con rol `CLIENTE` recibe `FORBIDDEN`.
- **Sin filtros (`mesaId` y `estado` omitidos o `null`):** devuelve **todos** los pedidos registrados en `pedidos` —en cualquier estado, incluidos `ENTREGADO` y `CANCELADO`, tanto pedidos asociados a una mesa como pedidos para retirar en barra (`mesa_id IS NULL`) y pedidos heredados de REST— ordenados en cola FIFO.
- **Orden de la cola:** `ORDER BY creado_en ASC, id ASC` (más antiguo primero, con desempate determinista por `id` ascendente ante igualdad de `creado_en`).
- **Filtro `mesaId`:**
  - `undefined` o `null`: no filtra por mesa (incluye pedidos de mesa y pedidos sin mesa para retirar en barra).
  - Entero `<= 0` (`0`, negativos) o `> 2147483647` (overflow `INT4`): rechazado por Zod (`esquemaIdMesa`) con `BAD_USER_INPUT` (`"El identificador de la mesa debe ser un entero positivo."`) antes de consultar la base de datos.
  - Entero positivo válido que no existe en `mesas` (ej. `999`): devuelve `[]` sin error (semántica de filtro, sin consulta extra a `mesas`).
  - Filtra exclusivamente por la columna `mesa_id = $N` (coherente con `010` y `011`, donde `Pedido.mesa` solo resuelve `mesa_id`). En consecuencia, los pedidos creados por REST (que tienen `mesa_id = NULL` y solo texto en `mesa`) aparecen al consultar sin `mesaId` (con `mesa: null`), pero no al filtrar por `mesaId`.
- **Filtro `estado`:**
  - `undefined` o `null`: no filtra por estado.
  - Si se informa un `EstadoPedido`, la consulta filtra de forma parametrizada contra todas las formas válidas de ese estado en base usando `LOWER(estado) IN ($1, $2)` (para `PENDIENTE` → `['pendiente', 'abierto']` y `EN_PREPARACION` → `['en_preparacion', 'preparando']`) o `LOWER(estado) = $1` (para `LISTO`, `ENTREGADO` y `CANCELADO`), evitando `= ANY(...)` por compatibilidad con `pg-mem`.
- **Filtros combinados:** cuando se envían `mesaId` y `estado` juntos, ambos predicados se combinan con `AND`.
- **Falla #3 del TP4 (filtro por mesa sin SQLi):** enviar un texto como `"' OR '1'='1"` en la variable `$mesaId` falla en coerción GraphQL con `BAD_USER_INPUT` y `"Los datos enviados en las variables de la consulta no son válidos."`, sin reflejar el payload ni ejecutar SQL; todas las consultas del servicio usan exclusivamente parámetros posicionales `$1, $2, ...`.

### 3.3 `Mutation.cambiarEstadoPedido(id, estado)` y Máquina de Estados
- **Autorización:** permitida únicamente para `BARISTA` y `ADMIN` (`exigirRol(context, ['barista', 'admin'])`). Un cliente anónimo recibe `UNAUTHENTICATED`; `MOZO` y `CLIENTE` reciben `FORBIDDEN`.
- **Validación de `id`:** reutiliza `esquemaIdPedido` de `011` sin modificarlo (`id` es `ID!` en el SDL, por lo que GraphQL garantiza su presencia como cadena no nula). Cualquier `id` no numérico, vacío, `"0"`, negativo, decimal, con ceros a la izquierda, con espacios o `> 2147483647` recibe `BAD_USER_INPUT` (`"El identificador del pedido no es válido."`) antes de consultar la base. Si el `id` tiene formato válido pero no existe en `pedidos`, devuelve `NOT_FOUND` (`"El pedido solicitado no existe."`).
- **Máquina de estados pura (sin base de datos):** definida en `src/services/pedidos.service.ts` sobre los valores del enum `EstadoPedido`:
  - `PENDIENTE` → `EN_PREPARACION`, `CANCELADO`
  - `EN_PREPARACION` → `LISTO`
  - `LISTO` → `ENTREGADO`
  - `ENTREGADO` → *(ninguna, estado terminal)*
  - `CANCELADO` → *(ninguna, estado terminal)*
  - Cualquier otra transición —incluyendo saltos (`PENDIENTE -> LISTO`), retrocesos (`ENTREGADO -> PENDIENTE`, `LISTO -> EN_PREPARACION`), cancelaciones tardías (`EN_PREPARACION -> CANCELADO`, `LISTO -> CANCELADO`) y transiciones al mismo estado (`PENDIENTE -> PENDIENTE`, `LISTO -> LISTO`, etc.)— falla con `BAD_USER_INPUT` (`"La transición de estado solicitada no está permitida."`).
- **Continuidad de pedidos heredados de REST:** si un pedido fue creado por REST con `estado = 'abierto'` (o actualizado por REST a `'preparando'`), `estadoDominioAGraphQL` lo interpreta como `PENDIENTE` (o `EN_PREPARACION`) a efectos de la máquina de estados. Al aplicar su primer cambio válido por GraphQL (por ejemplo `PENDIENTE -> EN_PREPARACION` o `PENDIENTE -> CANCELADO`), la base guarda la forma canónica en minúsculas (`'en_preparacion'` o `'cancelado'`), y las transiciones sucesivas continúan sobre el flujo normal.
- **Control de concurrencia (dos baristas a la vez):**
  1. Se lee la fila actual (`pedidoActual`) mediante `obtenerPedidoPorId(id)` (si no existe → `NOT_FOUND`).
  2. Se traduce `pedidoActual.estado` con `estadoDominioAGraphQL` y se valida la transición con la máquina de estados pura (si es ilegal → `BAD_USER_INPUT`).
  3. Se ejecuta actualización optimista condicionada al valor **crudo** leído:
     ```sql
     UPDATE pedidos
        SET estado = $1
      WHERE id = $2
        AND estado = $3
     RETURNING *
     ```
     pasando `[estadoCanonicoDestino, id, pedidoActual.estado]` (100% compatible con `pg-mem` y con valores heredados como `'abierto'`/`'preparando'`).
  4. Si el `UPDATE` devuelve `1` fila, se retorna el `Pedido` actualizado. Si devuelve `0` filas, se re-consulta con `obtenerPedidoPorId(id)`:
     - si ya no existe → `NOT_FOUND` (`"El pedido solicitado no existe."`);
     - si existe (otro barista ya cambió su estado entre lectura y escritura) → `BAD_USER_INPUT` (`"El estado del pedido cambió antes de aplicar la actualización."`).

### 3.4 Coexistencia con REST y límites con otras ramas
- Las funciones REST heredadas de `src/services/pedidos.service.ts` (`crear`, `listar`, `obtenerConItems`, `cambiarEstado` y `ESTADOS_PERMITIDOS`), `src/routes/pedidos.routes.ts`, `tests/pedidos.test.ts` y `tests/seguridad.test.ts` **permanecen intactas** hasta su limpieza en la rama `020`.
- `Mutation.cambiarEstadoPedido` opera exclusivamente sobre `POST /graphql` con `Content-Type: application/json`; cualquier intento de ejecutarla por `GET /graphql` es rechazado antes de llegar al resolver.

---

## 4. Criterios de Aceptación (Dado / Cuando / Entonces)

- **CA-1 (Control de sesión, rol y orden de chequeos en `Query.pedidos`):**  
  **Dado** un cliente anónimo (`context.usuario === null`) o autenticado con rol `CLIENTE`, incluso enviando argumentos inválidos que superan la coerción GraphQL (por ejemplo `mesaId: 0` o `mesaId: -1`),  
  **Cuando** ejecuta `Query.pedidos(mesaId, estado)`,  
  **Entonces** el resolver ejecuta primero `exigirRol(context, ['barista', 'mozo', 'admin'])`: el anónimo recibe `extensions.code: "UNAUTHENTICATED"` (`"Necesitás iniciar sesión para realizar esta operación."`) y `CLIENTE` recibe `extensions.code: "FORBIDDEN"` (`"No tenés permisos para realizar esta operación."`), sin ejecutar Zod ni consultar la base;  
  **Y cuando** la ejecuta un usuario con rol `BARISTA`, `MOZO` o `ADMIN`, accede a la lista de pedidos.

- **CA-2 (Flujo válido de `Mutation.cambiarEstadoPedido`, autorización, orden de chequeos y continuidad de pedidos REST):**  
  **Dado** pedidos existentes (uno creado por GraphQL en `'pendiente'` y otro creado por REST en `'abierto'`) y usuarios en los distintos contextos de sesión/rol:
  - **Cuando** un usuario autenticado con rol `BARISTA` o `ADMIN` ejecuta `cambiarEstadoPedido(id, estado)` por `POST /graphql` respetando las transiciones permitidas (`PENDIENTE -> EN_PREPARACION -> LISTO -> ENTREGADO` o `PENDIENTE -> CANCELADO`), **Entonces** cada transición actualiza el pedido en la base guardando siempre la forma canónica en minúsculas (`'en_preparacion'`, `'listo'`, `'entregado'`, `'cancelado'`) y devuelve el `Pedido` actualizado con su `estado` en enum GraphQL y sus campos (`id`, `mesa`, `items`, `total`, `creadoEn`); en particular, el pedido creado por REST en `'abierto'` pasa a `'en_preparacion'` (o `'cancelado'`) en minúsculas canónicas y continúa normalmente el flujo (y cualquier intento por `GET /graphql` es rechazado);
  - **Cuando** ejecuta `cambiarEstadoPedido` un cliente anónimo (`context.usuario === null`) o un usuario con rol `CLIENTE` o `MOZO`, incluso enviando argumentos inválidos que superan la coerción GraphQL (por ejemplo `id: "abc"`, `id: "0"`, o una transición ilegal con un `EstadoPedido` válido), **Entonces** el resolver ejecuta primero `exigirRol(context, ['barista', 'admin'])`: el anónimo recibe `UNAUTHENTICATED` (`"Necesitás iniciar sesión para realizar esta operación."`) y `CLIENTE` o `MOZO` reciben `FORBIDDEN` (`"No tenés permisos para realizar esta operación."`), sin ejecutar Zod ni modificar la base.

- **CA-3 (Rechazo de transiciones ilegales, repetición de estado, `id` inválido e `id` inexistente):**  
  **Dado** un usuario autenticado con rol `BARISTA` o `ADMIN`:
  - **Cuando** intenta una transición fuera de las 4 permitidas —por ejemplo `LISTO -> CANCELADO`, `ENTREGADO -> PENDIENTE`, saltar `PENDIENTE -> LISTO`, `EN_PREPARACION -> CANCELADO`, retroceder `LISTO -> EN_PREPARACION`, salir de `CANCELADO` o `ENTREGADO`, o repetir el mismo estado (`PENDIENTE -> PENDIENTE`, `EN_PREPARACION -> EN_PREPARACION`)—, **Entonces** falla con `extensions.code: "BAD_USER_INPUT"` y mensaje `"La transición de estado solicitada no está permitida."`, sin modificar el registro en la base;
  - **Cuando** envía un `id` no numérico o fuera de rango (`""`, `"abc"`, `"0"`, `"-1"`, `"1.5"`, `"01"`, `"2147483648"`, `"1; DROP TABLE pedidos"`, `"<script>alert(1)</script>"`), **Entonces** falla con `extensions.code: "BAD_USER_INPUT"` y mensaje `"El identificador del pedido no es válido."` sin reflejar la entrada ni consultar la base;
  - **Cuando** envía un `id` entero positivo válido que no existe en `pedidos` (ej. `"999999"`), **Entonces** falla con `extensions.code: "NOT_FOUND"` y mensaje `"El pedido solicitado no existe."`.

- **CA-4 (Listado y filtrado de `Query.pedidos`: orden FIFO, sin filtros, por `mesaId`, por `estado`, combinado y bordes):**  
  **Dado** un usuario con rol `BARISTA`, `MOZO` o `ADMIN` y pedidos sembrados con distintos timestamps/ids, estados (`pendiente`, `en_preparacion`, `listo`, `entregado`, `cancelado` y heredados REST `'abierto'` y `'preparando'`), mesas asignadas (`mesa_id`) y pedidos para retirar en barra (`mesa_id = NULL`),  
  **Cuando** ejecuta `Query.pedidos(mesaId, estado)`:
  - sin filtros (`undefined` o `null`), **Entonces** recibe **todos** los pedidos (todos los estados incluidos `ENTREGADO` y `CANCELADO`, pedidos con mesa, de barra con `mesa: null` y heredados de REST) ordenados por `creado_en ASC, id ASC`;
  - con `mesaId` entero positivo existente, **Entonces** recibe únicamente los pedidos cuyo `mesa_id` coincide, en orden FIFO (excluyendo barra y pedidos REST con `mesa_id = NULL`);
  - con `mesaId` entero positivo inexistente (ej. `999`), **Entonces** recibe lista vacía `[]` sin errores;
  - con `mesaId` igual a `0`, negativo (`-1`) o mayor a `2147483647`, **Entonces** falla con `BAD_USER_INPUT` (`"El identificador de la mesa debe ser un entero positivo."`) sin reflejar el valor ni ejecutar SQL;
  - con `estado` (ej. `PENDIENTE` o `EN_PREPARACION`), **Entonces** recibe todos los pedidos cuyas formas en base correspondan al enum (`'pendiente'` y `'abierto'` para `PENDIENTE`; `'en_preparacion'` y `'preparando'` para `EN_PREPARACION`);
  - con `mesaId` y `estado` combinados, **Entonces** aplica ambos filtros simultáneamente en orden FIFO.

- **CA-5 (Prevención de actualización concurrente por dos baristas):**  
  **Dado** un pedido existente en estado `PENDIENTE` y un intento de cambio a `EN_PREPARACION` donde otro barista ya modificó el pedido antes de aplicarse el `UPDATE` condicionado (`WHERE id = $2 AND estado = $3 RETURNING *` devuelve `0` filas),  
  **Cuando** el servicio re-consulta el pedido por `id`,  
  **Entonces** si el pedido sigue existiendo en un estado distinto del leído, rechaza la operación con `extensions.code: "BAD_USER_INPUT"` y mensaje `"El estado del pedido cambió antes de aplicar la actualización."` sin sobrescribir el cambio previo; y si el pedido dejó de existir, rechaza con `extensions.code: "NOT_FOUND"` (`"El pedido solicitado no existe."`).

- **CA-6 (Falla #3 del TP4 — Filtro por mesa protegido contra SQLi y consultas parametrizadas):**  
  **Dado** un usuario autenticado con rol autorizado (`BARISTA`, `MOZO` o `ADMIN`) y pedidos en distintas mesas,  
  **Cuando** ejecuta `Query.pedidos(mesaId: $mesaId)` enviando `"' OR '1'='1"` en la variable `$mesaId` (tanto vía `executeOperation` como por `POST /graphql`),  
  **Entonces** la coerción de tipos `Int` de GraphQL y `formatearErrorGraphQL` rechazan la operación con `extensions.code: "BAD_USER_INPUT"` y el mensaje genérico `"Los datos enviados en las variables de la consulta no son válidos."`, sin reflejar `"' OR '1'='1"`, sin devolver pedidos de otras mesas y sin ejecutar ninguna consulta SQL; además todas las consultas SQL de `listarPedidos` y `cambiarEstadoPedido` utilizan exclusivamente parámetros posicionales `$1, $2, ...`.

---

## 5. Contrato de Errores Esperados

| Operación / Escenario | `extensions.code` | Mensaje al cliente (castellano) |
|---|---|---|
| `Query.pedidos` o `Mutation.cambiarEstadoPedido` sin sesión (`context.usuario === null`) | `UNAUTHENTICATED` | `"Necesitás iniciar sesión para realizar esta operación."` |
| `Query.pedidos` con rol `CLIENTE` | `FORBIDDEN` | `"No tenés permisos para realizar esta operación."` |
| `Mutation.cambiarEstadoPedido` con rol `CLIENTE` o `MOZO` | `FORBIDDEN` | `"No tenés permisos para realizar esta operación."` |
| `Query.pedidos` con `mesaId` igual a `0`, negativo o `> 2147483647` | `BAD_USER_INPUT` | `"El identificador de la mesa debe ser un entero positivo."` |
| `Query.pedidos` con variable `$mesaId` no entera (ej. `"' OR '1'='1"`, decimal `1.5`) | `BAD_USER_INPUT` | `"Los datos enviados en las variables de la consulta no son válidos."` *(coerción GraphQL + `seguridad.ts`)* |
| `Query.pedidos` o `Mutation.cambiarEstadoPedido` con `estado` inválido al validar el esquema Zod | `BAD_USER_INPUT` | `"El estado del pedido indicado no es válido."` |
| `Mutation.cambiarEstadoPedido` con `id` no numérico, vacío, `<= 0`, decimal o `> 2147483647` | `BAD_USER_INPUT` | `"El identificador del pedido no es válido."` |
| `Mutation.cambiarEstadoPedido` con `id` numérico válido inexistente | `NOT_FOUND` | `"El pedido solicitado no existe."` |
| `Mutation.cambiarEstadoPedido` con transición ilegal (incluida `X -> X`) | `BAD_USER_INPUT` | `"La transición de estado solicitada no está permitida."` |
| `Mutation.cambiarEstadoPedido` ante cambio concurrente de estado por otro barista | `BAD_USER_INPUT` | `"El estado del pedido cambió antes de aplicar la actualización."` |
| Intento de ejecutar `Mutation.cambiarEstadoPedido` por `GET /graphql` | `BAD_USER_INPUT` *(HTTP 405 en `rechazarMutacionesPorGet`)* | `"Las mutaciones solo se aceptan mediante POST /graphql."` |
| Valor de `pedidos.estado` desconocido en DB o falla inesperada de PostgreSQL | `INTERNAL_SERVER_ERROR` | `"Ocurrió un error interno."` *(enmascarado por `formatearErrorGraphQL`)* |

---

## 6. Limitaciones Conocidas

1. **Coexistencia con REST hasta la rama `020`:** mientras sigan activos los endpoints REST heredados (`PATCH /api/pedidos/:id/estado` usando `cambiarEstado()` de `src/services/pedidos.service.ts`), el canal REST puede modificar `pedidos.estado` sin pasar por la máquina de estados ni por el control optimista de concurrencia. Su eliminación corresponde a `feat/020-falla-32-tamano-y-limpieza-rest`.
2. **Sin paginación (`limit`) en `Query.pedidos`:** el SDL no se modifica en esta rama. La paginación de listas con `limit` máximo validado corresponde a la rama `013` (Falla #28); si la `013` cambia la firma de `Query.pedidos`, la rama que se integre segunda en `develop` resolverá la integración durante el `rebase`.
3. **Consultas N+1 en relaciones anidadas de `Query.pedidos`:** los *field resolvers* existentes (`Pedido.mesa`, `Pedido.items`, `ItemPedido.producto`) invocan directamente a `pedidos.service.ts` y `catalogo.service.ts`. Su reemplazo por `DataLoader` por petición pertenece a `feat/003-dataloader-sin-n-mas-1`.
4. **`Mesa.pedidos` y Falla #30:** la resolución de pedidos desde una mesa (`Mesa.pedidos(estado)`) y su control de rol corresponden a `feat/018-falla-30-auth-campo`, no a la `015`.
5. **Pedidos heredados de REST y filtro por `mesaId`:** `POST /api/pedidos` (REST) guarda `mesa` como texto y deja `mesa_id = NULL`. Como `Query.pedidos(mesaId)` filtra exclusivamente por la FK `mesa_id`, los pedidos heredados de REST solo aparecen cuando no se pasa `mesaId` (con `mesa: null`), aunque sí pueden filtrarse por `estado` y avanzar de estado mediante `cambiarEstadoPedido`.
