# Sesión de Trabajo con IA — Ciclo SDD → TDD (`010-crear-pedido`)

- **Integrante:** Marianela Belardinelli
- **Rol en la sesión:** Ciclo completo SDD → Revisión humana → TDD (Rojo → Verde) — Ola 2
- **Rama asociada:** `feat/010-crear-pedido` (PR `#18` especificación + PR `#19` implementación TDD, integradas en `develop`)
- **Agente utilizado:** Antigravity
- **Metodología aplicada:** Spec-Driven Development (`AGENTS.md` §4.1) seguido estrictamente de Test-Driven Development (`spec:` → revisión humana aprobada en PR → `test: (rojo)` → `feat: (verde)` sin modificar tests de fase roja)
- **Commits trazables de la unidad:**
  1. `3d58106` — `spec: 010-crear-pedido` (3 archivos en `specs/010-crear-pedido/`, +346 líneas)
  2. `e75c0b2` — `test: 010-crear-pedido (rojo)` (3 suites `unit`/`resolver`/`http`, +991 líneas, 21 tests)
  3. `dab66ef` — `feat: 010-crear-pedido (verde)` (9 archivos en `src/`, `docker/initdb/` y `codegen.ts`, +339/-9 líneas)

---

## 1. Contexto Inicial, Revisión de la Spec y Prompt de Fase TDD

Tras la aprobación humana de `specs/010-crear-pedido/{spec.md, plan.md, tasks.md}` (`3d58106`) por parte del revisor del equipo (Alejandro Lucas Baldres), se inició la fase TDD incorporando explícitamente las observaciones técnicas de la revisión:

> **Usuario (Marianela):**
> Alejandro revisó y aprobó el PR de especificación de `010-crear-pedido`. Tené en cuenta estos avisos para la fase roja y la fase verde:
> 1. **Decimales (`1.5`) y `mesaId > 2147483647` por GraphQL:** en `executeOperation` y `POST /graphql`, `graphql-js` rechaza la coerción del escalar `Int` antes de llegar a Zod y `formatearErrorGraphQL` (de la `019`) devuelve `BAD_USER_INPUT` con `"Los datos enviados en las variables de la consulta no son válidos."` (`MENSAJE_VARIABLES_INVALIDAS`), no el mensaje específico de Zod (que sí aplica en el test unitario de `esquemaNuevoPedido` y para enteros fuera de rango como `0`, `-2`, `21`).
> 2. **Validación en capas en `pedidos.service.ts`:** acotar también `mesaId` y `productoId` a `<= 2147483647` dentro del servicio (`esIdValido` heredado no chequeaba el tope `INT4`).
> 3. **Bloqueo de `GET /graphql`:** el rechazo de mutaciones por `GET` lo realiza `rechazarMutacionesPorGet` con HTTP `405`, `extensions.code: "BAD_USER_INPUT"` y `"Las mutaciones solo se aceptan mediante POST /graphql."`.
>
> Ejecutá primero únicamente el commit `test: 010-crear-pedido (rojo)` verificando que todos los tests nuevos fallen por ausencia de implementación, y luego el commit `feat: 010-crear-pedido (verde)` sin modificar ningún test escrito en rojo.

---

## 2. Fase Roja (`test: 010-crear-pedido (rojo)` — `e75c0b2`)

Antes de crear o modificar ningún archivo en `src/` ni en `docker/initdb/`, se redactaron las tres suites de la pirámide en `tests/graphql/`:

1. `tests/graphql/010-crear-pedido.unit.test.ts` (379 líneas):
   - Valida el esquema estricto `esquemaNuevoPedido` (límites `1..20` ítems, cantidad entera `1..20`, `mesaId` opcional entero `1..2147483647`, `productoId` entero positivo en texto `<= 2147483647`, rechazo de propiedades inesperadas y cero reflejo de entrada).
   - Valida el mapeador `estadoPedidoDominioAGraphQL` y los *field resolvers* de `Pedido`, `Mesa` e `ItemPedido`, junto con la validación en capas de `pedidosService.crearPedido()` e idempotencia de `inicializarBase()` sobre las mesas `1..10`.
