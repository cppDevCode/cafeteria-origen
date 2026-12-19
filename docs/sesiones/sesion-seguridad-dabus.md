# Sesión de Trabajo con IA — Ciclo SDD → TDD (`018-falla-30-auth-campo`)

- **Integrante:** Julieta Dabús
- **Rol en la sesión:** Ciclo completo SDD → Revisión humana → TDD (Rojo → Verde)
- **Rama asociada:** `feat/018-falla-30-auth-campo` (PR `#26`, revisado y aprobado por Marianela Belardinelli e integrado en `develop` con *Rebase and merge*)
- **Agente utilizado:** Antigravity (una conversación separada por fase: `018-spec`, `018-test`, `018-feat`)
- **Metodología aplicada:** Spec-Driven Development (`AGENTS.md` §4.1) seguido estrictamente de Test-Driven Development (`spec:` → revisión humana de la spec aprobada antes de escribir tests → `test: (rojo)` → `feat: (verde)` sin modificar tests de la fase roja)
- **Commits trazables en `develop`:**
  1. `91758b6` — `spec: especificar 018-falla-30-auth-campo` (3 archivos en `specs/018-falla-30-auth-campo/`, +463 líneas)
  2. `1c227a4` — `test: 018-falla-30-auth-campo (rojo)` (3 suites `unit`/`resolver`/`http` en `tests/graphql/`, +2151 líneas, 17 tests)
  3. `261209d` — `feat: 018-falla-30-auth-campo (verde)` (3 archivos en `src/`, +66/-6 líneas)

---

## 1. Fase 1 · Especificación (`018-spec` — `91758b6`)

### Contexto previo revisado antes del primer prompt

