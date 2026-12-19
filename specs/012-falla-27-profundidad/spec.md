# Especificación 012 — Falla #27: Consultas Profundas (`limiteDeProfundidad`)

## 1. Resumen

Mitigación de la **Falla #27 — Consultas profundas / recursivas (DoS por anidamiento)** en la API GraphQL de Cafetería Origen (Ola 3).

El esquema SDL contiene una relación bidireccional (`Pedido.mesa: Mesa` ↔ `Mesa.pedidos: [Pedido!]!`). Sin un límite de profundidad en el análisis del AST, un atacante puede enviar consultas cíclicas arbitrariamente profundas (`pedido { mesa { pedidos { mesa { pedidos { mesa { ... } } } } } }`), multiplicando el trabajo del motor GraphQL y de la base de datos hasta degradar o tumbar el servidor.

Objetivos de esta unidad:

1. Implementar en `src/graphql/seguridad.ts` la regla de validación AST `limiteDeProfundidad(maxProfundidad = 6)` (`MAX_PROFUNDIDAD_CONSULTA = 6`), que calcula la profundidad máxima de cada operación **antes de ejecutar resolvers**.
2. Contar la profundidad por nivel de selección de campos (`Kind.FIELD`, empezando en `1` para los campos raíz de la operación), expandiendo fragmentos inline (`Kind.INLINE_FRAGMENT`) y fragmentos nombrados (`Kind.FRAGMENT_SPREAD`) **sin sumar niveles por el nodo de fragmento en sí**, y evitando ciclos infinitos entre fragmentos mediante un conjunto de fragmentos activos por rama (`fragmentosEnCurso`).
3. Rechazar cualquier operación (query o mutación) que supere `6` niveles con `extensions.code: "BAD_USER_INPUT"` y mensaje `"La consulta supera la profundidad máxima permitida de 6 niveles."`, usando el puente `codigoSeguridad: 'BAD_USER_INPUT'` ya existente en `formatearErrorGraphQL` para que el código y el mensaje se conserven tanto en desarrollo/test como en `NODE_ENV=production`, sin filtrar `codigoSeguridad`, nombres internos ni `stacktrace`.
4. Registrar `limiteDeProfundidad(MAX_PROFUNDIDAD_CONSULTA)` en `validationRules` de `crearServidorApollo` (`src/graphql/servidor.ts`) junto a `limiteDeAlias(MAX_ALIAS_POR_OPERACION)`.
5. Incorporar tests automatizados en `tests/graphql/012-falla-27-profundidad.{unit,resolver,http}.test.ts`, que se ejecutan tanto en `npm test` como en `npm run test:seguridad` (vía el patrón `*falla-*.test.ts` de `vitest.seguridad.config.ts`).

### Definición exacta de profundidad

- Campo en la raíz de la operación (`pedido`, `productos`, `crearPedido`, `yo`, etc.): nivel **1**.
- Cada campo anidado dentro de `selectionSet`: `+1` sobre su campo padre.
- Ejemplo legítimo de **5 niveles** (permitido):
  `pedido` (1) → `items` (2) → `producto` (3) → `variedad` (4) → `nombre` (5).
- Ejemplo en el tope exacto de **6 niveles** (permitido):
  `pedido` (1) → `mesa` (2) → `pedidos` (3) → `items` (4) → `producto` (5) → `nombre` (6).
- Ejemplo cíclico de **7 niveles** (rechazado por `> 6`):
  `pedido` (1) → `mesa` (2) → `pedidos` (3) → `mesa` (4) → `pedidos` (5) → `mesa` (6) → `id` (7).
- `... on Tipo { ... }` y `...FragmentoNombrado` no suman un nivel propio; sus campos se evalúan a partir del nivel del campo que contiene el spread.

### Alcance y límites con otras ramas

