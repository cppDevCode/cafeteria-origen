# Plan técnico 010 — Crear pedido (`Mutation.crearPedido`)

## 1. Archivos a crear o modificar

| Archivo | Cambio |
|---|---|
| `docker/initdb/01-esquema.sql` | Agregar tabla `mesas (id SERIAL PRIMARY KEY, numero INTEGER NOT NULL UNIQUE)`, columna nullable `mesa_id INTEGER REFERENCES mesas(id)` en `pedidos` e índice `idx_pedidos_mesa_id`. |
| `src/inicializar.ts` | Exportar `MESAS_INICIALES = [1..10]` e insertarlas idempotentemente (`ON CONFLICT (numero) DO NOTHING`). |
| `src/tipos.ts` | Agregar `Mesa`, `EstadoPedidoDominio` (`'pendiente' \| 'en_preparacion' \| 'listo' \| 'entregado' \| 'cancelado'`) y propiedad opcional `mesa_id?: number \| null` en `Pedido`. |
| `codegen.ts` | Agregar `Pedido: '../../tipos#Pedido'`, `Mesa: '../../tipos#Mesa'` e `ItemPedido: '../../tipos#PedidoItem'` en `mappers`. Regenerar `src/graphql/generated/types.ts` con `npm run codegen`. |
| `src/services/pedidos.service.ts` | Mantener intactas las funciones REST heredadas (`crear`, `listar`, `obtenerConItems`, `cambiarEstado`) y agregar funciones para GraphQL: `crearPedido`, `obtenerMesaPorId`, `obtenerItemsPorPedido`, junto con las constantes de dominio (`MIN_ITEMS_PEDIDO`, `MAX_ITEMS_PEDIDO`, `MIN_CANTIDAD_ITEM`, `MAX_CANTIDAD_ITEM` y mensajes). |
| `src/graphql/resolvers/mesa.resolvers.ts` | *(Nuevo)* Field resolvers delgados para `Mesa` (`id`, `numero`). `Mesa.pedidos` se reserva para la rama `018` (Falla #30). |
| `src/graphql/resolvers/pedido.resolvers.ts` | *(Nuevo)* Esquemas `zod` estrictos (`esquemaNuevoPedido`, `esquemaItemPedido`, `esquemaIdMesa`, `esquemaIdProductoPedido`), traductor `estadoDominioAGraphQL`, `Mutation.crearPedido`, y field resolvers `Pedido.*` e `ItemPedido.*`. |
| `src/graphql/resolvers/index.ts` | Registrar `Pedido`, `ItemPedido`, `Mesa` y `...pedidoResolvers.Mutation` en `resolversBase`. |
| `src/graphql/schema.graphql` | **Sin cambios.** |
| `tests/graphql/010-crear-pedido.{unit,resolver,http}.test.ts` | *(Nuevos, fase roja)* Pirámide completa de tests cubriendo `CA-1` a `CA-9`. |

No se modifican rutas REST (`src/routes/pedidos.routes.ts`) ni sus tests (`tests/pedidos.test.ts`), ni `tests/graphql/017-administracion.*.test.ts`.

## 2. Base de datos y carga inicial

### `docker/initdb/01-esquema.sql`
```sql
CREATE TABLE IF NOT EXISTS mesas (
    id     SERIAL PRIMARY KEY,
    numero INTEGER NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS pedidos (
    id        SERIAL PRIMARY KEY,
    mesa      TEXT,
    mesa_id   INTEGER REFERENCES mesas(id),
    cliente   TEXT,
    estado    TEXT NOT NULL DEFAULT 'abierto',
    total     NUMERIC(12, 2) NOT NULL DEFAULT 0,
    creado_en TIMESTAMPTZ DEFAULT now()
);
...
CREATE INDEX IF NOT EXISTS idx_pedidos_mesa_id ON pedidos(mesa_id);
```

- `docker/initdb/02-usuario-aplicacion.sh` se ejecuta después de `01-esquema.sql` y ya concede `SELECT, INSERT, UPDATE, DELETE ON ALL TABLES` y `USAGE, SELECT ON ALL SEQUENCES` a `origen_app`, cubriendo `mesas` automáticamente.
- `pg-mem` ejecuta `01-esquema.sql` al crear el pool en `src/db.ts`, por lo que las tablas y FKs funcionan de forma idéntica en tests sin Docker y en PostgreSQL real.
- Mantener `mesa TEXT` nullable permite que los tests REST (`tests/pedidos.test.ts`) y los fixtures de `017-administracion` sigan insertando `mesa = '3'` o `mesa = '99'` sin requerir `mesa_id`.

### `src/inicializar.ts`
```ts
export const MESAS_INICIALES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

for (const numero of MESAS_INICIALES) {
  await db.query(
    `INSERT INTO mesas (numero)
     VALUES ($1)
     ON CONFLICT (numero) DO NOTHING`,
    [numero]
  );
}
```

## 3. Servicio (`src/services/pedidos.service.ts`)

### Tipos y constantes nuevas
```ts
export const MIN_ITEMS_PEDIDO = 1;
export const MAX_ITEMS_PEDIDO = 20;
export const MIN_CANTIDAD_ITEM = 1;
export const MAX_CANTIDAD_ITEM = 20;

export const MENSAJE_MESA_NO_ENCONTRADA = 'La mesa indicada no existe.';
export const MENSAJE_PRODUCTO_NO_DISPONIBLE =
  'Uno de los productos indicados no existe o no está disponible.';

export interface EntradaPedidoGraphQL {
  readonly mesaId: number | null;
  readonly items: readonly ItemPedido[];
}
```

### Funciones nuevas (100% SQL parametrizado)
1. `obtenerMesaPorId(id: number): Promise<Mesa | null>`:
   ```sql
   SELECT id, numero FROM mesas WHERE id = $1
   ```
2. `obtenerItemsPorPedido(pedidoId: number): Promise<PedidoItem[]>`:
   ```sql
   SELECT pi.*, pr.nombre AS producto_nombre
     FROM pedido_items pi
     JOIN productos pr ON pr.id = pi.producto_id
    WHERE pi.pedido_id = $1
    ORDER BY pi.id ASC
   ```
3. `crearPedido(entrada: EntradaPedidoGraphQL): Promise<Pedido>`:
   - Valida en profundidad (defensa en capas) longitud de `items` (`1..20`), cada `productoId` (`esIdValido`) y `cantidad` (`1..20`), lanzando `ErrorValidacion` con el mensaje canónico si se invoca directamente desde fuera del resolver.
   - Si `entrada.mesaId !== null`: busca la mesa con `obtenerMesaPorId(entrada.mesaId)`. Si no existe, lanza `ErrorValidacion(MENSAJE_MESA_NO_ENCONTRADA)`.
   - Antes de cualquier escritura, recorre `entrada.items`, busca cada producto activo con `SELECT * FROM productos WHERE id = $1 AND activo = true` (reutilizando `catalogo.obtenerActivo(item.productoId)` que ya retorna `ProductoConPrecio` calculado por `calcularPrecio()`). Si alguno devuelve `null`, lanza `ErrorValidacion(MENSAJE_PRODUCTO_NO_DISPONIBLE)`.
   - Calcula `total` sumando `fila.precioUnitario * fila.cantidad`.
   - Inserta en `pedidos`:
     ```sql
     INSERT INTO pedidos (mesa, mesa_id, cliente, estado, total)
     VALUES ($1, $2, NULL, 'pendiente', $3)
     RETURNING *
     ```
     pasando `[mesa ? String(mesa.numero) : null, mesa ? mesa.id : null, total]`.
   - Inserta cada renglón en `pedido_items (pedido_id, producto_id, cantidad, precio_unitario)` con `$1, $2, $3, $4`.
   - Devuelve la fila `Pedido` creada (`rows[0]`).

> Al validar mesa y todos los productos **antes** del primer `INSERT`, ningún fallo de entrada ni referencia inexistente deja filas huérfanas en `pedidos` o `pedido_items`.

## 4. Validación `zod` y Resolvers delgados

### Esquemas `zod` en `src/graphql/resolvers/pedido.resolvers.ts`
Siguiendo el patrón de `008` (`validarConZod<T>` exige tipo de entrada == tipo de salida, sin `.transform()`):

- `esquemaIdMesa`: `z.number({ invalid_type_error: MENSAJE_MESA_ID_INVALIDO }).int(MENSAJE_MESA_ID_INVALIDO).min(1, MENSAJE_MESA_ID_INVALIDO).max(MAX_ID_POSTGRES, MENSAJE_MESA_ID_INVALIDO)`
- `esquemaIdProductoPedido`: `z.string({ invalid_type_error: MENSAJE_PRODUCTO_ID_INVALIDO }).regex(/^[1-9][0-9]{0,9}$/, MENSAJE_PRODUCTO_ID_INVALIDO).refine((v) => Number(v) <= MAX_ID_POSTGRES, MENSAJE_PRODUCTO_ID_INVALIDO)`
- `esquemaCantidadItem`: `z.number({ invalid_type_error: MENSAJE_CANTIDAD_ITEM_INVALIDA }).int(MENSAJE_CANTIDAD_ITEM_INVALIDA).min(MIN_CANTIDAD_ITEM, MENSAJE_CANTIDAD_ITEM_INVALIDA).max(MAX_CANTIDAD_ITEM, MENSAJE_CANTIDAD_ITEM_INVALIDA)`
- `esquemaItemPedido`: `z.object({ productoId: esquemaIdProductoPedido, cantidad: esquemaCantidadItem }).strict(MENSAJE_INPUT_INVALIDO)`
- `esquemaNuevoPedido`: `z.object({ mesaId: esquemaIdMesa.nullish(), items: z.array(esquemaItemPedido, { invalid_type_error: MENSAJE_ITEMS_CANTIDAD_LISTA }).min(MIN_ITEMS_PEDIDO, MENSAJE_ITEMS_CANTIDAD_LISTA).max(MAX_ITEMS_PEDIDO, MENSAJE_ITEMS_CANTIDAD_LISTA) }).strict(MENSAJE_INPUT_INVALIDO)`

### Traductor de estado (`estadoDominioAGraphQL`)
Mapea de forma tipada (sin `any`):
- `'pendiente'` / `'abierto'` / `'PENDIENTE'` → `'PENDIENTE'`
- `'en_preparacion'` / `'preparando'` / `'EN_PREPARACION'` → `'EN_PREPARACION'`
- `'listo'` / `'LISTO'` → `'LISTO'`
- `'entregado'` / `'ENTREGADO'` → `'ENTREGADO'`
- `'cancelado'` / `'CANCELADO'` → `'CANCELADO'`
Ante un valor desconocido en DB lanza `Error` genérico (formateado como `INTERNAL_SERVER_ERROR` sin exponer datos internos).

### Resolvers (`pedido.resolvers.ts` y `mesa.resolvers.ts`)
- `Mutation.crearPedido`:
  1. Valida `args.input` con `validarConZod(esquemaNuevoPedido, args.input)`.
  2. Convierte `productoId` con `Number(item.productoId)` y delega en `crearPedido({ mesaId: entrada.mesaId ?? null, items })`.
  3. Si el servicio lanza `ErrorValidacion`, lo traduce a `errorEntradaInvalida(err.message)` (`BAD_USER_INPUT`).
- `Pedido`:
  - `id`: `(pedido) => String(pedido.id)`
  - `estado`: `(pedido) => estadoDominioAGraphQL(pedido.estado)`
  - `total`: `(pedido) => Number(pedido.total)`
  - `creadoEn`: `(pedido) => (pedido.creado_en instanceof Date ? pedido.creado_en.toISOString() : new Date(pedido.creado_en).toISOString())`
  - `mesa`: `async (pedido) => (pedido.mesa_id == null ? null : obtenerMesaPorId(pedido.mesa_id))`
  - `items`: `async (pedido) => obtenerItemsPorPedido(pedido.id)`
- `ItemPedido`:
  - `cantidad`: `(item) => item.cantidad`
  - `subtotal`: `(item) => Number(item.precio_unitario) * item.cantidad`
  - `producto`: `async (item) => { const p = await obtenerProducto(item.producto_id); if (!p) throw new Error('Producto de ítem no encontrado.'); return p; }` *(usa `catalogo.obtener`, no `obtenerActivo`, para que pedidos históricos no fallen si el producto luego se desactiva; devuelve `ProductoConPrecio` compatible con el mapper de la 009).*
- `Mesa` (`src/graphql/resolvers/mesa.resolvers.ts`):
  - `id`: `(mesa) => String(mesa.id)`
  - `numero`: `(mesa) => mesa.numero`
  - *(No define `Mesa.pedidos`: corresponde a `feat/018-falla-30-auth-campo`.)*

## 5. DataLoader

En esta rama `Pedido.mesa`, `Pedido.items` e `ItemPedido.producto` invocan directamente las funciones del servicio. Su reemplazo por `context.loaders` sin consultas N+1 pertenece a `feat/003-dataloader-sin-n-mas-1`, que sólo tendrá que sustituir la llamada dentro de estos tres *field resolvers* delgados.

## 6. Controles de seguridad

| Control | Aplicación |
|---|---|
| Falla #1–#4 (SQLi) | Todas las consultas en `pedidos.service.ts` e `inicializar.ts` usan `$1, $2...`; nunca interpolación `${...}` en SQL (aprobado por `SQLI-01` y `SQLI-02` de `check:security`). |
| Falla #5–#7 (XSS reflejado) | Todos los mensajes de error son constantes estáticas en castellano; ningún error refleja `mesaId`, `productoId` ni `cantidad`. |
| Falla #8 + Func. 1 (CSRF / GET) | `crearPedido` corre exclusivamente sobre `POST /graphql` con `csrfPrevention: true`; las mutaciones por `GET` se rechazan. |
| Falla #9 (Validación de entradas) | Límites estrictos en `zod` y en el servicio (`items` `1..20`, `cantidad` entero `1..20`, IDs enteros positivos `<= 2147483647`, productos activos). |
| Precio único del dominio | `precio_unitario` y `total` salen únicamente de `calcularPrecio()`; `.strict()` rechaza cualquier campo `precio`/`total` inyectado en el input. |
| Falla #30 (Auth de campo) | No se expone `Mesa.pedidos` sin control de rol; su implementación protegida queda para la 018. |
| Cero `any` | Mappers de Codegen para `Pedido`, `Mesa`, `ItemPedido` y `Producto` garantizan tipado estricto en todos los resolvers. |

## 7. Riesgos y mitigaciones

- **Convivencia con REST y 017:** agregar `mesa_id` como columna nullable (en vez de renombrar o alterar `mesa TEXT`) evita romper `tests/pedidos.test.ts`, `tests/seguridad.test.ts` y los `INSERT INTO pedidos (mesa, ...)` de `017-administracion`.
- **Valores `NUMERIC` de PostgreSQL / `pg-mem`:** `total` y `precio_unitario` llegan como `string | number`; se normalizan con `Number(...)` en los *field resolvers* para respetar `Int!` del contrato SDL.
- **Limpieza de datos en tests:** cada test de resolver/HTTP que inserte pedidos en `pg-mem` (o un producto inactivo temporal) debe borrarlos en `afterEach`/`afterAll` para no afectar el conteo o reportes de otras suites.
