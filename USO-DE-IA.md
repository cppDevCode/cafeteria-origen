# Uso Crítico de Inteligencia Artificial — TP Final Cafetería Origen

Este registro documenta **6 intervenciones críticas** (2 por integrante) donde el equipo evaluó, detectó errores, vacíos de seguridad o problemas de diseño en salidas generadas por el agente IA, y explica cómo fueron corregidos manteniendo la metodología **SDD + TDD** y los estándares de `AGENTS.md`.

## Resumen del Registro

| # | Rama / Falla o Funcionalidad | Autor/a | Eje crítico detectado | Estado |
|---|---|---|---|---|
| **#1** | `feat/005-falla-26-alias` — Falla #26 + Falla #12 | Alejandro Lucas Baldres | Sobrescritura de `extensions.code` en Apollo 4, `executeFieldsSerially` en campos *non-null* y rechazo de `X-Forwarded-For` | Documentada |
| **#2** | `feat/006-falla-29-batching-csrf` — Falla #29 + Falla #8 | Alejandro Lucas Baldres | HTTP 500 de `@apollo/server/express4` ante CSRF con `Content-Type` simple y tipado estricto de `NextFunction` | Documentada |
| **#3** | `feat/008-catalogo-con-filtros` — Funcionalidad 2 | Marianela Belardinelli | Declaración prematura de cumplimiento, `ILIKE ... ESCAPE` incompatible con `pg-mem` y `ZodType<T>` con `.transform()` | Documentada |
| **#4** | `feat/013-falla-28-costo` — Falla #28 | Marianela Belardinelli | Error de realms CJS/ESM de `graphql-js` en `limiteDeCosto` y calibración `limit: 500` vs presupuesto de costo | Documentada |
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

## Entrada #3 — Funcionalidad 2 (`feat/008-catalogo-con-filtros`): Auditoría Incompleta, `ILIKE ... ESCAPE` en `pg-mem` y `ZodType<T>` con `.transform()` (Autora: Marianela Belardinelli)

1. **Qué se le pidió al agente:**
   En la rama `feat/008-catalogo-con-filtros`, se solicitó especificar e implementar las consultas `Query.productos(filtro)` (con filtros `tipo`, `origen`, `texto` literal y `precioMax` sobre `calcularPrecio()`) y `Query.producto(id)`, respetando el ciclo SDD → TDD, el helper `validarConZod<T>` en `src/graphql/errores.ts`, compatibilidad completa con `pg-mem` sin Docker y las reglas de `AGENTS.md`.
2. **Qué devolvió inicialmente:**
   - En una primera pasada de verificación sobre la rama inicial, el agente dio por cumplidas las convenciones de `AGENTS.md` sin auditar línea por línea la coherencia entre `spec.md`, `tasks.md` y los nombres de los tests.
   - En la especificación técnica (`plan.md`), el agente diseñó el filtro de texto libre mediante `nombre ILIKE $n ESCAPE '\'` en SQL para neutralizar comodines `%` y `_`, y definió `esquemaIdProducto` con `.transform(Number)` para convertir `id: ID!` a entero dentro del esquema Zod.
3. **Qué estaba mal, incompleto o era inseguro:**
   - **Validación superficial del proceso SDD/TDD:** declarar cumplidas las convenciones sin comprobar trazabilidad `CA-N` ↔ tests ni calidad de la spec rompe la disciplina SDD del equipo (`AGENTS.md` §4).
   - **Incompatibilidad de `ILIKE ... ESCAPE` con `pg-mem 3.0.14`:** el parser SQL de `pg-mem` (motor utilizado por `npm test` sin Docker) no soporta la cláusula `ESCAPE` en `ILIKE`, por lo que la consulta habría fallado en tiempo de ejecución en toda la pirámide de tests.
   - **Incompatibilidad de `.transform()` con `validarConZod<T>(esquema: z.ZodType<T>)`:** la firma genérica de `validarConZod<T>` exige que el tipo de entrada y el tipo de salida del esquema coincidan (`ZodType<T, ZodTypeDef, T>`). Un esquema `z.string().transform(Number)` cambia `string -> number` y falla en `tsc --noEmit` (`strict: true`); además faltaba acotar explícitamente el tope superior `INT4` (`2147483647`) en `id` para evitar errores SQL de desbordamiento (`22003`) ante IDs numéricos gigantes.
4. **Cómo se detectó:**
   - La falta de auditoría real en el primer intento fue detectada por revisión humana de Marianela, que ordenó rehacer la rama desde cero con control explícito en cada hito.
   - La incompatibilidad de `ILIKE ... ESCAPE` con `pg-mem`, el conflicto de tipos con `validarConZod<T>` y el borde de desbordamiento `INT4` fueron detectados durante la revisión humana del Pull Request `#15` (por Alejandro) sobre la especificación, antes de entrar en la fase de código.
5. **Cómo se corrigió:**
   - Se registró un commit específico de corrección de especificación (`e520892` — `spec: corregir 008-catalogo-con-filtros (compatibilidad pg-mem, tipado e id INT4)`) antes de escribir tests (`875324d`) e implementación (`6667bbc`).
   - En `src/services/catalogo.service.ts`, el filtro `texto` pasó a usar `ILIKE $n` parametrizado con `%texto%` y un refinamiento en memoria mediante comparación literal (`includes` normalizado sin comodines), funcionando de forma idéntica en `pg-mem` y PostgreSQL 16 sin SQL dinámico.
   - En `src/graphql/resolvers/producto.resolvers.ts`, `esquemaIdProducto` se mantuvo como `z.string()` refinado a entero positivo `<= 2147483647` y la conversión `Number(idValidado)` se realiza en el resolver delgado tras `validarConZod`, logrando compilación estricta limpia y rechazo controlado con `BAD_USER_INPUT` ante IDs que excedan `INT4`.

