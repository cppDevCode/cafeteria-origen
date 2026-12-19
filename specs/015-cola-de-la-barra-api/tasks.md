# Tareas 015 — Cola de la barra, API (`Query.pedidos` y `Mutation.cambiarEstadoPedido`)

**Rama de trabajo:** `feat/015-cola-de-la-barra-api` (rama base: `develop`).

Cada tarea indica los archivos involucrados y el nombre exacto de cada test (`'CA-N: ...'`) en `tests/graphql/015-cola-de-la-barra-api.*.test.ts` que verifica los criterios `CA-1` a `CA-6`.

> **Entorno de base de datos y limpieza en tests (`pg-mem`):** Los tests de Vitest corren sobre `pg-mem` (`src/db.ts`, con `NODE_ENV=test` y sin `USE_REAL_DB`). Por la limitación de `pg-mem` con arreglos parametrizados, la limpieza en `afterEach` debe borrar por `id` de a una fila en un bucle (`DELETE FROM pedido_items WHERE pedido_id = $1`, `DELETE FROM pedidos WHERE id = $1`, y usuarios temporales si aplica) y **nunca** usar `= ANY($1::int[])`.
>
> **Cómo probar concurrencia (`CA-5`) sin modificar archivos de tests existentes:** en `tests/graphql/015-cola-de-la-barra-api.unit.test.ts`, se crea un pedido real en `'pendiente'` en `pg-mem` y se espía `db.query` con `vi.spyOn(db, 'query')` para que el `UPDATE pedidos SET estado = $1 WHERE id = $2 AND estado = $3 RETURNING *` devuelva `{ rows: [], rowCount: 0 }`: en el primer caso la relectura por `id` devuelve el pedido ya en `'en_preparacion'` (esperando `ErrorValidacion` con `MENSAJE_CONFLICTO_CONCURRENCIA`), y en el segundo caso la relectura devuelve `{ rows: [] }` (esperando `null`, que el resolver traduce a `NOT_FOUND`). Al finalizar cada test, `afterEach` ejecuta `vi.restoreAllMocks()`.

---

## Lista de Tareas

- [ ] **T-1: Mover `estadoDominioAGraphQL` y construir la máquina de estados pura en `src/services/pedidos.service.ts`**
  - **Archivos:** `src/services/pedidos.service.ts`.
  - **Detalle:** Importar `type { EstadoPedido } from '../graphql/generated/types'` (sin agregar tipos nuevos en `src/tipos.ts`); mover `estadoDominioAGraphQL` con normalización `.toLowerCase()` y definir `ESTADO_GRAPHQL_A_DOMINIO`, `FORMAS_DB_POR_ESTADO`, `TRANSICIONES_VALIDAS`, `esTransicionValida`, `validarTransicionEstado` y las constantes de mensaje (`MENSAJE_ESTADO_PEDIDO_INVALIDO`, `MENSAJE_PEDIDO_NO_ENCONTRADO`, `MENSAJE_TRANSICION_INVALIDA`, `MENSAJE_CONFLICTO_CONCURRENCIA`). Conservar intactas `crear`, `listar`, `obtenerConItems`, `cambiarEstado` y `ESTADOS_PERMITIDOS`.
  - **Tests que la cubren (`tests/graphql/015-cola-de-la-barra-api.unit.test.ts`):**
    - `'CA-2: esTransicionValida y validarTransicionEstado aceptan unicamente las 4 transiciones permitidas del flujo'`
    - `'CA-3: esTransicionValida y validarTransicionEstado rechazan transiciones ilegales, estados terminales y repeticion del mismo estado'`
    - `'CA-2: estadoDominioAGraphQL traduce formas canonicas, heredadas de REST y mayusculas normalizando con toLowerCase'`

- [ ] **T-2: Implementar `listarPedidos` y `cambiarEstadoPedido` (con concurrencia optimista) en `src/services/pedidos.service.ts`**
  - **Archivos:** `src/services/pedidos.service.ts`.
  - **Detalle:** Implementar `listarPedidos(filtro?)` con validación defensiva, `FORMAS_DB_POR_ESTADO`, predicados parametrizados `LOWER(estado) IN ($1, $2)` / `LOWER(estado) = $1` y `mesa_id = $N` unidos con `condiciones.join(' AND ')` (sin `= ANY`), y `ORDER BY creado_en ASC, id ASC`. Implementar `cambiarEstadoPedido(id, estadoDestino)` leyendo el pedido, validando la transición, ejecutando `UPDATE pedidos SET estado = $1 WHERE id = $2 AND estado = $3 RETURNING *` con el valor crudo leído y persistiendo siempre la forma canónica en minúsculas, con relectura ante `0` filas para distinguir conflicto concurrente (`ErrorValidacion`) de inexistencia (`null`).
  - **Tests que la cubren (`tests/graphql/015-cola-de-la-barra-api.unit.test.ts`):**
    - `'CA-4: listarPedidos sin filtros devuelve todos los pedidos en todos los estados, con y sin mesa e incluidos REST, ordenados por creado_en ASC e id ASC'`
    - `'CA-4: listarPedidos filtra por mesaId usando solo mesa_id, devuelve lista vacia ante mesa inexistente y rechaza mesaId no positivo'`
    - `'CA-4: listarPedidos filtra por estado contemplando formas canonicas y heredadas de REST y combina mesaId con estado'`
    - `'CA-2: cambiarEstadoPedido actualiza el pedido en minusculas canonicas incluyendo pedidos heredados en abierto y preparando'`
    - `'CA-3: cambiarEstadoPedido devuelve null si el id no existe y rechaza transiciones ilegales o ids invalidos sin modificar la base'`
    - `'CA-5: cambiarEstadoPedido rechaza con conflicto concurrente si el UPDATE condicionado devuelve 0 filas y el pedido cambio de estado, y devuelve null si fue eliminado'`
    - `'CA-6: listarPedidos y cambiarEstadoPedido ejecutan consultas SQL 100% parametrizadas sin interpolacion ni ANY'`

