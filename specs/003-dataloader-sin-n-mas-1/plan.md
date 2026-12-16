# Plan Técnico 003 — DataLoader sin Consultas N+1 (Funcionalidad 10)

## 1. Decisiones de Arquitectura

### 1.1 Funciones batch 100% parametrizadas en servicios

Se incorporan funciones de carga por lotes con SQL parametrizado (`= ANY($1)`) manteniendo intactas las funciones individuales existentes (`obtener`, `obtenerActivo`, `obtenerMesaPorId`, `obtenerItemsPorPedido`, `obtenerPedidoPorId`, `listarPedidos`) para preservar la compatibilidad con el resto de suites.

- **`src/services/catalogo.service.ts`:**
  - `obtenerProductosPorIds(ids: readonly number[]): Promise<ProductoConPrecio[]>`:
    - Deduplica con `Array.from(new Set(ids))`.
    - Si el arreglo deduplicado está vacío, retorna `[]` sin invocar `db.query`.
    - Ejecuta `SELECT * FROM productos WHERE id = ANY($1)` con parámetro `[unicos]` — sin filtrar `activo = true` para no romper pedidos históricos cuando un producto se desactiva con posterioridad.
    - Mapea cada fila añadiendo `precio: calcularPrecio(fila)` como única fuente de verdad del dominio.
- **`src/services/pedidos.service.ts`:**
  - `obtenerMesasPorIds(ids: readonly number[]): Promise<Mesa[]>`:
    - Deduplica `ids`; si está vacío retorna `[]` sin consultar DB.
    - Ejecuta `SELECT id, numero FROM mesas WHERE id = ANY($1)` con `[unicos]`.
  - `obtenerItemsPorPedidoIds(pedidoIds: readonly number[]): Promise<PedidoItem[]>`:
    - Deduplica `pedidoIds`; si está vacío retorna `[]` sin consultar DB.
    - Ejecuta:
      ```sql
      SELECT pi.*, pr.nombre AS producto_nombre
        FROM pedido_items pi
        JOIN productos pr ON pr.id = pi.producto_id
       WHERE pi.pedido_id = ANY($1)
       ORDER BY pi.id ASC
      ```
      con parámetro `[unicos]`.
  - `obtenerPedidosPorMesaIds(mesaIds: readonly number[]): Promise<Pedido[]>`:
    - Deduplica `mesaIds`; si está vacío retorna `[]` sin consultar DB.
    - Ejecuta `SELECT * FROM pedidos WHERE mesa_id = ANY($1) ORDER BY creado_en ASC, id ASC` con `[unicos]` (listo para ser consumido por `Mesa.pedidos` en la rama `018-falla-30-auth-campo`).

### 1.2 Adaptador `pg-mem` para `= ANY($N)` en `src/db.ts`

En el entorno de tests sin Docker (`NODE_ENV === 'test' && USE_REAL_DB !== 'true'`), `pg-mem@3.0.14` no castea correctamente arreglos numéricos en `WHERE col = ANY($1)`.

- Se agrega en `src/db.ts` el helper puro `adaptarAnyParaPgMem(sql: string, params?: readonly unknown[])` utilizado **exclusivamente** dentro del wrapper `poolMemoria.query`.
- Comportamiento del helper:
  - Recorre los marcadores posicionales `$N` de la consulta en orden.
  - Cuando detecta el patrón `=\s*ANY\s*\(\s*\$(\d+)(?:::[a-z0-9_]+\[\])?\s*\)` y el valor `params[N - 1]` es un `Array`:
    - Si el arreglo tiene elementos (`[10, 20]`), lo reemplaza por `IN ($k, $k+1)` añadiendo los valores al nuevo arreglo de parámetros posicionales (cero interpolación de datos en SQL, 100% parametrizado).
    - Si el arreglo está vacío, lo reemplaza por `IN (NULL)`.
  - Para el resto de marcadores `$M`, renumera el placeholder al índice correlativo en el nuevo arreglo de parámetros para mantener consistencia en consultas con múltiples parámetros.
- En PostgreSQL real (`poolReal`), este adaptador **nunca** se invoca: PostgreSQL ejecuta `= ANY($1)` nativamente aprovechando los índices existentes (`productos_pkey`, `mesas_pkey`, `idx_items_pedido`, `idx_pedidos_mesa_id`).
- Al espiar `db.query` con `vi.spyOn(db, 'query')`, el test observa la llamada original de servicio con `= ANY($1)` y su conteo exacto.

### 1.3 Fábrica de `DataLoader` por petición en `src/graphql/loaders.ts`

Se extienden `LoadersGraphQL` y `crearLoaders()` sin usar `any` ni singletons globales:

- **Helpers puros y genéricos:**
  - `alinearPorId<T extends { readonly id: number }>(ids: readonly number[], filas: readonly T[]): (T | null)[]`: construye un `Map<number, T>` por `fila.id` y proyecta `ids.map((id) => porId.get(id) ?? null)`, garantizando longitud y orden exactos respecto a las claves recibidas por `DataLoader`.
  - `agruparPorClave<T>(claves: readonly number[], filas: readonly T[], extraerClave: (fila: T) => number | null | undefined): T[][]`: agrupa en un `Map<number, T[]>` preservando el orden de `filas` y proyecta `claves.map((clave) => grupos.get(clave) ?? [])`.
