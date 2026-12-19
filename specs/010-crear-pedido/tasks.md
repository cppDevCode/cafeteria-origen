# Tareas 010 — Crear pedido (`Mutation.crearPedido`)

Convención de tests: cada `it()` lleva el prefijo `CA-N:` de `spec.md`.

- [ ] **T-1: Esquema de base de datos, tipos de dominio y carga inicial de mesas**
  - **Archivos:** `docker/initdb/01-esquema.sql`, `src/inicializar.ts`, `src/tipos.ts`.
  - **Tests (`tests/graphql/010-crear-pedido.unit.test.ts`):**
    - `'CA-9: inicializarBase carga las mesas 1 a 10 de forma idempotente sin duplicados'`

- [ ] **T-2: `mappers` en Codegen y regeneración de tipos**
  - **Archivos:** `codegen.ts`, `src/graphql/generated/types.ts` (autogenerado).
  - **Verificación:** `npm run codegen` + `npm run typecheck` sin errores y sin `any`.

- [ ] **T-3: Esquemas `zod` y traductor de estado de pedido**
  - **Archivo:** `src/graphql/resolvers/pedido.resolvers.ts`
  - **Tests (`tests/graphql/010-crear-pedido.unit.test.ts`):**
    - `'CA-3: esquemaNuevoPedido rechaza lista de items vacia o mayor a 20 con BAD_USER_INPUT'`
    - `'CA-4: esquemaNuevoPedido rechaza cantidad 0, negativa, 21 o decimal con BAD_USER_INPUT'`
    - `'CA-5: esquemaNuevoPedido rechaza mesaId y productoId invalidos o fuera de INT4 sin reflejar la entrada'`
    - `'CA-1: estadoDominioAGraphQL traduce estados canonicos y heredados de REST al enum GraphQL'`

- [ ] **T-4: Servicio de pedidos para GraphQL (`crearPedido`, `obtenerMesaPorId`, `obtenerItemsPorPedido`)**
  - **Archivo:** `src/services/pedidos.service.ts`
  - **Tests (`tests/graphql/010-crear-pedido.unit.test.ts`):**
    - `'CA-1: crearPedido persiste el pedido en estado pendiente con mesa_id y total calculado por calcularPrecio()'`
    - `'CA-2: crearPedido sin mesaId guarda mesa_id en null para retirar en barra'`
    - `'CA-6: crearPedido rechaza mesaId inexistente sin insertar filas en pedidos ni pedido_items'`
    - `'CA-7: crearPedido rechaza productoId inexistente o producto inactivo sin dejar escrituras parciales'`
    - `'CA-9: crearPedido y obtenerMesaPorId ejecutan consultas SQL 100% parametrizadas'`

- [ ] **T-5: Resolvers `pedido.resolvers.ts`, `mesa.resolvers.ts` y registro en `index.ts`**
  - **Archivos:** `src/graphql/resolvers/pedido.resolvers.ts`, `src/graphql/resolvers/mesa.resolvers.ts`, `src/graphql/resolvers/index.ts`.
  - **Tests (`tests/graphql/010-crear-pedido.resolver.test.ts`):**
    - `'CA-1: crearPedido con mesaId 4, 2 expresos medianos Colombia y 1 muffin crea pedido PENDIENTE con total 17220'`
    - `'CA-2: crearPedido sin mesaId crea pedido PENDIENTE para retirar en barra con mesa null'`
    - `'CA-3: crearPedido rechaza items vacios y mas de 20 items con BAD_USER_INPUT en castellano'`
    - `'CA-4: crearPedido rechaza cantidad 0, negativa y 21 con BAD_USER_INPUT en castellano'`
    - `'CA-5: crearPedido rechaza mesaId y productoId invalidos sin reflejar la entrada ni tocar la base'`
    - `'CA-6: crearPedido rechaza mesaId inexistente con BAD_USER_INPUT sin crear registros'`
    - `'CA-7: crearPedido rechaza productoId inexistente o producto inactivo con BAD_USER_INPUT sin escrituras parciales'`

- [ ] **T-6: Integración HTTP contra `POST /graphql` (y rechazo por `GET`)**
  - **Tests (`tests/graphql/010-crear-pedido.http.test.ts`):**
    - `'CA-8: cliente anonimo crea un pedido con mesa por POST /graphql con HTTP 200 y total 17220'`
    - `'CA-2: cliente anonimo crea un pedido para retirar en barra sin mesaId por POST /graphql'`
    - `'CA-4: POST /graphql rechaza cantidad invalida (0, decimal, 21) con BAD_USER_INPUT en castellano'`
    - `'CA-8: GET /graphql rechaza la mutacion crearPedido sin crear ningun pedido'`

- [ ] **T-7: Verificación integral de calidad**
  - `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:seguridad`, `npm run check:security` en verde.
