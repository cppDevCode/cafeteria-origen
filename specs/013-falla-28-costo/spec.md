# Especificación 013 — Falla #28: Consultas Costosas y Paginación Acotada (`limiteDeCosto` + `limit`)

## 1. Resumen

Mitigación de la **Falla #28 — Consultas costosas / DoS por complejidad sin acotar** en la API GraphQL de Cafetería Origen (Ola 3).

Aunque la Falla #26 limita la cantidad de alias (`<= 5`) y la Falla #27 limita la profundidad (`<= 6`), un atacante aún puede provocar denegación de servicio con consultas **anchas o combinatorias** de profundidad `<= 6` y `<= 5` alias: por ejemplo, anidando múltiples listados (`pedidos { mesa { pedidos { items { producto { nombre } } } } }`), pidiendo varios listados pesados en la misma operación o enviando páginas sin tope (`limit: 500`).

Objetivos de esta unidad:

1. Implementar en `src/graphql/seguridad.ts` la regla de validación AST `limiteDeCosto(maxCosto = 1000)` (`MAX_COSTO_CONSULTA = 1000`) que estima estáticamente el costo de cada operación a partir del esquema GraphQL (tipos escalares, objetos y listados multiplicados por su factor de cardinalidad), **antes de ejecutar cualquier resolver o consultar la base de datos**.
2. Fijar el código de error de exceso de costo en **`TOO_MANY_REQUESTS`** — justificado directamente por `AGENTS.md` §5 (*"`TOO_MANY_REQUESTS`: Se superó el límite de intentos de login por cuenta/IP o el presupuesto de costo/alias"*) — reutilizando el puente `codigoSeguridad: 'TOO_MANY_REQUESTS'` de `formatearErrorGraphQL` para conservar el código y el mensaje `"La consulta supera el presupuesto máximo de costo permitido."` incluso en `NODE_ENV=production`.
3. Incorporar el argumento opcional `limit: Int` en las queries de lista del contrato SDL (`Query.productos`, `Query.pedidos`, `Query.resenas`, `Query.usuarios` y `Mesa.pedidos`), regenerar los tipos con `npm run codegen`, validar `limit` con `zod` (`esquemaLimiteListado`: entero `1..100`, defecto `50`) devolviendo `BAD_USER_INPUT` ante valores fuera de rango (ej. `limit: 500`), y aplicar el tope en los resolvers y servicios implementados (`productos`, `resenas`, `usuarios`).

### Modelo estático de costo (calibrado al dominio)

| Tipo de nodo en el esquema | Fórmula de costo |
|---|---|
| Campo escalar / enum / `__typename` | `1` (`COSTO_CAMPO_ESCALAR`) |
| Campo objeto compuesto (`pedido`, `mesa`, `producto`, `variedad`, `yo`, mutaciones) | `2 + costoHijos` (`COSTO_CAMPO_OBJETO`) |
| Campo de lista paginada (`productos`, `pedidos`, `resenas`, `usuarios`, `Mesa.pedidos`) | `5 + factor × costoHijos` (`COSTO_BASE_LISTA = 5`). `factor = Math.ceil(limit / 5)` si `limit` es literal entero válido en `1..100`; si se omite, viene por variable o está fuera de `1..100`, `factor = 10` (`FACTOR_LISTA_DEFECTO`, equivalente al tope por defecto `50`). |
| Campo de lista acotada sin `limit` (`Pedido.items`, `reportePorOrigen`) | `5 + 5 × costoHijos` (`FACTOR_LISTA_CORTA = 5`). |
| Fragmentos inline y nombrados | Se expanden sumando el costo de sus selecciones (con guardia `fragmentosEnCurso` contra ciclos). |

> **Por qué un `limit` fuera de `1..100` (ej. `500`) usa `FACTOR_LISTA_DEFECTO` en el AST:** así una consulta simple como `productos(limit: 500) { id nombre }` (costo `25 <= 1000`) no queda enmascarada por `TOO_MANY_REQUESTS` y llega a la validación `zod` devolviendo `BAD_USER_INPUT` con el mensaje de rango en castellano (`CA-4`).

