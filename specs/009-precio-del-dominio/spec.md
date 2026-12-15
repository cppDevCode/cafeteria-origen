# Especificación 009 — Precio y datos de dominio del producto (`Producto.*`)

## 1. Resumen

Funcionalidad 3 del TP Final. Completa el tipo `Producto` de GraphQL, que en la especificación 008 devolvía `tamanio`, `gramosCafe` y `variedad` en `null` de forma **transitoria** ("hasta la 009"). Ahora cada campo se resuelve con un *field resolver* delgado, a partir de la fila de dominio (`ProductoConPrecio`):

| Campo GraphQL | Origen en el dominio |
|---|---|
| `Producto.id` | `String(fila.id)` |
| `Producto.nombre` | `fila.nombre` |
| `Producto.tipo` | traductor tipado `'espresso' → EXPRESO`, `'filtrado' → FILTRADO`, `'pasteleria' → PASTELERIA` |
| `Producto.precio` | `fila.precio`, calculado **exclusivamente** por `calcularPrecio()` en `catalogo.service.ts` (`gramos × precio_por_gramo + precio_base`) |
| `Producto.tamanio` | `fila.tamano` (`null` en pastelería) |
| `Producto.gramosCafe` | `fila.gramos` (`null` en pastelería) |
| `Producto.variedad` | `{ nombre, descripcion }` con el origen y sus notas de cata (`NOTAS_ORIGEN` de `src/catalogo.ts`); `null` si el producto no tiene origen |

Reglas:

- Ni los resolvers ni el frontend recalculan precios: la única fuente es `calcularPrecio()`.
- Los campos se resuelven en `Producto.*` (no en el mapeador de las queries), de modo que cada vista pague sólo por lo que pide (ej. el menú público no solicita `gramosCafe`).
- La descripción de la variedad sale de `NOTAS_ORIGEN` (dominio), **no** de la columna `descripcion` del producto.
- Sin `any`: el tipo padre de `Producto` pasa a ser `ProductoConPrecio` mediante `mappers` en `codegen.ts`.

### Impacto sobre la especificación 008 (declarado y justificado)

La 008 fijó `aProductoGraphQL` como mapeador **transitorio** que dejaba `tamanio`, `gramosCafe` y `variedad` en `null` "hasta la 009" (CA-6 de `tests/graphql/008-catalogo-con-filtros.unit.test.ts`: `'CA-6: aProductoGraphQL mapea id, nombre, tipo y precio y deja tamanio, gramosCafe y variedad en null'`). Con `mappers` en Codegen, `Query.productos` y `Query.producto` devuelven directamente `ProductoConPrecio` y los campos salen de los *field resolvers*; por lo tanto:

- `aProductoGraphQL` se **elimina** y ese único test transitorio de la 008 se **reemplaza** por los tests CA-1 a CA-6 de esta especificación (que verifican los mismos campos con sus valores definitivos).
- La modificación se hace en el commit de test (rojo) de esta rama y se **justifica explícitamente en el PR** (regla de `AGENTS.md` §2.1 sobre tests obsoletos). El resto de los tests de la 008 permanece intacto.

## 2. Contrato SDL (`src/graphql/schema.graphql`)

El contrato ya existe desde `001-endpoint-unico-graphql`. **Esta especificación no modifica el SDL**; lo cita como referencia:

```graphql
type Variedad {
  nombre: String!
  descripcion: String!
}

type Producto {
  id: ID!
  tipo: TipoProducto!
  nombre: String!
  tamanio: String
  gramosCafe: Int
  variedad: Variedad
  precio: Int!
}
```

Cambio de infraestructura (no del contrato): `codegen.ts` agrega `mappers: { Producto: '../../tipos#ProductoConPrecio' }` y se regenera `src/graphql/generated/types.ts`.

## 3. Criterios de Aceptación

- **CA-1:** **Dado** el producto `"Espresso Mediano Colombia"` (`27 g × $180 + $2500`), **Cuando** se consulta su campo `precio` en GraphQL, **Entonces** devuelve exactamente `7360`, igual al valor de `calcularPrecio()` para esa fila.
- **CA-2:** **Dado** todo el catálogo activo sembrado, **Cuando** se consulta `productos { nombre precio }`, **Entonces** el `precio` de cada producto es igual a `calcularPrecio()` de su fila (ej. `Espresso Pocillo Brasil` = `5020`, `Espresso Taza grande Etiopía` = `11140`, `Filtrado Pocillo Brasil` = `4040`, `Muffin de chocolate` = `2500`, `Porción de torta selva negra` = `4200`).
- **CA-3:** **Dado** un café con origen (`Brasil`, `Colombia`, `Etiopía`), **Cuando** se solicita `variedad { nombre descripcion }`, **Entonces** devuelve el nombre del origen y la nota de cata de `NOTAS_ORIGEN` correspondiente (ej. `Colombia` → `"Acidez media, cuerpo equilibrado, notas cítricas y florales."`).
- **CA-4:** **Dado** un producto de pastelería (sin origen), **Cuando** se solicita `variedad`, `tamanio` y `gramosCafe`, **Entonces** los tres devuelven `null` sin errores.
- **CA-5:** **Dado** un café, **Cuando** se solicita `tamanio` y `gramosCafe`, **Entonces** devuelve el tamaño (`"Pocillo"`, `"Mediano"`, `"Taza grande"`) y los gramos de la fila (ej. `"Mediano"` y `27` para `Espresso Mediano Colombia`).
- **CA-6:** **Dado** un producto de cada tipo, **Cuando** se solicita `tipo`, **Entonces** devuelve el enum GraphQL correspondiente (`EXPRESO`, `FILTRADO`, `PASTELERIA`) y los traductores son inversos entre sí para los tres valores.
- **CA-7:** **Dado** una operación que **no** solicita `variedad`, `tamanio` ni `gramosCafe` (ej. menú público), **Cuando** se ejecuta `productos`, **Entonces** esos *field resolvers* no se invocan (no hay trabajo extra por campo no pedido) y la respuesta contiene sólo los campos solicitados.
- **CA-8:** **Dado** un usuario anónimo (sin cookie `sid`), **Cuando** consulta `productos` o `producto(id)` con todos los campos de `Producto` por `POST /graphql`, **Entonces** recibe HTTP 200 con los datos completos (catálogo público).

## 4. Casos de Error Esperados

Esta unidad no introduce entradas nuevas ni nuevos códigos de error: las validaciones de `filtro` e `id` siguen siendo las de la 008.

| Escenario | `extensions.code` | Mensaje en castellano |
|---|---|---|
| Filtro o id inválido en `productos`/`producto` | `BAD_USER_INPUT` | Los de la especificación 008 (sin cambios) |
| Producto con `variedad` fuera de `NOTAS_ORIGEN` (dato inconsistente en DB) | *(sin error, `variedad: null`)* | — |
| Falla inesperada de base de datos | `INTERNAL_SERVER_ERROR` | `"Ocurrió un error interno."` |

## 5. Trazabilidad con el plan del equipo

| Criterio del plan (`docs/Planificacion.md`, rama 2.2) | Criterio de esta spec |
|---|---|
| `CA-1`: `Espresso Mediano Colombia` → `precio` `7360` desde `calcularPrecio()` | CA-1, CA-2 |
| `CA-2`: café con origen → `variedad { nombre descripcion }`; pastelería → `null` | CA-3, CA-4 |
| Resolvers `Producto.precio`, `variedad`, `tamanio`, `gramosCafe` | CA-1 a CA-5, CA-7 |
| Traductores tipados de `enum TipoProducto` | CA-6 |
| Catálogo público | CA-8 |
