# Plan técnico 009 — Precio y datos de dominio del producto

## 1. Archivos a tocar

| Archivo | Cambio |
|---|---|
| `codegen.ts` | Agregar `mappers: { Producto: '../../tipos#ProductoConPrecio' }` (ruta relativa a `src/graphql/generated/`). Regenerar `src/graphql/generated/types.ts` con `npm run codegen`. |
| `src/graphql/resolvers/producto.resolvers.ts` | Agregar el bloque `Producto` (`tipo`, `precio`, `tamanio`, `gramosCafe`, `variedad`); eliminar `aProductoGraphQL`; `Query.productos`/`Query.producto` devuelven `ProductoConPrecio` directamente. |
| `src/graphql/resolvers/index.ts` | Registrar `Producto: productoResolvers.Producto` en `resolversBase`. |
| `src/services/catalogo.service.ts` | Función pura `obtenerVariedad(variedad)` → `{ nombre, descripcion } \| null` usando `NOTAS_ORIGEN`. |
| `src/graphql/schema.graphql` | **Sin cambios.** |
| `tests/graphql/008-catalogo-con-filtros.unit.test.ts` | Se elimina el único test transitorio `aProductoGraphQL` (ver spec §1, justificado en el PR). |
| `tests/graphql/009-precio-del-dominio.{unit,resolver,http}.test.ts` | Pirámide de tests (fase roja). |

No se tocan rutas REST ni sus tests.

## 2. Servicio (`catalogo.service.ts`)

```ts
export interface VariedadProducto { nombre: string; descripcion: string }

export function obtenerVariedad(variedad: string | null): VariedadProducto | null {
  if (variedad === null || !(variedad in NOTAS_ORIGEN)) return null;
  return { nombre: variedad, descripcion: NOTAS_ORIGEN[variedad as Variedad] };
}
```

El tipo `Variedad` del dominio se refina con una guarda de tipo (`esVariedad(valor): valor is Variedad`, sin `as` sobre `unknown` ni `any`) usando `Object.hasOwn(NOTAS_ORIGEN, valor)`. El precio no se recalcula: `listar()`/`obtenerActivo()` ya devuelven `precio` calculado con `calcularPrecio()`.

## 3. Resolvers (`producto.resolvers.ts`) — ultradelgados

```ts
export const productoResolvers: Resolvers<ContextoGraphQL> = {
  Query: { /* 008, ahora devuelven ProductoConPrecio sin mapeador */ },
  Producto: {
    tipo: (p) => tipoDominioAGraphQL(p.tipo),
    precio: (p) => p.precio,            // ya calculado por calcularPrecio() en el servicio
    tamanio: (p) => p.tamano,
    gramosCafe: (p) => p.gramos,
    variedad: (p) => obtenerVariedad(p.variedad),
  },
};
```

- `Producto.id` y `Producto.nombre` usan el resolver por defecto de Apollo (`id` numérico se serializa como `ID` texto).
- Sin `any`; padres tipados por el `mapper` (`ProductoConPrecio`).
- Sin SQL, sin cálculo de precio ni lógica de dominio en los resolvers.

## 4. DataLoader

No interviene: todos los campos se derivan de la fila ya cargada (sin consultas adicionales). `ItemPedido.producto` se resuelve con loaders en la 003/010/011.

## 5. Seguridad

| Control | Aplicación |
|---|---|
| Precio único (AGENTS §2.1) | Test que compara el `precio` de cada producto contra `calcularPrecio()` de su fila y contra los valores fijos de la consigna |
| Sin eco de entrada / sin datos internos | Los campos devueltos son del catálogo público; no se expone `precio_base`, `precio_por_gramo` ni `activo` |
| Falla #21–#22 | Dato inconsistente de DB (`variedad` desconocida) → `null`, nunca error interno ni stack |
| Selección mínima | CA-7 verifica que los *field resolvers* costosos no se ejecutan si el campo no se pide |

## 6. Riesgos

- `mappers` cambia el tipo generado `ResolversTypes['Producto']`: los resolvers de la 011 (`ItemPedido.producto`) deberán devolver `ProductoConPrecio`. Se documenta para esa rama.
- La eliminación de `aProductoGraphQL` toca un test de la 008: está declarado en la spec y se justifica en el PR.
