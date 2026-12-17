# Uso Crítico de Inteligencia Artificial — TP Final Cafetería Origen

Este registro documenta **6 intervenciones críticas** (2 por integrante) donde el equipo evaluó, detectó errores, vacíos de seguridad o problemas de diseño en salidas generadas por el agente IA, y explica cómo fueron corregidos manteniendo la metodología **SDD + TDD** y los estándares de `AGENTS.md`.

## Resumen del Registro

| # | Rama / Falla o Funcionalidad | Autor/a | Eje crítico detectado | Estado |
|---|---|---|---|---|
| **#1** | `feat/005-falla-26-alias` — Falla #26 + Falla #12 | Alejandro Lucas Baldres | Sobrescritura de `extensions.code` en Apollo 4, `executeFieldsSerially` en campos *non-null* y rechazo de `X-Forwarded-For` | Documentada |
| **#2** | `feat/006-falla-29-batching-csrf` — Falla #29 + Falla #8 | Alejandro Lucas Baldres | HTTP 500 de `@apollo/server/express4` ante CSRF con `Content-Type` simple y tipado estricto de `NextFunction` | Documentada |
| **#3** | *(Pendiente Ola 5)* | Marianela Belardinelli | — | *(Reservado para `docs/023-cierre-belardinelli`)* |
| **#4** | *(Pendiente Ola 5)* | Marianela Belardinelli | — | *(Reservado para `docs/023-cierre-belardinelli`)* |
| **#5** | *(Pendiente Ola 5)* | Julieta Dabús | — | *(Reservado para `docs/024-cierre-dabus`)* |
| **#6** | *(Pendiente Ola 5)* | Julieta Dabús | — | *(Reservado para `docs/024-cierre-dabus`)* |

---

## Entrada #1 — Falla #26 y Falla #12: Abuso de Alias y Rate Limit por Intento en `Mutation.login` (Autor: Alejandro Lucas Baldres)

1. **Qué se le pidió al agente:**
   En la rama `feat/005-falla-26-alias` (etapas de Especificación, Tests en rojo e Implementación), se solicitó implementar la regla AST `limiteDeAlias(5)` en `src/graphql/seguridad.ts`, el limitador por intento en `Mutation.login` (`5` fallos por cuenta y `10` por IP en ventana de `15` minutos) en `src/graphql/rate-limit.ts` y `src/graphql/resolvers/usuario.resolvers.ts`, y migrar la batería de fuerza bruta a `tests/graphql/005-falla-26-alias.{unit,resolver,http}.test.ts`.
2. **Qué devolvió inicialmente:**
   - En `limiteDeAlias`, la regla AST lanzaba `new GraphQLError(..., { extensions: { code: 'BAD_USER_INPUT' } })` asumiendo que Apollo Server 4 preservaría ese código al cliente, igual que ocurre en un resolver.
   - En el diseño inicial de los tests combinados con alias (`CA-5`), la propuesta contemplaba enviar en la misma mutación dos intentos fallidos (`a1: login(..., claveErronea)` y `a2: login(..., claveErronea)`) esperando que ambos ejecutaran el resolver y acumularan 2 fallos sobre el contador.
   - Además, se evaluó usar `X-Forwarded-For` como fuente directa para identificar la IP en `obtenerIpCliente`.
3. **Qué estaba mal, incompleto o era inseguro:**
   - **Sobrescritura silenciosa de `extensions.code` en Apollo 4:** durante la ejecución en `validationRules`, Apollo Server 4 reemplaza `extensions.code` por `GRAPHQL_VALIDATION_FAILED`, rompiendo el contrato `BAD_USER_INPUT` definido en `specs/005-falla-26-alias/spec.md` y `AGENTS.md` §5.
   - **Corte temprano en mutaciones *non-null* (`executeFieldsSerially`):** en `src/graphql/schema.graphql`, `Mutation.login` retorna `Usuario!` (*non-null*). Según la especificación GraphQL (`executeFieldsSerially`), cuando el primer alias `a1` lanza `UNAUTHENTICATED`, `graphql-js` anula `data` y **aborta la ejecución de los campos siguientes (`a2`)**, por lo que `a2` jamás llegaba al resolver si `a1` fallaba.
   - **Spoofing de IP:** confiar en el encabezado `X-Forwarded-For` crudo sin proxy de confianza permitiría a un atacante evadir el límite de 10 intentos por IP rotando una cabecera falsa en cada petición (`AUTH-04`).
4. **Cómo se detectó:**
   Al ejecutar `npm test` y `npm run test:seguridad` sobre los tests `005-falla-26-alias.resolver.test.ts` y `005-falla-26-alias.http.test.ts`, y al auditar `obtenerIpCliente` frente al ataque de *password spraying* con cabecera `X-Forwarded-For` falsificada.