2. `tests/graphql/010-crear-pedido.resolver.test.ts` (416 líneas):
   - Ejecuta `Mutation.crearPedido` sobre `crearServidorApollo().executeOperation(...)` cubriendo el cálculo exacto de negocio (`mesaId: 4`, `2 × Espresso Mediano Colombia` (`7360`) + `1 × Muffin de chocolate` (`2500`) = `17220` vía `calcularPrecio()`), retiro en barra (`mesaId: null`), bordes de cantidad/ítems/IDs, mesa inexistente, producto inexistente o inactivo (verificando ausencia de escrituras parciales en `pedidos` y `pedido_items`) y consistencia de `MENSAJE_VARIABLES_INVALIDAS` en coerción de escalares `Int`.
3. `tests/graphql/010-crear-pedido.http.test.ts` (196 líneas):
   - Prueba `POST /graphql` sin cookie `sid` (mutación pública con HTTP `200`), persistencia real en `pg-mem`, rechazo controlado `BAD_USER_INPUT` ante mesa/producto inexistente o `cantidad: 1.5` sin reflejar la entrada, y rechazo de `GET /graphql?query=mutation{...}` con HTTP `405`.

- **Verificación de rojo genuino:** al ejecutar `npx vitest run tests/graphql/010-crear-pedido.*`, las tres suites fallaron por ausencia de los símbolos/resolvers (`pedido.resolvers.ts`, `mesa.resolvers.ts`, `pedidosService.crearPedido`, tabla `mesas`), confirmando que los tests validaban comportamiento real y no errores de sintaxis. Se registró `e75c0b2`.

---

## 3. Fase Verde (`feat: 010-crear-pedido (verde)` — `dab66ef`) y Decisiones Técnicas

### Decisión 1 — Tabla `mesas` y columna `pedidos.mesa_id` sin romper compatibilidad REST
- En `docker/initdb/01-esquema.sql` se incorporó la tabla `mesas (id SERIAL PRIMARY KEY, numero INTEGER NOT NULL UNIQUE)`, la columna nullable `mesa_id INTEGER REFERENCES mesas(id)` en `pedidos` y el índice `idx_pedidos_mesa_id`, conservando la columna heredada `mesa TEXT` hasta la limpieza REST de la Ola 4 (`020`).
- En `src/inicializar.ts` se sembraron de forma idempotente las mesas `1..10` (`INSERT INTO mesas (numero) VALUES ($1) ON CONFLICT (numero) DO NOTHING`), verificando compatibilidad completa con `pg-mem` en `npm test`.

### Decisión 2 — Colisión de nombres `TS2440` en `codegen.ts` resuelta con alias de mappers
- **Problema detectado durante `npm run codegen` + `npm run typecheck`:** al mapear inicialmente `Pedido: '../../tipos#Pedido'` y `Mesa: '../../tipos#Mesa'` en `codegen.ts`, GraphQL Codegen generó `import { Pedido, Mesa } from '../../tipos'` dentro de `src/graphql/generated/types.ts`, colisionando con las declaraciones generadas `export type Pedido` y `export type Mesa` (`TS2440: Import declaration conflicts with local declaration`).
- **Corrección limpia (sin `any` ni editar archivos generados):** se declararon alias explícitos en `codegen.ts`:
  ```ts
  mappers: {
    Producto: '../../tipos#ProductoConPrecio',
    Pedido: '../../tipos#Pedido as PedidoDominio',
    Mesa: '../../tipos#Mesa as MesaDominio',
    ItemPedido: '../../tipos#ItemPedidoDominio',
  }
  ```
  Al re-ejecutar `npm run codegen`, `src/graphql/generated/types.ts` compiló limpio bajo `strict: true` y todos los *field resolvers* de `pedido.resolvers.ts` y `mesa.resolvers.ts` quedaron fuertemente tipados con `Resolvers<ContextoGraphQL>`.