Calibración verificada contra el dominio (`MAX_COSTO_CONSULTA = 1000`):
- `productos` con todos sus campos y `variedad`: `105` (permitido).
- `productos(limit: 100) { id nombre precio }`: `65` (permitido).
- `pedido(id)` completo (`mesa` + `items { producto { variedad } }`): `70` (permitido).
- `pedidos` completo (`003` DataLoader): `425` (permitido).
- `ColaDeLaBarra` (2 alias de `pedidos` con `mesa` + `items { producto }`): `850` (permitido).
- `pedidos { mesa { pedidos { items { producto { nombre } } } } }` (listados anidados, profundidad `6`, `0` alias): **`2075 > 1000`** (rechazado con `TOO_MANY_REQUESTS`).
- `pedidos(limit: 100)` con árbol completo de `mesa`, `items`, `producto` y `variedad`: **`1465 > 1000`** (rechazado con `TOO_MANY_REQUESTS`).
- 3 o más alias de listados completos combinados (`pedidos` + `productos` + `resenas`): **`> 2000`** (rechazado con `TOO_MANY_REQUESTS`).

### Alcance y límites con otras ramas

| Tema | Rama responsable |
|---|---|
| Regla AST `limiteDeCosto(1000)` en `seguridad.ts` + registro en `servidor.ts` + argumento `limit: Int` en `schema.graphql` + `esquemaLimiteListado` + paginación en `productos`, `resenas` y `usuarios` | `feat/013-falla-28-costo` *(esta rama)* |
| Uso de `esquemaLimiteListado` en `Query.pedidos` (aún no implementado) | `feat/015-cola-de-la-barra-api` *(Julieta)* |
| Uso de `esquemaLimiteListado` y autorización de rol en `Mesa.pedidos` (Falla #30) | `feat/018-falla-30-auth-campo` *(Julieta)* |
| Documentación de análisis y reflexión de Fallas #27 y #28 en `SEGURIDAD-GRAPHQL.md` | `docs/023-cierre-belardinelli` |

## 2. Contrato SDL (`src/graphql/schema.graphql`)

Esta especificación **agrega el argumento opcional `limit: Int`** a los campos de listado (retrocompatible con todas las operaciones existentes que no envían `limit`):

```graphql
type Mesa {
  id: ID!
  numero: Int!
  pedidos(estado: EstadoPedido, limit: Int): [Pedido!]!
}

type Query {
  productos(filtro: FiltroProductos, limit: Int): [Producto!]!
  producto(id: ID!): Producto
  pedido(id: ID!): Pedido
  pedidos(mesaId: Int, estado: EstadoPedido, limit: Int): [Pedido!]!
  resenas(limit: Int): [Resena!]!
  reportePorOrigen(desde: String, hasta: String): [ReporteOrigen!]!
  usuarios(limit: Int): [Usuario!]!
  yo: Usuario
}
```

Tras actualizar `src/graphql/schema.graphql`, se regenera `src/graphql/generated/types.ts` mediante `npm run codegen`.

## 3. Criterios de Aceptación

- **CA-1:** **Dada** una consulta GraphQL de profundidad `<= 6` y `<= 5` alias que combina múltiples listados pesados y campos relacionales o anida listados (`pedidos { mesa { pedidos { items { producto { nombre } } } } }`, o múltiples alias de listados completos) superando `MAX_COSTO_CONSULTA = 1000`, **Cuando** llega a `/graphql`, **Entonces** la regla AST `limiteDeCosto(1000)` la rechaza en fase de validación con `extensions.code: "TOO_MANY_REQUESTS"` y mensaje `"La consulta supera el presupuesto máximo de costo permitido."`, **sin ejecutar resolvers ni consultar la base de datos** y sin filtrar `codigoSeguridad` ni `stacktrace`.
- **CA-2:** **Dada** una consulta legítima del dominio (`productos`, `pedido(id)` completo, `resenas`, `usuarios`, o una consulta combinada tipo `ColaDeLaBarra` con dos listados de `pedidos`), **Cuando** se valida y ejecuta en `/graphql`, **Entonces** su costo estático es `<= 1000`, supera `limiteDeCosto` sin errores y devuelve los datos solicitados.
- **CA-3:** **Dada** una consulta que reparte selecciones costosas en fragmentos nombrados (incluyendo spreads repetidos) o fragmentos inline superando `1000`, **Cuando** se valida el AST, **Entonces** `limiteDeCosto` calcula el costo expandido y la rechaza con `TOO_MANY_REQUESTS`; y ante fragmentos cíclicos malformados corta la recursión sin desbordamiento de pila (`RangeError`).
- **CA-4:** **Dado** un argumento `limit` fuera del rango entero `1..100` (ej. `limit: 500`, `limit: 101`, `limit: 0`, `limit: -5`) en `productos(limit)`, `resenas(limit)` o `usuarios(limit)`, **Cuando** se ejecuta la consulta, **Entonces** es rechazada por `zod` con `extensions.code: "BAD_USER_INPUT"` y mensaje `"El límite de resultados debe ser un entero entre 1 y 100."` sin reflejar el valor ingresado ni consultar la base (y ante `1.5` o `> 2147483647` enviados por variables GraphQL, `formatearErrorGraphQL` devuelve `BAD_USER_INPUT` con `MENSAJE_VARIABLES_INVALIDAS`).
- **CA-5:** **Dado** un `limit` entero válido en `1..100` (ej. `productos(limit: 3)`, `productos(filtro: { precioMax: 6000 }, limit: 2)`, `resenas(limit: 2)`, `usuarios(limit: 2)`), **Cuando** se ejecuta la consulta, **Entonces** devuelve como máximo `limit` resultados (en `productos`, aplicando `limit` tras los filtros `texto`/`precioMax`); y si se omite `limit` o es `null`, aplica el tope por defecto `50`.
- **CA-6:** **Dado** `NODE_ENV=production`, **Cuando** llega una consulta que supera el presupuesto de costo a `POST /graphql`, **Entonces** `formatearErrorGraphQL` conserva `extensions.code: "TOO_MANY_REQUESTS"` y `"La consulta supera el presupuesto máximo de costo permitido."` sin revelar nombres de campos, `codigoSeguridad` ni `stacktrace`; y en `Query.usuarios(limit)` el control de autenticación/rol (`UNAUTHENTICATED`/`FORBIDDEN`) sigue ejecutándose antes de validar `limit`.

## 4. Casos de Error Esperados

| Escenario | `extensions.code` | Mensaje en castellano |
|---|---|---|
| Operación GraphQL cuyo costo estático supera `1000` (directa o expandiendo fragmentos) | `TOO_MANY_REQUESTS` | `"La consulta supera el presupuesto máximo de costo permitido."` |
| Argumento `limit` entero fuera de `1..100` (`0`, `-5`, `101`, `500`) | `BAD_USER_INPUT` | `"El límite de resultados debe ser un entero entre 1 y 100."` |
| Argumento `limit` decimal (`1.5`) o `> 2147483647` en variables GraphQL | `BAD_USER_INPUT` | `"Los datos enviados en las variables de la consulta no son válidos."` |
| `usuarios(limit)` sin sesión o sin rol `ADMIN` | `UNAUTHENTICATED` / `FORBIDDEN` | Mensajes estándar de `exigirRol` |

## 5. Trazabilidad con el plan del equipo

| Criterio del plan (`docs/Planificacion.md`, rama 2.6) | Criterio de esta spec |
|---|---|
| `CA-1`: consulta que combina múltiples listados pesados y campos relacionales superando el presupuesto máximo → rechazada antes de ejecutar (`TOO_MANY_REQUESTS`, justificado por `AGENTS.md` §5) | CA-1, CA-2, CA-3, CA-6 |
| `CA-2`: argumento de paginación `limit` sobre el tope (ej. `limit: 500`) → `BAD_USER_INPUT` por `zod` | CA-4, CA-5 |
| Paginación acotada en listados (`schema.graphql` + `codegen` + servicios, respetando `precioMax` en memoria de `008`) | CA-4, CA-5 |
| Cobertura automática en `npm run test:seguridad` | `013-falla-28-costo.{unit,resolver,http}.test.ts` |