5. **Cómo se corrigió:**
   - En `src/graphql/seguridad.ts`, `limiteDeAlias` adjunta un marcador interno `extensions.codigoSeguridad = 'BAD_USER_INPUT'`, y `formatearErrorGraphQL` restituye ese código controlado como `extensions.code` eliminando `codigoSeguridad` y `stacktrace` de la respuesta final.
   - En `tests/graphql/005-falla-26-alias.{resolver,http}.test.ts` (`CA-5`), se estructuró el escenario combinado con `a1` exitoso (o sobre una cuenta auxiliar válida) seguido de `a2` fallido sobre la cuenta objetivo en la misma operación, demostrando que ambos alias ejecutan el resolver y el segundo incrementa el contador hasta disparar `TOO_MANY_REQUESTS`.
   - En `src/graphql/rate-limit.ts`, `obtenerIpCliente` toma únicamente `req.ip` o `req.socket?.remoteAddress`, ignorando `X-Forwarded-For` falso (verificado explícitamente en `CA-6` HTTP).

---

## Entrada #2 — Falla #29 y Falla #8: Batching HTTP y HTTP 500 de `@apollo/server/express4` ante CSRF Simple (Autor: Alejandro Lucas Baldres)

1. **Qué se le pidió al agente:**
   En la rama `feat/006-falla-29-batching-csrf` (etapas de Implementación y Tests), se solicitó bloquear operaciones en lote (`[{ query: ... }]`) y proteger `POST /graphql` y `GET /graphql` contra ataques CSRF usando peticiones simples (`text/plain`, `application/x-www-form-urlencoded`, `multipart/form-data` o sin `Content-Type`), cumpliendo cero `any` en `tsc --noEmit`.
2. **Qué devolvió inicialmente:**
   - Inicialmente se delegó el control CSRF y de batching exclusivamente a las opciones nativas de Apollo Server 4 (`csrfPrevention: true` y `allowBatchedHttpRequests: false`) montadas detrás de `express.json({ limit: '100kb' })` en `src/app.ts`.
   - En los tests unitarios de middlewares Express (`tests/graphql/006-falla-29-batching-csrf.unit.test.ts`), el agente tipó el stub de `next` usando `vi.fn<NextFunction>()`.
3. **Qué estaba mal, incompleto o era inseguro:**
   - **HTTP 500 en lugar de bloqueo controlado 400:** cuando llegaba un `POST /graphql` con `Content-Type: text/plain`, `application/x-www-form-urlencoded`, `multipart/form-data` o sin `Content-Type`, `express.json()` no parseaba el cuerpo y dejaba `req.body === undefined`. Al llegar así a `expressMiddleware` de `@apollo/server/express4`, el adaptador lanzaba un error interno devolviendo **HTTP `500`** con mensaje en inglés antes de ejecutar `csrfPrevention`, violando el contrato de errores (`BAD_REQUEST` en castellano) y exponiendo comportamiento anómalo ante un vector CSRF simple.
   - **Error de compilación estricta con `NextFunction`:** `vi.fn<NextFunction>()` falla en `npm run typecheck` porque `NextFunction` en `@types/express` posee sobrecargas (`(err?: any) => void` / `'router'` / `'route'`) incompatibles con la firma genérica de `vi.fn`.
4. **Cómo se detectó:**
   Los tests HTTP `CA-2` y `CA-5` en `tests/graphql/006-falla-29-batching-csrf.http.test.ts` detectaron la respuesta HTTP `500` para peticiones `POST` con `Content-Type` no JSON, y `npm run typecheck` reportó el fallo de tipado sobre `NextFunction`.
5. **Cómo se corrigió:**
   - Se diseñó una defensa en profundidad en `src/graphql/seguridad.ts` y `src/app.ts` con orden explícito de middlewares: `rechazarMutacionesPorGet` → `protegerCsrfGraphQL` (antes de `express.json()`, rechazando con HTTP `400` y `BAD_REQUEST` tanto `POST` simples sin preflight como `POST` no-JSON aunque envíen preflight) → `express.json({ limit: LIMITE_BODY_GRAPHQL })` → `manejarErrorTamanoGraphQL` → `rechazarBatchingHttp` (después de `express.json()`, bloqueando cuerpos `Array` con HTTP `400` y `BAD_USER_INPUT` antes de crear contexto) → `crearMiddlewareGraphQL()`.
   - Se mantuvo `allowBatchedHttpRequests: false` y `csrfPrevention: true` en `crearServidorApollo()` (`src/graphql/servidor.ts`) junto con la traducción al castellano en `formatearErrorGraphQL` para cubrir también invocaciones directas (`executeHTTPGraphQLRequest` y `GET /graphql` sin preflight).
   - En los tests unitarios se aplicó el patrón limpio sin `any`: `const nextMock = vi.fn<() => void>(); const next: NextFunction = () => { nextMock(); };`.

---

<!-- Marcador reservado para Ola 5 — Marianela Belardinelli (docs/023-cierre-belardinelli): Entradas #3 y #4 -->

<!-- Marcador reservado para Ola 5 — Julieta Dabús (docs/024-cierre-dabus): Entradas #5 y #6 -->