---

## Entrada #4 — Falla #28 (`feat/013-falla-28-costo`): Cruce de Realms CJS/ESM de `graphql-js` en `limiteDeCosto` y Calibración de `limit: 500` vs Presupuesto (Autora: Marianela Belardinelli)

1. **Qué se le pidió al agente:**
   En la rama `feat/013-falla-28-costo` (fase verde sobre los tests en rojo `d4e5fcb`), se solicitó implementar la regla AST `limiteDeCosto(1000)` en `src/graphql/seguridad.ts` inspeccionando los tipos del esquema (`GraphQLNonNull`, `GraphQLList`, `GraphQLObjectType`, `GraphQLInterfaceType`) para ponderar listas y relaciones anidadas, junto con el argumento `limit: Int` acotado a `1..100` (`esquemaLimiteListado`) en listados y servicios.
2. **Qué devolvió inicialmente:**
   - En la primera versión de `calcularCostoSeleccion` (`src/graphql/seguridad.ts`), el agente importó los helpers estándar `getNamedType`, `getNullableType`, `isObjectType`, `isInterfaceType` e `isListType` directamente desde `'graphql'` y escribió `obtenerFragmento: (nombre: string) => FragmentDefinitionNode | undefined`.
   - En el cálculo del factor de lista para `limit`, inicialmente consideró aplicar el valor literal recibido directamente como multiplicador antes de acotar su rango.
3. **Qué estaba mal, incompleto o era inseguro:**
   - **Fallo de realms CJS/ESM en tiempo de ejecución (HTTP 500):** bajo Vitest (ESM), `seguridad.ts` importaba la copia ESM de `graphql`, mientras que `@apollo/server` construye el `GraphQLSchema` internamente con la copia CommonJS de `graphql`. Al invocar `getNamedType`/`isObjectType`/`isListType` sobre el esquema recibido en `context.getSchema()`, `graphql-js` ejecutaba verificaciones `instanceof` entre dos instancias distintas del paquete y lanzaba `Error: Cannot use GraphQLObjectType "Query" from another module or realm`, degradando la validación a **HTTP `500`** (`INTERNAL_SERVER_ERROR`) en toda la API.
   - **Enmascaramiento del contrato de errores (`BAD_USER_INPUT` vs `TOO_MANY_REQUESTS`) y descalibración de queries legítimas:** si `productos(limit: 500) { id nombre }` usaba `500` como multiplicador en AST, el presupuesto de `1000` se superaba en validación devolviendo `TOO_MANY_REQUESTS` en lugar de llegar a Zod y devolver `BAD_USER_INPUT` por límite fuera de `1..100` (`CA-4`); además, un presupuesto mal calibrado podía bloquear consultas reales del dominio como `ColaDeLaBarra` o la consulta legítima de 6 niveles de la Falla #27.
   - **Error de tipado estricto (`Maybe`):** `ValidationContext.getFragment()` retorna `FragmentDefinitionNode | null | undefined`, incompatible con `FragmentDefinitionNode | undefined` bajo `strictNullChecks`.
4. **Cómo se detectó:**
   - Los 4 tests unitarios (`013-falla-28-costo.unit.test.ts`, que ejecutaban `validate()` íntegramente en ESM) pasaron en verde, pero los **10 tests de integración `resolver` y `http`** fallaron inmediatamente al ejecutar `npx vitest run` con el error `Cannot use GraphQLObjectType "Query" from another module or realm`.
   - `npm run typecheck` detectó la incompatibilidad de `null | undefined` en `obtenerFragmento`, y el cálculo explícito de costos contra `ColaDeLaBarra` (`850 <= 1000`), la consulta de 6 niveles de `012` (`209 <= 1000`) y `productos(limit: 500)` (`CA-4`) evidenció la interacción entre la regla AST y Zod.
5. **Cómo se corrigió:**
   - En `src/graphql/seguridad.ts`, se reemplazaron las llamadas dependientes de `instanceof` por guardas puras sin `any` basadas en `Object.prototype.toString.call(tipo)` (`'[object GraphQLNonNull]'` y `'[object GraphQLList]'` vía `Symbol.toStringTag`) y verificación estructural `typeof tipo.getFields === 'function'` (`esTipoNoNulo`, `esTipoLista`, `desenvolverTipoSinNulo`, `desenvolverTipoNombrado`, `tieneCamposGraphQL`), manteniendo compatibilidad idéntica en CJS y ESM.
   - En `obtenerFactorLista`, los literales `limit` válidos (`1..100`) escalan como `Math.ceil(valor / 5)`, mientras que un literal fuera de rango (como `500`) aplica `FACTOR_LISTA_DEFECTO = 10` para que una consulta simple con `limit: 500` llegue a `esquemaLimiteListado` y responda `BAD_USER_INPUT` sin reflejar la entrada, mientras las combinaciones masivas de listados anidados siguen bloqueándose en AST con `TOO_MANY_REQUESTS` antes de tocar PostgreSQL.
   - Se actualizó la firma de `obtenerFragmento` a `FragmentDefinitionNode | null | undefined` y se verificó la pirámide completa en verde (`14/14` tests de `013`, suites de `012` y `015`, `typecheck` y `check:security`) sin modificar un solo test de la fase roja.

---

<!-- Marcador reservado para Ola 5 — Julieta Dabús (docs/024-cierre-dabus): Entradas #5 y #6 -->