Antes de abrir la conversación `018-spec`, se relevó manualmente el estado de `develop`: `src/graphql/resolvers/mesa.resolvers.ts` resolvía únicamente `id` y `numero`, mientras que `Mesa.pedidos(estado: EstadoPedido, limit: Int): [Pedido!]!` ya estaba declarado en `src/graphql/schema.graphql` sin resolver. Además, se detectó un hueco de integración entre dos ramas previas: la rama `013` (Falla #28) había agregado `limit: Int` a `Query.pedidos` en el SDL cuando el resolver todavía no existía, y la rama `015` (cola de la barra) se integró después definiendo `esquemaFiltroPedidos` como `.strict()` sin `limit`. Como el rebase no produjo conflictos de texto, el problema pasó inadvertido. Se decidió corregir esa compatibilidad en la rama `018` con su propio criterio de aceptación (`CA-5`).

### Prompt 1 — Relevamiento y detección de ambigüedades antes de escribir

> **Usuario (Julieta):**
> Contexto: rama feat/018-falla-30-auth-campo, Falla #30 del TP Final (autorización por campo). Solo especificación: no crees ramas, no hagas commits, no escribas código ni tests.
>
> 1. Mesa.pedidos se implementa en mesa.resolvers.ts con el orden exigirRol(context, ['barista', 'mozo', 'admin']) -> Zod -> servicio, reutilizando listarPedidos de la 015 con mesaId = id de la mesa padre (sin duplicar la consulta). Anónimo -> UNAUTHENTICATED; CLIENTE -> FORBIDDEN; ningún dato de otros pedidos de la mesa llega al cliente.
>
> ANTES DE ESCRIBIR los archivos, listame las decisiones ambiguas que encuentres que NO estén cubiertas arriba, y cualquier contradicción entre lo que pido, AGENTS.md y el código, con una opción propuesta para cada una. Después esperá mi respuesta.

### Respuesta de relevamiento del agente

El agente no escribió ningún archivo y devolvió el análisis del código actual:

- Confirmó el hueco de compatibilidad `013` + `015`: enviar `pedidos(limit: 5)` fallaba con `BAD_USER_INPUT` y ni `Query.pedidos` ni `listarPedidos` aplicaban `limit`.
- Relevó todos los campos relacionales alcanzables desde operaciones públicas del esquema, confirmando que `Mesa.pedidos` es el único campo relacional sensible y señalando una **segunda puerta pública**: `Mutation.crearPedido(input)` (también pública y de retorno `Pedido!`) permite seleccionar `mesa { pedidos { id total } }`.
- Calculó el costo estático de la consulta del ataque con la regla `limiteDeCosto(1000)` de la `013` (`29 <= 1000`), verificando que llega al resolver y no queda oculta por la regla de costo.
- Confirmó que ningún test de la batería OWASP del TP4 (`tests/seguridad.test.ts`) corresponde a la Falla #30.
- Propuso **6 decisiones** para congelar antes de escribir la spec:
  1. Tope por defecto `LIMITE_LISTADO_DEFECTO = 50` cuando se omite `limit`.
  2. Esquema Zod propio `esquemaFiltroPedidosDeMesa` para los argumentos `(estado, limit)` de `Mesa.pedidos`.
  3. Cobertura explícita de la segunda puerta pública (`Mutation.crearPedido`).
  4. Orden estricto de chequeos (`exigirRol` antes de Zod) y respuesta parcial (`mesa: null`) ante `limit` inválido.
  5. Semántica de resultados: orden FIFO (`creado_en ASC, id ASC`), inclusión del propio pedido consultado y exclusión de pedidos de otras mesas y pedidos REST con `mesa_id = NULL`.
  6. Cláusula `LIMIT` construida con ``LIMIT $${params.length}`` parametrizado para cumplir la regla `SQLI-01` de `scripts/check-security.ts`.

### Prompt 2 — Decisiones de cierre de especificación

> **Usuario (Julieta):**
> Revisá si algún test existente de la 015 (por ejemplo los que crean pedidos con fecha 2032 y verifican el listado sin filtros) puede quedar afuera de esos 50 en la base de test. Si alguno se rompería, no lo resuelvas: decímelo, porque habría que seguir la regla 4.3 de AGENTS.md.

En el mismo turno se solicitó verificar que no existiera importación circular entre `src/graphql/resolvers/mesa.resolvers.ts` y `src/graphql/resolvers/pedido.resolvers.ts`, cubrir la segunda puerta (`Mutation.crearPedido`) con un test bajo `CA-1` y fijar que un cliente anónimo o con rol `CLIENTE` reciba `UNAUTHENTICATED` o `FORBIDDEN` incluso al enviar un `limit` inválido.

### Resultado de la Fase 1 y revisión humana

- Se generaron `specs/018-falla-30-auth-campo/spec.md`, `plan.md` y `tasks.md` con **6 criterios de aceptación (`CA-1` a `CA-6`)** y **17 tests** especificados con sus nombres exactos.
- Se verificó ausencia de ciclo de dependencias (`pedido.resolvers.ts` no importa de `mesa.resolvers.ts`, quedando el grafo acíclico `index.ts` → `mesa.resolvers.ts` → `pedido.resolvers.ts` → `pedidos.service.ts`).
- Se comprobó que ningún test de la `015` se rompe con el tope de `50` porque la base de test (`pg-mem`) arranca con `0` pedidos semilla (los tests sin filtros de la `015` insertan `6` y `7` pedidos).
- Quedó registrada para la fase verde la observación de que `ROLES_VER_COLA` no estaba exportada en `src/graphql/resolvers/pedido.resolvers.ts`.
- Commit registrado: `91758b6` (`spec: especificar 018-falla-30-auth-campo`). Marianela Belardinelli revisó y aprobó la especificación en el PR `#26` antes de escribir ningún test.

---

## 2. Fase 2 · Tests en Rojo (`018-test` — `1c227a4`)

Con la especificación aprobada, se abrió la conversación `018-test` para escribir únicamente las 3 suites de la pirámide TDD (`unit`, `resolver` y `http`) sin modificar código de producción:

> **Usuario (Julieta):**
> "Sin filtrar otros pedidos" (CA-1): además de mesa: null y el código de error, verificá que el cuerpo serializado no contenga los id ni los total de los otros pedidos de la mesa.

### Resultado de la Fase 2

- Se crearon 3 archivos con **17 tests** en total:
  - `tests/graphql/018-falla-30-auth-campo.unit.test.ts` (4 tests, 343 líneas)
  - `tests/graphql/018-falla-30-auth-campo.resolver.test.ts` (7 tests, 1014 líneas)
  - `tests/graphql/018-falla-30-auth-campo.http.test.ts` (6 tests, 794 líneas)
- **Corrida en rojo genuino:** `15` tests fallaron por ausencia de implementación y `2` pasaron en verde desde el inicio (los de `CA-4` sobre pedido para retirar en barra con `mesa_id = NULL`, comportamiento ya existente en `Pedido.mesa`).
- **`npm run typecheck`:** reportó `8` errores, todos concentrados en el archivo unitario por símbolos aún no exportados (`esquemaFiltroPedidosDeMesa` y `limit` en `FiltroPedidosGraphQL`).
- Se verificó manualmente que los `17` nombres `it(...)` coincidieran textualmente con `specs/018-falla-30-auth-campo/tasks.md`.
- Commit registrado: `1c227a4` (`test: 018-falla-30-auth-campo (rojo)`).

---

## 3. Fase 3 · Implementación en Verde (`018-feat` — `261209d`) y Decisiones Técnicas

Para la implementación se abrió la conversación `018-feat`, reforzando explícitamente la regla de integridad de tests (`AGENTS.md` §4.3):

> **Usuario (Julieta):**
> PROHIBIDO modificar cualquier archivo de tests/. Si un test te parece incorrecto, detenete y explicame por qué; no lo cambies.

### Decisiones técnicas aplicadas en código (`+66/-6` líneas en 3 archivos)

1. **Orden estricto `exigirRol` → `validarConZod` → `listarPedidos` (`src/graphql/resolvers/mesa.resolvers.ts`):**
   - `Mesa.pedidos` ejecuta primero `exigirRol(context, ROLES_VER_COLA)` (lanzando `UNAUTHENTICATED` con `"Necesitás iniciar sesión para realizar esta operación."` para anónimos o `FORBIDDEN` con `"No tenés permisos para realizar esta operación."` para `CLIENTE` antes de validar argumentos o tocar la base), luego `validarConZod(esquemaFiltroPedidosDeMesa, args)` y finalmente `listarPedidos({ mesaId: mesa.id, estado: filtro.estado ?? null, limit: filtro.limit ?? LIMITE_LISTADO_DEFECTO })`.
2. **Captura acotada exclusivamente a `ErrorValidacion`:**
   - Tanto en `Mesa.pedidos` como en `Query.pedidos`, el bloque `catch (err: unknown)` traduce únicamente `err instanceof ErrorValidacion` mediante `errorEntradaInvalida(err.message)` (`BAD_USER_INPUT`) y relanza cualquier otra excepción inesperada para que `formatearErrorGraphQL` la enmascare como `INTERNAL_SERVER_ERROR` (`"Ocurrió un error interno."`).
3. **Esquema estricto dedicado `esquemaFiltroPedidosDeMesa` (`src/graphql/resolvers/mesa.resolvers.ts`):**
   - Valida `{ estado: esquemaEstadoPedido.nullish(), limit: esquemaLimiteListado }` con `.strict(MENSAJE_INPUT_INVALIDO)` (`"Los datos del pedido no son válidos."`), aplicando `esquemaLimiteListado` (`MIN_LIMITE_LISTADO = 1`, `MAX_LIMITE_LISTADO = 100`, mensaje `MENSAJE_LIMITE_LISTADO = "El límite de resultados debe ser un entero entre 1 y 100."`) sin reflejar la entrada.
4. **`LIMIT` parametrizado y validación defensiva en `listarPedidos` (`src/services/pedidos.service.ts`):**
   - `FiltroPedidosGraphQL` añade `readonly limit?: number | null`. Cuando `filtro.limit !== undefined && filtro.limit !== null`, `listarPedidos` valida `esEnteroEnRango(filtro.limit, MIN_LIMITE_LISTADO, MAX_LIMITE_LISTADO)` (lanzando `ErrorValidacion(MENSAJE_LIMITE_LISTADO)` si falla) y anexa ``sql += ` LIMIT $${params.length}`;`` con `params.push(filtro.limit)` cumpliendo `SQLI-01` de `scripts/check-security.ts`. Cuando `limit` se omite o es `null`, no agrega `LIMIT` para mantener intactos los tests unitarios de la `015`.
5. **Compatibilidad `013` + `015` y exportación de `ROLES_VER_COLA` (`src/graphql/resolvers/pedido.resolvers.ts`):**
   - Se exportó `ROLES_VER_COLA = ['barista', 'mozo', 'admin'] as const` para compartirlo con `mesa.resolvers.ts` sin duplicar la lista blanca de roles.
   - `esquemaFiltroPedidos` incorporó `limit: esquemaLimiteListado` sin `.default()` (preservando la salida `{}` validada por los tests de la `015`) y manteniendo `.strict(MENSAJE_INPUT_INVALIDO)`. `Query.pedidos` pasa `limit: filtro.limit ?? LIMITE_LISTADO_DEFECTO` (`50`) después de `exigirRol(context, ROLES_VER_COLA)` (`CA-5`).

### Verificación en verde (sin tocar `tests/`)

- Archivos modificados: únicamente `src/services/pedidos.service.ts`, `src/graphql/resolvers/pedido.resolvers.ts` y `src/graphql/resolvers/mesa.resolvers.ts` (`+66/-6` líneas), con `0` cambios en `tests/`.
- `npm test`: **306/306** tests en verde.
- `npm run test:seguridad`: en verde.
- `npm run check:security`: **37/37** controles críticos aprobados.
- Commit registrado: `261209d` (`feat: 018-falla-30-auth-campo (verde)`).

---

## 4. Trazabilidad `CA-1..CA-6` ↔ Tests (`tests/graphql/018-falla-30-auth-campo.*.test.ts`)

| Criterio (`specs/018-falla-30-auth-campo/spec.md`) | Tests textuales que lo cubren |
|---|---|
| **CA-1** — Bloqueo de `Mesa.pedidos` para anónimo (`UNAUTHENTICATED`) y `CLIENTE` (`FORBIDDEN`), respuesta parcial `mesa: null`, precedencia de `exigirRol` sobre Zod y cero filtración desde `Query.pedido` y `Mutation.crearPedido`. | • `018-falla-30-auth-campo.resolver.test.ts`: `it('CA-1: Mesa.pedidos bloquea anonimo con UNAUTHENTICATED y CLIENTE con FORBIDDEN devolviendo mesa null sin filtrar otros pedidos aun con limit invalido')` · `it('CA-1: Mutation.crearPedido seleccionando mesa.pedidos bloquea anonimo y CLIENTE devolviendo mesa null sin filtrar otros pedidos')`<br>• `018-falla-30-auth-campo.http.test.ts`: `it('CA-1: POST /graphql pedido con mesa.pedidos bloquea anonimo con UNAUTHENTICATED y CLIENTE con FORBIDDEN devolviendo mesa null sin filtrar pedidos ajenos')` |
| **CA-2** — Resolución normal de `Mesa.pedidos` en orden FIFO para `BARISTA`, `MOZO` y `ADMIN`, excluyendo otras mesas y pedidos REST (`mesa_id = NULL`), en 1 consulta SQL sobre `pedidos`. | • `018-falla-30-auth-campo.resolver.test.ts`: `it('CA-2: Mesa.pedidos resuelve normalmente en orden FIFO para BARISTA, MOZO y ADMIN excluyendo otras mesas y pedidos REST sin consultas de mas')`<br>• `018-falla-30-auth-campo.http.test.ts`: `it('CA-2: POST /graphql pedido con mesa.pedidos resuelve en orden FIFO con HTTP 200 para BARISTA, MOZO y ADMIN')` |
| **CA-3** — Filtros `estado` y `limit` en `Mesa.pedidos`, tope por defecto `50`, validación Zod con respuesta parcial `mesa: null` + `BAD_USER_INPUT` y coerción de variables decimales. | • `018-falla-30-auth-campo.unit.test.ts`: `it('CA-3: esquemaFiltroPedidosDeMesa acepta estado y limit opcionales y rechaza limit fuera de 1..100, estado invalido o claves extra sin reflejar la entrada')`<br>• `018-falla-30-auth-campo.resolver.test.ts`: `it('CA-3: Mesa.pedidos filtra por estado y limit, aplica tope 50 por defecto y devuelve mesa null con BAD_USER_INPUT ante limit invalido')`<br>• `018-falla-30-auth-campo.http.test.ts`: `it('CA-3: POST /graphql mesa.pedidos aplica estado y limit y devuelve mesa null con BAD_USER_INPUT ante limit fuera de rango o decimal')` |
| **CA-4** — Pedido para retirar en barra (`mesa_id = NULL`) devuelve `mesa: null` sin errores ni ejecución de `Mesa.pedidos`, y consultar `mesa { id numero }` sin `pedidos` no dispara consultas extra. | • `018-falla-30-auth-campo.resolver.test.ts`: `it('CA-4: pedido para retirar en barra devuelve mesa null sin ejecutar Mesa.pedidos y consultar mesa sin pedidos no genera consultas extra')`<br>• `018-falla-30-auth-campo.http.test.ts`: `it('CA-4: POST /graphql pedido de barra con mesa.pedidos devuelve mesa null sin errores ni ejecucion de Mesa.pedidos')` |
| **CA-5** — Compatibilidad `013` + `015`: `Query.pedidos` y `listarPedidos` aceptan, validan y aplican `limit` parametrizado (defecto `50`, omitido en llamadas directas sin `limit`), priorizando `exigirRol` sobre Zod. | • `018-falla-30-auth-campo.unit.test.ts`: `it('CA-5: listarPedidos aplica LIMIT parametrizado en orden FIFO cuando limit viene informado y omite LIMIT cuando se omite o es null')` · `it('CA-5: listarPedidos rechaza limit fuera de 1..100 o decimal con ErrorValidacion sin consultar la base')` · `it('CA-5: esquemaFiltroPedidos acepta limit opcional en 1..100 sin inyectar defecto y rechaza valores fuera de rango o campos extra')`<br>• `018-falla-30-auth-campo.resolver.test.ts`: `it('CA-5: Query.pedidos aplica limit valido, usa tope por defecto 50, rechaza limit invalido con BAD_USER_INPUT y prioriza exigirRol sobre Zod')`<br>• `018-falla-30-auth-campo.http.test.ts`: `it('CA-5: POST /graphql Query.pedidos aplica limit valido y rechaza limit fuera de rango con BAD_USER_INPUT tras validar rol')` |
| **CA-6** — Interacción con `limiteDeCosto(1000)` de la `013`: consultas válidas sobre `Mesa.pedidos` llegan al resolver y `Mesa.pedidos(limit: 100)` con subárbol pesado se rechaza en AST con `TOO_MANY_REQUESTS`. | • `018-falla-30-auth-campo.resolver.test.ts`: `it('CA-6: limiteDeCosto permite consultas validas sobre Mesa.pedidos y rechaza Mesa.pedidos con limit 100 y subarbol pesado con TOO_MANY_REQUESTS')`<br>• `018-falla-30-auth-campo.http.test.ts`: `it('CA-6: POST /graphql rechaza Mesa.pedidos con limit 100 y subarbol pesado con TOO_MANY_REQUESTS sin tocar la base')` |

---

## 5. Integración, Limitación Conocida y Cierre

- **Integración en `develop`:** antes del merge de `feat/018-falla-30-auth-campo`, ingresaron en `develop` las ramas `003` (`DataLoader`), `007` (frontend cola de la barra) y `014` (frontend sitio público). El rebase sobre `develop` resultó limpio sin conflictos; tras el rebase, `npm test` cerró en **352/352** tests en verde. El PR `#26` fue aprobado por Marianela Belardinelli e integrado mediante **Rebase and merge**.
- **Regla de integridad de tests (`AGENTS.md` §4.3):** los `17` tests del commit rojo (`1c227a4`) pasaron de rojo a verde intactos en `261209d`, sin modificar ninguna aserción ni los tests de la `015`.
- **Limitación conocida (coordinación con la rama `003`):** la rama `003` dejó preparado el loader `pedidosPorMesaId` en `src/graphql/loaders.ts` (`obtenerPedidosPorMesaIds` en `src/services/pedidos.service.ts`), pensado para resolver `Mesa.pedidos` por lotes. La rama `018` no lo utiliza porque `pedidosPorMesaId` trae todos los pedidos de la mesa sin filtrar por `estado` ni aplicar `limit`; queda registrado como limitación conocida para coordinar con el equipo en caso de requerir resolución por lotes filtrada al anidar `Mesa.pedidos` dentro de listados.