- **Contrato `LoadersGraphQL`:**
  ```ts
  export interface LoadersGraphQL {
    readonly creadoEnMs: number;
    readonly productoPorId: DataLoader<number, ProductoConPrecio | null>;
    readonly mesaPorId: DataLoader<number, Mesa | null>;
    readonly itemsPorPedidoId: DataLoader<number, readonly PedidoItem[]>;
    readonly pedidosPorMesaId: DataLoader<number, readonly Pedido[]>;
  }
  ```
- Cada invocación a `crearLoaders()` retorna cuatro instancias nuevas de `new DataLoader(...)`, manteniendo `creadoEnMs: Date.now()` por compatibilidad con tests previos.

### 1.4 Cableado en contexto y resolvers delgados

- **`src/graphql/contexto.ts`:** `crearContexto(req, res)` ya instancia `loaders: crearLoaders()` en cada petición HTTP, garantizando el aislamiento de caché entre usuarios y peticiones (`CA-2`).
- **`src/graphql/resolvers/pedido.resolvers.ts`:**
  - `Pedido.mesa`:
    ```ts
    mesa: async (pedido: Pedido, _args, context) =>
      pedido.mesa_id == null ? null : context.loaders.mesaPorId.load(pedido.mesa_id),
    ```
  - `Pedido.items`:
    ```ts
    items: async (pedido: Pedido, _args, context) => [
      ...(await context.loaders.itemsPorPedidoId.load(pedido.id)),
    ],
    ```
    *(Se retorna copia superficial para respetar el tipo `PedidoItem[]` generado por Codegen e impedir mutaciones accidentales sobre la caché interna del `DataLoader` durante el ciclo de la petición).*
  - `ItemPedido.producto`:
    ```ts
    producto: async (item: PedidoItem, _args, context) => {
      const producto = await context.loaders.productoPorId.load(item.producto_id);
      if (!producto) {
        throw new Error('Producto de ítem no encontrado.');
      }
      return producto;
    },
    ```
  - Se eliminan las importaciones no utilizadas (`obtener`, `obtenerMesaPorId`, `obtenerItemsPorPedido`) de `pedido.resolvers.ts`.
- **`src/graphql/resolvers/mesa.resolvers.ts`:** Permanece **sin modificaciones** en esta rama (`Mesa.pedidos` y su control de rol de Falla #30 se abordan en `018-falla-30-auth-campo`).

---

## 2. Archivos a Crear o Modificar

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `src/services/catalogo.service.ts` | Modificar | Agregar `obtenerProductosPorIds(ids)` con SQL parametrizado `= ANY($1)` y `calcularPrecio()`. |
| `src/services/pedidos.service.ts` | Modificar | Agregar `obtenerMesasPorIds`, `obtenerItemsPorPedidoIds` y `obtenerPedidosPorMesaIds` con SQL parametrizado `= ANY($1)`. |
| `src/db.ts` | Modificar | Agregar adaptador puro `adaptarAnyParaPgMem` en `poolMemoria.query` (solo entorno test en memoria). |
| `src/graphql/loaders.ts` | Modificar | Definir `alinearPorId`, `agruparPorClave`, `LoadersGraphQL` y `crearLoaders()` con los 4 `DataLoader`. |
| `src/graphql/resolvers/pedido.resolvers.ts` | Modificar | Delegar `Pedido.mesa`, `Pedido.items` e `ItemPedido.producto` en `context.loaders`. |
| `tests/graphql/003-dataloader-sin-n-mas-1.unit.test.ts` | Crear | Tests unitarios de funciones batch (`= ANY($1)`, vacíos, duplicados, `calcularPrecio()`, inactivos) y helpers/fábrica `loaders.ts`. |
| `tests/graphql/003-dataloader-sin-n-mas-1.resolver.test.ts` | Crear | Tests de `server.executeOperation` con 20 pedidos, `vi.spyOn(db, 'query')` (`<= 4` queries), deduplicación y aislamiento de `crearContexto`. |
| `tests/graphql/003-dataloader-sin-n-mas-1.http.test.ts` | Crear | Tests de integración HTTP (`supertest` contra `POST /graphql`) con 20 pedidos (`<= 4` queries) y dos peticiones independientes verificando cero caché compartida. |

---

## 3. Controles de Seguridad y Rendimiento Verificados

| Control / Riesgo | Mitigación en `003` | Verificación |
|---|---|---|
| **Inyección SQL (`SQLI-01` / `SQLI-02`)** | Todas las consultas batch usan `= ANY($1)` parametrizado; `adaptarAnyParaPgMem` usa solo placeholders `$k` sin `${...}`. | `CA-3`, `npm run check:security` (`37/37`) |
| **Fuga de caché entre sesiones/peticiones** | `crearLoaders()` se instancia fresco dentro de `crearContexto(req, res)` en cada petición HTTP; prohibidos singletons globales. | `CA-2` en suites `unit`, `resolver` y `http` |
| **Autorización en profundidad (Falla #30)** | No se expone `Mesa.pedidos` en `mesa.resolvers.ts` sin el guard de rol de `018`. | `CA-5` y revisión de diff |
| **Límites AST (Fallas #26, #27, #28)** | La consulta `pedidos` de 20 registros con `mesa` + `items { producto }` tiene profundidad `4 <= 6`, `0 <= 5` alias y costo `475 <= 1000`. | `CA-1`, `CA-5` en `http.test.ts` |
| **Fuente única de precios (`calcularPrecio`)** | `obtenerProductosPorIds` calcula `precio` exclusivamente mediante `calcularPrecio()`; los resolvers no recalculan precios. | `CA-1`, `CA-3` |