| Tema | Rama responsable |
|---|---|
| Regla AST `limiteDeProfundidad(6)` en `seguridad.ts`, registro en `servidor.ts` y tests en `npm run test:seguridad` | `feat/012-falla-27-profundidad` *(esta rama)* |
| Análisis estático de costo/complejidad y paginación `limit` (Falla #28) | `feat/013-falla-28-costo` |
| Autorización de campo en `Mesa.pedidos` (Falla #30) | `feat/018-falla-30-auth-campo` |
| Documentación de análisis y reflexión de Fallas #27 y #28 en `SEGURIDAD-GRAPHQL.md` | `docs/023-cierre-belardinelli` |

## 2. Contrato SDL (`src/graphql/schema.graphql`)

**Esta especificación no modifica `src/graphql/schema.graphql`.** La regla AST `limiteDeProfundidad(6)` protege todas las operaciones `Query` y `Mutation` del contrato actual, en particular el ciclo relacional `Pedido ↔ Mesa`:

```graphql
type Mesa {
  id: ID!
  numero: Int!
  pedidos(estado: EstadoPedido): [Pedido!]!
}

type Pedido {
  id: ID!
  mesa: Mesa
  estado: EstadoPedido!
  items: [ItemPedido!]!
  total: Int!
  creadoEn: String!
}
```

## 3. Criterios de Aceptación

- **CA-1:** **Dada** una consulta legítima de profundidad menor o igual a `6` niveles (ej. `pedido(id) { items { producto { variedad { nombre } } } }` de `5` niveles y una consulta de exactamente `6` niveles), **Cuando** llega a `/graphql`, **Entonces** supera la validación AST sin error de profundidad y se ejecuta normalmente.
- **CA-2:** **Dada** una consulta cíclica de profundidad `>= 7` niveles (`pedido(id: "1") { mesa { pedidos { mesa { pedidos { mesa { id } } } } } }` o más profunda), **Cuando** llega a `/graphql`, **Entonces** es rechazada en fase de validación AST con `extensions.code: "BAD_USER_INPUT"` y mensaje `"La consulta supera la profundidad máxima permitida de 6 niveles."`, **sin ejecutar ningún resolver ni consultar la base de datos** y sin filtrar `codigoSeguridad` ni `stacktrace`.
- **CA-3:** **Dada** una consulta que reparte su anidamiento mediante fragmentos nombrados (`fragment ...`) o fragmentos inline (`... on Tipo { ... }`), **Cuando** la profundidad efectiva resultante supera `6` niveles, **Entonces** `limiteDeProfundidad(6)` la rechaza con `BAD_USER_INPUT`; y cuando la profundidad efectiva resultante es `<= 6`, la permite.
- **CA-4:** **Dado** un documento malformado que contiene fragmentos cíclicos (`fragment A on Pedido { mesa { ...B } } fragment B on Mesa { pedidos { ...A } }`), **Cuando** se evalúa `limiteDeProfundidad(6)`, **Entonces** corta la recursión de manera segura sin bucles infinitos ni desbordamiento de pila (`RangeError`).
- **CA-5:** **Dada** una mutación con selección anidada de profundidad `>= 7` (ej. `crearPedido` seleccionando `mesa { pedidos { mesa { pedidos { mesa { id } } } } }`) o un documento con múltiples operaciones donde al menos una supera `6` niveles, **Cuando** llega a `/graphql`, **Entonces** es rechazada en validación AST con `BAD_USER_INPUT` sin ejecutar resolvers ni modificar la base de datos.
- **CA-6:** **Dado** `NODE_ENV=production`, **Cuando** un cliente envía una consulta de profundidad `>= 7` a `POST /graphql`, **Entonces** `formatearErrorGraphQL` conserva `extensions.code: "BAD_USER_INPUT"` y el mensaje `"La consulta supera la profundidad máxima permitida de 6 niveles."` sin revelar nombres de campos del esquema, `codigoSeguridad` ni `stacktrace`.

## 4. Casos de Error Esperados

| Escenario | `extensions.code` | Mensaje en castellano |
|---|---|---|
| Operación GraphQL (`query` o `mutation`) con profundidad `> 6` (directa o expandiendo fragmentos) | `BAD_USER_INPUT` | `"La consulta supera la profundidad máxima permitida de 6 niveles."` |
| Consulta de profundidad `<= 6` | *(sin error de profundidad)* | — |
| Documento con fragmentos cíclicos malformados | *(rechazado por validación GraphQL estándar sin colgar `limiteDeProfundidad`)* | — |

## 5. Trazabilidad con el plan del equipo

| Criterio del plan (`docs/Planificacion.md`, rama 2.5) | Criterio de esta spec |
|---|---|
| `CA-1`: consulta legítima de hasta 6 niveles (`pedido { items { producto { variedad { nombre } } } }`) se ejecuta normalmente | CA-1 |
| `CA-2`: consulta cíclica de profundidad `>= 7` (`pedido { mesa { pedidos { mesa { pedidos { mesa { id } } } } } }`) rechazada en validación AST con `BAD_USER_INPUT` sin tocar la base | CA-2 |
| Fragmentos nombrados/inline, protección contra fragmentos cíclicos y múltiples operaciones / mutaciones | CA-3, CA-4, CA-5 |
| Compatibilidad con `NODE_ENV=production` (`019`) y cobertura automática en `npm run test:seguridad` | CA-6 |
