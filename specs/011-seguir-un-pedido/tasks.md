# Tareas 011 — Seguir un pedido (`Query.pedido`)

Convención de tests: cada `it()` lleva el prefijo `CA-N:` de `spec.md`.

- [ ] **T-1: Función `obtenerPedidoPorId` en `pedidos.service.ts`**
  - **Archivo:** `src/services/pedidos.service.ts`
  - **Tests (`tests/graphql/011-seguir-un-pedido.unit.test.ts`):**
    - `'CA-1: obtenerPedidoPorId devuelve la fila del pedido existente con sus campos de dominio'`
    - `'CA-3: obtenerPedidoPorId devuelve null cuando el id valido no existe en la base'`
    - `'CA-4: obtenerPedidoPorId rechaza ids no positivos o fuera de INT4 con ErrorValidacion'`
    - `'CA-7: obtenerPedidoPorId ejecuta consulta SQL 100% parametrizada'`

- [ ] **T-2: Validación `esquemaIdPedido` y helpers puros de `Pedido` / `ItemPedido`**
  - **Archivo:** `src/graphql/resolvers/pedido.resolvers.ts`
  - **Tests (`tests/graphql/011-seguir-un-pedido.unit.test.ts`):**
    - `'CA-4: esquemaIdPedido rechaza ids vacios, no numericos, no positivos, overflow INT4 y payloads SQLi/XSS sin reflejar la entrada'`
    - `'CA-5: subtotalDeItem, totalDePedido y creadoEnDePedido normalizan valores NUMERIC y fechas a Int e ISO 8601'`

- [ ] **T-3: Resolver `Query.pedido` y registro en `resolversBase`**
  - **Archivos:** `src/graphql/resolvers/pedido.resolvers.ts`, `src/graphql/resolvers/index.ts`.
  - **Tests (`tests/graphql/011-seguir-un-pedido.resolver.test.ts`):**
    - `'CA-1: cliente no autenticado ejecuta ConsultarPedido y recibe id, estado, total, creadoEn ISO 8601, mesa e items con subtotal y producto'`
    - `'CA-2: ConsultarPedido sobre pedido de barra devuelve mesa null con items y total correctos'`
    - `'CA-3: ConsultarPedido con id inexistente devuelve null sin errores'`
    - `'CA-4: ConsultarPedido con id invalido o fuera de INT4 falla con BAD_USER_INPUT sin reflejar la entrada ni tocar la base'`
    - `'CA-5: ConsultarPedido resuelve producto desactivado posteriormente, subtotal historico y todos los estados del ciclo'`
    - `'CA-6: escenarios migrados de tests/pedidos.test.ts coinciden exactamente con calcularPrecio() por cantidad'`
    - `'CA-7: ConsultarPedido sin seleccionar mesa ni items no consulta las tablas mesas ni pedido_items'`

- [ ] **T-4: Integración HTTP anónima contra `POST /graphql`**
  - **Tests (`tests/graphql/011-seguir-un-pedido.http.test.ts`):**
    - `'CA-7: cliente anonimo consulta un pedido completo por POST /graphql con HTTP 200'`
    - `'CA-3: POST /graphql pedido con id inexistente devuelve data.pedido null con HTTP 200'`
    - `'CA-4: POST /graphql pedido con id invalido o XSS devuelve BAD_USER_INPUT sin reflejar la entrada'`
    - `'CA-6: flujo HTTP crearPedido seguido de ConsultarPedido replica los casos de tests/pedidos.test.ts'`

- [ ] **T-5: Verificación integral de calidad**
  - `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad`, `npm run check:security` en verde.
