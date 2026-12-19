# Tareas 003 — DataLoader sin Consultas N+1 (Funcionalidad 10)

Cada tarea detalla los archivos involucrados y el título exacto de los tests automatizados que verifican sus criterios de aceptación (`CA-1` a `CA-5`).

- [ ] **T-1: Implementar funciones batch parametrizadas en servicios y soporte `= ANY($1)` en `pg-mem`**
  - **Archivos:** `src/services/catalogo.service.ts`, `src/services/pedidos.service.ts`, `src/db.ts`.
  - **Tests que la cubren (`tests/graphql/003-dataloader-sin-n-mas-1.unit.test.ts`):**
    - `'CA-3: obtenerProductosPorIds consulta con = ANY($1), calcula precios con calcularPrecio() e incluye productos desactivados'`
    - `'CA-3: obtenerMesasPorIds, obtenerItemsPorPedidoIds y obtenerPedidosPorMesaIds consultan por lotes con = ANY($1) sin duplicados ni SQL interpolado'`
    - `'CA-3: las funciones batch devuelven [] sin ejecutar consultas SQL cuando reciben una lista vacía'`

- [ ] **T-2: Implementar helpers puros y fábrica `crearLoaders()` con 4 `DataLoader` frescos por petición**
  - **Archivos:** `src/graphql/loaders.ts`.
  - **Tests que la cubren (`tests/graphql/003-dataloader-sin-n-mas-1.unit.test.ts`):**
    - `'CA-3: alinearPorId y agruparPorClave preservan orden, longitud y valores por defecto ante claves repetidas o inexistentes'`
    - `'CA-4: crearLoaders agrupa y deduplica claves dentro de un mismo tick ejecutando una sola consulta batch por entidad'`
    - `'CA-2: llamadas sucesivas a crearLoaders crean instancias independientes que no comparten caché'`

- [ ] **T-3: Conectar `Pedido.mesa`, `Pedido.items` e `ItemPedido.producto` a `context.loaders`**
  - **Archivos:** `src/graphql/resolvers/pedido.resolvers.ts` (y `src/graphql/contexto.ts` ya conectado a `crearLoaders()`).
  - **Tests que la cubren (`tests/graphql/003-dataloader-sin-n-mas-1.resolver.test.ts`):**
    - `'CA-1: consultar 20 pedidos con mesa, items y producto ejecuta <= 4 consultas SQL usando = ANY($1)'`
    - `'CA-1: consultar pedidos para barra (mesa_id null) no consulta la tabla mesas y devuelve mesa null'`
    - `'CA-4: múltiples pedidos compartiendo mesas y productos deduplican los IDs en una única carga batch por entidad'`
    - `'CA-2: dos ejecuciones independientes con crearContexto distinto no comparten caché de DataLoader'`
    - `'CA-5: ItemPedido.producto resuelve productos históricos desactivados y enmascara error si el producto falta físicamente'`

- [ ] **T-4: Verificar el comportamiento end-to-end sobre `POST /graphql` (`supertest`) sin N+1 ni caché compartida**
  - **Archivos:** `tests/graphql/003-dataloader-sin-n-mas-1.http.test.ts`.
  - **Tests que la cubren:**
    - `'CA-1: POST /graphql con 20 pedidos con múltiples ítems, productos y mesas ejecuta <= 4 consultas SQL y devuelve precios exactos'`
    - `'CA-2: dos peticiones POST /graphql independientes no comparten caché y la segunda refleja actualizaciones en DB'`
    - `'CA-5: POST /graphql rechaza Query.pedidos para anónimo (UNAUTHENTICATED) y CLIENTE (FORBIDDEN) sin invocar loaders'`

- [ ] **T-5: Verificación integral de calidad, tipos, suites y seguridad (`CA-5`)**
  - **Comandos:** `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad`, `npm run check:security`.