- [ ] **T-3: Agregar esquemas Zod y resolvers `Query.pedidos` y `Mutation.cambiarEstadoPedido` en `src/graphql/resolvers/pedido.resolvers.ts`**
  - **Archivos:** `src/graphql/resolvers/pedido.resolvers.ts` *(sin modificar `src/graphql/resolvers/index.ts` ni `esquemaIdPedido`)*.
  - **Detalle:** Re-exportar `estadoDominioAGraphQL` desde `../../services/pedidos.service` para preservar los imports de `010`; agregar `esquemaEstadoPedido`, `esquemaFiltroPedidos` y `esquemaCambiarEstadoPedido` (cada regla con mensaje en castellano); implementar `Query.pedidos` (`exigirRol(context, ['barista', 'mozo', 'admin'])` → `validarConZod` → `listarPedidos`) y `Mutation.cambiarEstadoPedido` (`exigirRol(context, ['barista', 'admin'])` → `validarConZod` → `cambiarEstadoPedido`, traduciendo `null` a `NOT_FOUND` y `ErrorValidacion` a `BAD_USER_INPUT`).
  - **Tests que la cubren:**
    - `tests/graphql/015-cola-de-la-barra-api.unit.test.ts`:
      - `'CA-4: esquemaFiltroPedidos acepta mesaId y estado opcionales y rechaza mesaId 0, negativo, overflow INT4 o estado invalido en castellano'`
      - `'CA-3: esquemaCambiarEstadoPedido rechaza id invalido o estado invalido con mensajes en castellano sin reflejar la entrada'`
    - `tests/graphql/015-cola-de-la-barra-api.resolver.test.ts`:
      - `'CA-1: Query.pedidos rechaza anonimo con UNAUTHENTICATED y CLIENTE con FORBIDDEN aun con mesaId invalido, y permite BARISTA, MOZO y ADMIN'`
      - `'CA-2: Mutation.cambiarEstadoPedido rechaza anonimo con UNAUTHENTICATED y CLIENTE o MOZO con FORBIDDEN aun con datos invalidos, y permite BARISTA y ADMIN'`
      - `'CA-4: Query.pedidos sin filtros devuelve todos los estados y pedidos con y sin mesa en orden FIFO, y filtra por mesaId, estado y ambos'`
      - `'CA-4: Query.pedidos devuelve lista vacia para mesaId inexistente y BAD_USER_INPUT para mesaId 0 o negativo sin consultar la base'`
      - `'CA-2: Mutation.cambiarEstadoPedido ejecuta flujo completo PENDIENTE a ENTREGADO y cancelacion desde PENDIENTE para BARISTA y ADMIN, incluyendo pedido REST en abierto'`
      - `'CA-3: Mutation.cambiarEstadoPedido rechaza transiciones ilegales e idempotentes con BAD_USER_INPUT, id no numerico con BAD_USER_INPUT e id inexistente con NOT_FOUND'`
      - `'CA-5: Mutation.cambiarEstadoPedido traduce conflicto de concurrencia a BAD_USER_INPUT con mensaje especifico sin sobrescribir el estado'`
      - `'CA-6: Query.pedidos rechaza payload SQLi en variable mesaId para rol autorizado con BAD_USER_INPUT y mensaje generico sin reflejar entrada ni tocar la base'`