### Decisión 3 — Resolvers ultradelgados y cero escrituras parciales
- `src/graphql/resolvers/pedido.resolvers.ts` y `src/graphql/resolvers/mesa.resolvers.ts` no contienen SQL ni lógica de precios: validan `input` con `validarConZod(esquemaNuevoPedido, args.input)`, delegan en `pedidosService.crearPedido(...)` (`src/services/pedidos.service.ts`) y traducen `ErrorServicio` al contrato GraphQL (`BAD_USER_INPUT` / `INTERNAL_SERVER_ERROR`).
- `pedidosService.crearPedido()` valida `mesaId` y todos los `productoId` activos (`activo = true`, `<= 2147483647`) **antes** de ejecutar el primer `INSERT`, garantizando atomicidad ante ítems inválidos mezclados con ítems válidos y calculando cada `precio_unitario` y `total` exclusivamente mediante `calcularPrecio()`.

---

## 4. Trazabilidad `CA-1..CA-9` ↔ Pirámide de Tests

| Criterio (`spec.md`) | Cobertura verificada en verde |
|---|---|
| **CA-1** | Pedido válido `mesaId: 4`, `2 × Espresso Mediano Colombia` + `1 × Muffin de chocolate` → `PENDIENTE`, `total: 17220` (`calcularPrecio()`), `creadoEn` ISO 8601 (`resolver` + `http`). |
| **CA-2** | Pedido sin `mesaId` (`null` / omitido) → retiro en barra con `mesa: null` y `mesa_id = NULL` (`resolver` + `http`). |
| **CA-3** | `items` vacío (`[]`) o con `21` ítems → `BAD_USER_INPUT` en castellano sin insertar filas (`unit` + `resolver`). |
| **CA-4** | `cantidad` `0`, `-2`, `21` o decimal `1.5` → `BAD_USER_INPUT` sin reflejar la entrada (`unit` + `resolver` + `http`). |
| **CA-5** | `mesaId` inválido (`0`, `-1`, `> 2147483647`) o `productoId` inválido / SQLi (`"1; DROP TABLE pedidos"`) → `BAD_USER_INPUT` sin eco ni SQL de inserción (`unit` + `resolver`). |
| **CA-6** | `mesaId` positivo inexistente (`999`) → `BAD_USER_INPUT` (`"La mesa indicada no existe."`) sin escrituras (`resolver` + `http`). |
| **CA-7** | `productoId` inexistente o inactivo (`activo = false`) junto a otro válido → `BAD_USER_INPUT` sin escrituras parciales (`resolver` + `http`). |
| **CA-8** | Mutación pública sin cookie `sid` responde HTTP `200` por `POST /graphql`; intento por `GET /graphql` rechazado con HTTP `405` (`http`). |
| **CA-9** | `inicializarBase()` idempotente crea exactamente mesas `1..10`; SQL 100% parametrizado (`$1, $2...`) manteniendo compatibilidad REST (`unit`). |

---

## 5. Verificación Final y Regla de Integridad de Tests

- **Cero modificaciones a los tests de fase roja (`AGENTS.md` §4.3):** los 3 archivos de `e75c0b2` pasaron de rojo a verde intactos en `dab66ef` (`21/21` tests en `010-crear-pedido.*`).
- **Controles ejecutados antes del push:**
  - `npm run codegen` — `src/graphql/generated/types.ts` sincronizado con los nuevos `mappers`.
  - `npm run typecheck` — `tsc --noEmit` limpio con `"strict": true` y cero `any`.
  - `npm test` — `010-crear-pedido.*` (`21/21`) y el resto de las suites de dominio y GraphQL en verde sin Docker (`pg-mem`).
  - `npm run test:seguridad` y `npm run check:security` — controles OWASP y análisis estático aprobados.
- **Revisión humana:** PR `#19` revisado y aprobado por Alejandro Lucas Baldres e integrado en `develop`.
