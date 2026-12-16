# Plan técnico 011 — Seguir un pedido (`Query.pedido`)

## 1. Archivos a crear o modificar

| Archivo | Cambio |
|---|---|
| `src/services/pedidos.service.ts` | Agregar constante `MENSAJE_PEDIDO_ID_INVALIDO` y función `obtenerPedidoPorId(id: number): Promise<Pedido \| null>` con validación en capas (`esEnteroPostgresPositivo`) y consulta SQL 100% parametrizada (`SELECT * FROM pedidos WHERE id = $1`). |
| `src/graphql/resolvers/pedido.resolvers.ts` | Agregar `esquemaIdPedido`, `Query.pedido`, y exportar los helpers puros `totalDePedido`, `creadoEnDePedido` y `subtotalDeItem` usados por los *field resolvers* de `Pedido` e `ItemPedido`. |
| `src/graphql/resolvers/index.ts` | Registrar `...pedidoResolvers.Query` dentro de `resolversBase.Query`. |
| `src/graphql/schema.graphql` | **Sin cambios.** |
| `codegen.ts` | **Sin cambios** (los `mappers` de `Producto`, `Pedido`, `Mesa` e `ItemPedido` ya están configurados). |
| `tests/graphql/011-seguir-un-pedido.{unit,resolver,http}.test.ts` | *(Nuevos, fase roja)* Pirámide completa de tests cubriendo `CA-1` a `CA-7`, incluyendo la migración GraphQL de `tests/pedidos.test.ts`. |

No se modifican rutas REST (`src/routes/pedidos.routes.ts`) ni `tests/pedidos.test.ts`, ni se implementa `Mesa.pedidos` (reservado para `018`).

## 2. Servicio (`src/services/pedidos.service.ts`)

```ts
export const MENSAJE_PEDIDO_ID_INVALIDO =
  'El identificador del pedido no es válido.';

/** Obtiene un pedido por su identificador o `null` si no existe. */
export async function obtenerPedidoPorId(id: number): Promise<Pedido | null> {
  if (!esEnteroPostgresPositivo(id)) {
    throw new ErrorValidacion(MENSAJE_PEDIDO_ID_INVALIDO);
  }
  const { rows } = await db.query<Pedido>(
    'SELECT * FROM pedidos WHERE id = $1',
    [id]
  );
  return rows[0] ?? null;
}
```

- Defensa en capas: aunque el resolver valida con `esquemaIdPedido`, el servicio también acota `id` a entero en `1..2147483647` (`MAX_ID_POSTGRES`) para evitar que invocaciones directas disparen un error SQL de rango `INT4`.
- Reutiliza `obtenerMesaPorId(id)` y `obtenerItemsPorPedido(pedidoId)` incorporados en `010`, ambos con consultas parametrizadas `$1`.

## 3. Validación `zod` y Resolvers delgados (`src/graphql/resolvers/pedido.resolvers.ts`)

### Esquema `zod`
Siguiendo el patrón de `008` y `010` (`validarConZod<T>` exige entrada == salida):

```ts
export const esquemaIdPedido = z
  .string({ invalid_type_error: MENSAJE_PEDIDO_ID_INVALIDO })
  .regex(/^[1-9][0-9]{0,9}$/, MENSAJE_PEDIDO_ID_INVALIDO)
  .refine((valor) => Number(valor) <= MAX_ID_POSTGRES, MENSAJE_PEDIDO_ID_INVALIDO);
```

### Resolvers y helpers puros
```ts
export function totalDePedido(pedido: Pedido): number {
  return Number(pedido.total);
}

export function creadoEnDePedido(pedido: Pedido): string {
  return aIso8601(pedido.creado_en);
}

export function subtotalDeItem(item: PedidoItem): number {
  return Number(item.precio_unitario) * item.cantidad;
}
```

- `Query.pedido`:
  1. Valida `args.id` con `validarConZod(esquemaIdPedido, args.id)` y convierte con `Number(...)`.
  2. Delega en `obtenerPedidoPorId(id)` y retorna `Pedido | null`.
  3. No exige autenticación (consulta pública).
- `Pedido.mesa` y `Pedido.items`: sólo se ejecutan cuando la query GraphQL solicita esos campos (selección mínima verificada en `CA-7`).
- `ItemPedido.subtotal`: devuelve `subtotalDeItem(item)` usando `precio_unitario` persistido.
- `ItemPedido.producto`: sigue usando `catalogo.obtener(item.producto_id)` (no `obtenerActivo`) para garantizar que un producto desactivado posteriormente no rompa la consulta de pedidos históricos (`CA-5`), devolviendo `ProductoConPrecio` compatible con el mapper de la `009`.

### Registro en `src/graphql/resolvers/index.ts`
Se agrega `...pedidoResolvers.Query` al objeto `Query` de `resolversBase`.

## 4. DataLoader

En esta rama `Pedido.mesa`, `Pedido.items` e `ItemPedido.producto` invocan directamente al servicio; `feat/003-dataloader-sin-n-mas-1` los conectará a `context.loaders` sin alterar el contrato ni los tests de `011`.

## 5. Controles de seguridad

| Control | Aplicación |
|---|---|
| Falla #1–#4 (SQLi) | `obtenerPedidoPorId`, `obtenerMesaPorId` y `obtenerItemsPorPedido` usan exclusivamente `$1` (verificado con espía de `db.query` y `check:security`). |
| Falla #5–#7 (XSS reflejado) | `MENSAJE_PEDIDO_ID_INVALIDO` es una constante estática en castellano que nunca incluye el `id` enviado por el cliente. |
| Validación de entrada (`INT4`) | `esquemaIdPedido` + `esEnteroPostgresPositivo` rechazan cualquier valor no entero positivo o `> 2147483647` con `BAD_USER_INPUT` antes de consultar PostgreSQL. |
| Falla #30 (Auth de campo) | `Mesa.pedidos` no se expone en esta rama; se implementa protegido por rol en `feat/018-falla-30-auth-campo`. |
| Selección mínima | Test en fase resolver verifica que `pedido(id) { id estado total }` no dispara consultas a `mesas` ni `pedido_items`. |
| Cero `any` | Todos los resolvers están tipados mediante `Resolvers<ContextoGraphQL>` y los `mappers` de Codegen. |

## 6. Riesgos y mitigaciones

- **Limpieza de datos en tests:** todos los tests que creen pedidos o inserten/desactiven productos temporales deben eliminarlos en `afterEach` (`pedido_items` → `pedidos` → `productos`) para no afectar a otras suites (`017-administracion`, `008`, `009`).
- **Coexistencia con `tests/pedidos.test.ts`:** no se modifica ninguna función REST heredada ni se borra `tests/pedidos.test.ts`; se verifica con `npm run test:rest` antes de dar por cerrada la rama.
