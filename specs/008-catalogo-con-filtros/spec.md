# Especificación 008 — Catálogo con filtros (`Query.productos` y `Query.producto`)

## 1. Resumen

Funcionalidad 2 del TP Final. Expone el catálogo de Cafetería Origen por `POST /graphql` reutilizando el dominio del TP4 (`src/services/catalogo.service.ts` y `calcularPrecio()` de `src/catalogo.ts`):

1. `Query.productos(filtro)` lista **únicamente productos activos** que cumplan **todos** los criterios recibidos (`tipo`, `origen`, `texto`, `precioMax`). Es una query **pública** (no exige sesión).
2. `Query.producto(id)` devuelve un producto o `null` si no existe (nunca un error `INTERNAL_SERVER_ERROR`).

Reglas de dominio y seguridad:

- El precio sale **exclusivamente** de `calcularPrecio()`. Ni el resolver ni el cliente lo recalculan.
- Todo filtro viaja a PostgreSQL con marcadores posicionales `$1, $2...` (Falla #2 del TP4). Prohibido interpolar `${...}` en SQL.
- `filtro.precioMax` se aplica sobre el **precio calculado** (`precio_base + gramos × precio_por_gramo`), expresado en pesos enteros.
- `filtro.origen` se corresponde con la columna `variedad` (`Brasil`, `Colombia`, `Etiopía`). Se compara por igualdad exacta (parametrizada).
- `filtro.texto` busca (sin distinguir mayúsculas) en `nombre` y `descripcion` con `ILIKE` parametrizado y un refinamiento literal posterior, de modo que los comodines `%` y `_` ingresados por el usuario se traten como texto literal (comportamiento idéntico en pg-mem y PostgreSQL real; no se usa `ESCAPE`).
- `TipoProducto` de GraphQL se traduce al dominio con un traductor tipado: `EXPRESO ↔ 'espresso'`, `FILTRADO ↔ 'filtrado'`, `PASTELERIA ↔ 'pasteleria'`.
- Ningún mensaje de error refleja la entrada del usuario (regla anti-XSS #5–#7).
- Los resolvers son delgados: validan con `zod`, delegan en el servicio y traducen el resultado/error al contrato SDL.

### Alcance y límites con otras ramas

| Tema | Rama responsable |
|---|---|
| Resolvers de campo `Producto.variedad`, `Producto.tamanio`, `Producto.gramosCafe` y pruebas del precio exacto de cada producto | `feat/009-precio-del-dominio` |
| Paginación con `limit` máximo y costo de consulta | `feat/013-falla-28-costo` |
| DataLoader de productos para `ItemPedido.producto` | `feat/003-dataloader-sin-n-mas-1` |
| Rutas REST `GET /api/productos*` | Se **conservan** (no se tocan) hasta `feat/020-falla-32-tamano-y-limpieza-rest`; por eso `tests/productos.test.ts` queda intacto y se agrega su equivalente GraphQL |

## 2. Contrato SDL (`src/graphql/schema.graphql`)

El contrato ya existe desde `001-endpoint-unico-graphql`. **Esta especificación no modifica el SDL**; lo cita como referencia:

```graphql
enum TipoProducto {
  EXPRESO
  FILTRADO
  PASTELERIA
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

input FiltroProductos {
  tipo: TipoProducto
  origen: String
  texto: String
  precioMax: Int
}

type Query {
  productos(filtro: FiltroProductos): [Producto!]!
  producto(id: ID!): Producto
}
```

En esta rama se resuelven `Query.productos`, `Query.producto`, devolviendo `id`, `nombre`, `tipo` y `precio` mediante un mapeador puro `aProductoGraphQL`. Los campos `tamanio`, `gramosCafe` y `variedad` quedan en `null` hasta la especificación 009, que los resuelve.

## 3. Criterios de Aceptación

- **CA-1:** **Dado** el catálogo sembrado con productos activos e inactivos, **Cuando** se ejecuta `productos(filtro: { tipo, origen, texto, precioMax })` combinando los cuatro criterios, **Entonces** devuelve únicamente los productos **activos** que cumplen **todos** (conjunción) y la consulta SQL es 100% parametrizada.
- **CA-2:** **Dado** el catálogo sembrado, **Cuando** se ejecuta `productos` sin `filtro` (o con `filtro: {}`), **Entonces** devuelve todos los productos activos y **no** devuelve los inactivos, con el `precio` de cada uno igual al de `calcularPrecio()`.
- **CA-3:** **Dado** un `filtro.tipo` con un valor del enum (`EXPRESO`, `FILTRADO`, `PASTELERIA`), **Cuando** se ejecuta `productos`, **Entonces** el servicio recibe el tipo de dominio equivalente (`espresso`, `filtrado`, `pasteleria`) y cada producto devuelto expone `tipo` con el valor del enum GraphQL correspondiente.
- **CA-4:** **Dado** un `filtro.texto` con comodines (`%`, `_`) o un `filtro.texto`/`filtro.origen` con un intento de inyección SQL (`' OR 1=1 --`, `'; DROP TABLE productos; --`), **Cuando** se ejecuta `productos`, **Entonces** el valor se trata como literal inocuo: devuelve lista vacía (o sólo coincidencias literales) y la tabla `productos` permanece intacta.
- **CA-5:** **Dado** un `filtro` inválido (`precioMax` negativo, `texto` o `origen` de más de 100 caracteres, `texto` o `origen` vacío o sólo espacios, `precioMax` mayor a 1.000.000), **Cuando** se ejecuta `productos`, **Entonces** falla con `extensions.code: "BAD_USER_INPUT"`, mensaje en castellano que no refleja la entrada, y no se ejecuta ninguna consulta SQL.
- **CA-6:** **Dado** un `id` de producto activo existente, **Cuando** se ejecuta `producto(id)`, **Entonces** devuelve ese producto con `id`, `nombre`, `tipo` y `precio` (de `calcularPrecio()`).
- **CA-7:** **Dado** un `id` con formato válido pero inexistente, o perteneciente a un producto inactivo, **Cuando** se ejecuta `producto(id)`, **Entonces** devuelve `null` sin errores (nunca `INTERNAL_SERVER_ERROR`).
- **CA-8:** **Dado** un `id` que no es un entero positivo o excede el máximo de `INTEGER` de PostgreSQL (`2147483647`) (`"abc"`, `"-1"`, `"1.5"`, `"1; DROP TABLE"`, `"2147483648"`, `"9999999999"`, vacío), **Cuando** se ejecuta `producto(id)`, **Entonces** falla con `BAD_USER_INPUT` sin consultar la base de datos ni reflejar el valor recibido.
- **CA-9:** **Dado** un usuario **anónimo** (sin cookie `sid`), **Cuando** ejecuta `productos` y `producto`, **Entonces** ambas operaciones responden normalmente (catálogo público) por `POST /graphql` con HTTP 200.

## 4. Casos de Error Esperados

| Escenario | `extensions.code` | Mensaje en castellano |
|---|---|---|
| `filtro.tipo` fuera del enum | `BAD_USER_INPUT` | `"El tipo de producto no es válido."` |
| `filtro.precioMax` negativo, no entero o mayor a 1.000.000 | `BAD_USER_INPUT` | `"El precio máximo debe ser un entero entre 0 y 1000000."` |
| `filtro.texto` vacío/sólo espacios o de más de 100 caracteres | `BAD_USER_INPUT` | `"El texto de búsqueda debe tener entre 1 y 100 caracteres."` |
| `filtro.origen` vacío/sólo espacios o de más de 100 caracteres | `BAD_USER_INPUT` | `"El origen debe tener entre 1 y 100 caracteres."` |
| `producto(id)` con `id` que no es entero positivo o supera `2147483647` | `BAD_USER_INPUT` | `"El identificador del producto no es válido."` |
| `producto(id)` inexistente o inactivo | *(sin error, devuelve `null`)* | — |
| Falla inesperada de base de datos | `INTERNAL_SERVER_ERROR` | `"Ocurrió un error interno."` |

`UNAUTHENTICATED` y `FORBIDDEN` no aplican: ambas queries son públicas.

## 5. Trazabilidad con el plan del equipo

| Criterio del plan (`docs/Planificacion.md`, rama 2.1) | Criterio de esta spec |
|---|---|
| `CA-1` filtros combinados parametrizados, sólo activos | CA-1, CA-2, CA-3 |
| `CA-2` `producto(id)` existente o `null` | CA-6, CA-7, CA-8 |
| `CA-3` inyección SQL en `texto`/`origen` inocua | CA-4 |
| Validación `zod` de `FiltroProductos` | CA-5 |
| Query pública | CA-9 |