- [ ] **T-4: Verificar flujo HTTP extremo a extremo sobre `POST /graphql` con cookie `sid` (y rechazo por `GET`)**
  - **Archivos:** `tests/graphql/015-cola-de-la-barra-api.http.test.ts`.
  - **Detalle:** Probar autenticación real con cookie `sid` para los 4 roles (`ADMIN`, `BARISTA`, `MOZO`, `CLIENTE`) y cliente anónimo sobre `POST /graphql`, la consulta filtrada de la cola, el flujo de cambio de estado, el rechazo de `Mutation.cambiarEstadoPedido` por `GET /graphql` y el caso de Falla #3 del TP4.
  - **Tests que la cubren (`tests/graphql/015-cola-de-la-barra-api.http.test.ts`):**
    - `'CA-1: POST /graphql Query.pedidos responde UNAUTHENTICATED sin cookie sid, FORBIDDEN para CLIENTE y HTTP 200 para BARISTA, MOZO y ADMIN'`
    - `'CA-2: POST /graphql Mutation.cambiarEstadoPedido responde UNAUTHENTICATED sin sesion, FORBIDDEN para CLIENTE y MOZO, y rechaza ejecucion por GET /graphql'`
    - `'CA-4: POST /graphql Query.pedidos lista todos los pedidos en orden FIFO y filtra por mesaId y estado'`
    - `'CA-2: POST /graphql Mutation.cambiarEstadoPedido actualiza el estado con sesion de BARISTA y ADMIN y persiste en minusculas canonicas'`
    - `'CA-3: POST /graphql Mutation.cambiarEstadoPedido devuelve BAD_USER_INPUT ante transicion ilegal o id invalido y NOT_FOUND ante id inexistente'`
    - `'CA-6: POST /graphql Query.pedidos con payload SQLi en variable mesaId responde BAD_USER_INPUT con mensaje generico sin reflejar el payload'`

- [ ] **T-5: Verificación integral de calidad, coexistencia REST y seguridad**
  - **Comandos:** `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad`, `npm run check:security`.
  - **Criterio:** Cero `any`, cero cambios en `schema.graphql`, `tipos.ts`, `resolvers/index.ts`, `mesa.resolvers.ts`, `esquemaIdPedido`, rutas REST ni tests heredados; todas las suites (incluyendo `010`, `011`, `015`, `017`, `019`, `tests/pedidos.test.ts` y `tests/seguridad.test.ts`) en verde y controles críticos de `check:security` aprobados.

---

## Tabla de Equivalencias de Tests REST para Limpieza en Rama `020`

Esta tabla cubre los 2 tests restantes de `tests/pedidos.test.ts` asignados a la `015` por `specs/011-seguir-un-pedido/spec.md` y la fila 3 de `tests/seguridad.test.ts` asignada a la `015` por `specs/019-falla-31-sugerencias/tasks.md` (ambos archivos originales permanecen intactos hasta `feat/020-falla-32-tamano-y-limpieza-rest`):

| Archivo y nombre exacto del test REST existente | Qué verifica hoy | Equivalente en `015-cola-de-la-barra-api` / Estado para rama `020` |
|---|---|---|
| `tests/pedidos.test.ts` — `'GET /api/pedidos lista los pedidos de todas las mesas'` | Listado general de pedidos existentes de todas las mesas | Migrado a `Query.pedidos` (roles `BARISTA`/`MOZO`/`ADMIN`): **CA-4** en `tests/graphql/015-cola-de-la-barra-api.resolver.test.ts` (`'CA-4: Query.pedidos sin filtros devuelve todos los estados y pedidos con y sin mesa en orden FIFO, y filtra por mesaId, estado y ambos'`) y `.http.test.ts` (`'CA-4: POST /graphql Query.pedidos lista todos los pedidos en orden FIFO y filtra por mesaId y estado'`). |
| `tests/pedidos.test.ts` — `'el estado de un pedido se puede actualizar'` | Actualización de estado de un pedido existente | Migrado a `Mutation.cambiarEstadoPedido` (roles `BARISTA`/`ADMIN` con máquina de estados): **CA-2** en `tests/graphql/015-cola-de-la-barra-api.resolver.test.ts` (`'CA-2: Mutation.cambiarEstadoPedido ejecuta flujo completo PENDIENTE a ENTREGADO y cancelacion desde PENDIENTE para BARISTA y ADMIN, incluyendo pedido REST en abierto'`) y `.http.test.ts` (`'CA-2: POST /graphql Mutation.cambiarEstadoPedido actualiza el estado con sesion de BARISTA y ADMIN y persiste en minusculas canonicas'`). |
| `tests/seguridad.test.ts` — `'el filtro por mesa NO se puede ampliar con SQL'` *(fila 3 de `019`)* | Protección del filtro por mesa frente a payload SQLi `"' OR '1'='1"` | Migrado a `Query.pedidos(mesaId: $mesaId)` (coerción `Int` + `formatearErrorGraphQL` de `019` + SQL parametrizado): **CA-6** en `tests/graphql/015-cola-de-la-barra-api.unit.test.ts` (`'CA-6: listarPedidos y cambiarEstadoPedido ejecutan consultas SQL 100% parametrizadas sin interpolacion ni ANY'`), `.resolver.test.ts` (`'CA-6: Query.pedidos rechaza payload SQLi en variable mesaId para rol autorizado con BAD_USER_INPUT y mensaje generico sin reflejar entrada ni tocar la base'`) y `.http.test.ts` (`'CA-6: POST /graphql Query.pedidos con payload SQLi en variable mesaId responde BAD_USER_INPUT con mensaje generico sin reflejar el payload'`). |
