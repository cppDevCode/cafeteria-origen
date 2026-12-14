# Plan técnico 008 — Catálogo con filtros

## 1. Archivos a tocar

| Archivo | Cambio |
|---|---|
| `src/services/catalogo.service.ts` | Extender `listar()` con `origen` y `precioMax`, agregar `obtenerActivo(id)`. REST sigue usando `listar({ tipo, variedad, q })` sin cambios de comportamiento. |
| `src/graphql/resolvers/producto.resolvers.ts` *(nuevo)* | `Query.productos`, `Query.producto`, `Producto.tipo`, `Producto.id`. Esquemas `zod` y traductor `TipoProducto`. |
| `src/graphql/resolvers/index.ts` | Registrar `productoResolvers` (Query y tipo `Producto`). |
| `src/graphql/schema.graphql` | **Sin cambios.** |
| `tests/graphql/008-catalogo-con-filtros.{unit,resolver,http}.test.ts` | Pirámide de tests (fase roja). |

No se tocan `src/routes/productos.routes.ts` ni `tests/productos.test.ts` (REST coexiste hasta la rama 020).

## 2. Servicio (`catalogo.service.ts`)

```ts
export interface FiltrosCatalogo {
  tipo?: string;
  variedad?: string;   // REST
  q?: string;          // REST
  origen?: string;     // GraphQL (igualdad exacta sobre variedad)
  texto?: string;      // GraphQL (ILIKE con comodines escapados)
  precioMax?: number;  // GraphQL (sobre precio calculado)
}
```

- SQL siempre con `$n`. Se arma la lista `params` y se concatena sólo el **índice** (`$${params.length}`), nunca el valor.
- `texto`: se escapan `\`, `%` y `_` y se usa `ILIKE $n ESCAPE '\'` sobre `nombre` y `descripcion`.
- `precioMax`: el precio depende de `calcularPrecio()` (regla única de dominio), por lo que **no se duplica la fórmula en SQL**: se filtra en memoria sobre `calcularPrecio(p) <= precioMax` tras traer los candidatos ya filtrados por SQL. El catálogo es acotado (la paginación llega en la 013).
- `obtenerActivo(id: number)`: `SELECT * FROM productos WHERE id = $1 AND activo = true`, devuelve `ProductoConPrecio | null`.

## 3. Resolvers (`producto.resolvers.ts`) — ultradelgados

```ts
const esquemaFiltroProductos = z.object({
  tipo: z.enum(['EXPRESO', 'FILTRADO', 'PASTELERIA']).nullish(),
  origen: z.string().trim().min(1, MSG_ORIGEN).max(100, MSG_ORIGEN).nullish(),
  texto: z.string().trim().min(1, MSG_TEXTO).max(100, MSG_TEXTO).nullish(),
  precioMax: z.number().int(MSG_PRECIO).min(0, MSG_PRECIO).max(1_000_000, MSG_PRECIO).nullish(),
}).strict();

const esquemaIdProducto = z.string().regex(/^[1-9][0-9]{0,9}$/, MSG_ID).transform(Number);
```

- `Query.productos`: `validarConZod(esquemaFiltroProductos, args.filtro ?? {})` → traducir tipo → `listar(...)`.
- `Query.producto`: `validarConZod(esquemaIdProducto, args.id)` → `obtenerActivo(id)` → `null` si no existe.
- `Producto.tipo`: traductor tipado `Record<TipoDominio, TipoProductoGraphQL>`.
- `Producto.id`: `String(fila.id)`.
- Sin `any`, sin SQL ni cálculo de precio en el resolver. Los mensajes de error son constantes: no reflejan la entrada.
- Se usa `Resolvers<ContextoGraphQL>` generado por Codegen (el SDL no cambia, no hace falta regenerar tipos).

## 4. DataLoader

No interviene en esta rama (no hay relaciones N+1 en `productos`). `ItemPedido.producto` se resolverá con loaders en la 003.

## 5. Seguridad

| Control | Aplicación |
|---|---|
| Falla #2 (SQLi) | Parámetros `$n` + `ESCAPE` de comodines; test con `' OR 1=1 --` y `'; DROP TABLE...` |
| Falla #5–#7 (XSS) | Errores constantes sin eco de entrada |
| Falla #9–#10 (validación) | `zod` estricto (`.strict()`), límites de longitud y rango |
| Falla #21–#22 | Errores inesperados pasan por `formatearErrorGraphQL` → `INTERNAL_SERVER_ERROR` genérico |
| Precio único | `calcularPrecio()` es la única fuente (test de igualdad contra la función) |
| Catálogo público | Sin `exigirAutenticacion`; documentado y cubierto por CA-9 |

## 6. Riesgos

- `precioMax` en memoria: aceptable por el tamaño del catálogo; la 013 agrega paginación.
- Los filtros GraphQL coexisten con los de REST en la misma función: se mantiene `FiltrosCatalogo` retrocompatible para no romper `tests/productos.test.ts`.
