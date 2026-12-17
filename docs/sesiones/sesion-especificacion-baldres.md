# Sesión de Trabajo con IA — Especificación SDD (`004-falla-25-introspeccion`)

- **Integrante:** Alejandro Lucas Baldres
- **Rol en la sesión:** Especificación SDD (Spec-Kit) de seguridad GraphQL — Ola 3
- **Rama asociada:** `feat/004-falla-25-introspeccion` (PR `#12`, mergeada en `53599c6`)
- **Agente utilizado:** Antigravity
- **Metodología aplicada:** Spec-Driven Development (`AGENTS.md` §4.1) previo a TDD (`spec:` → revisión humana en PR → `test: (rojo)` → `feat: (verde)`)
- **Commits trazables de la unidad:**
  1. `225afc2` — `spec: 004-falla-25-introspeccion`
  2. `d2bd010` — `test: 004-falla-25-introspeccion (rojo)`
  3. `6c9d12f` — `feat: 004-falla-25-introspeccion (verde)`

---

## 1. Contexto Inicial y Prompt de Especificación

> **Usuario (Alejandro):**
> Necesitamos especificar con Spec-Kit la **Rama 1.4 (`feat/004-falla-25-introspeccion`)** siguiendo `AGENTS.md` y `docs/Planificacion.md`.
> Creá únicamente `specs/004-falla-25-introspeccion/{spec.md, plan.md, tasks.md}` antes de tocar tests o código de producción.
> Requisitos clave:
> 1. Deshabilitar introspección (`__schema` y `__type`) y Apollo Sandbox / Playground HTML cuando `NODE_ENV === "production"`.
> 2. Mantener operativos `__typename` en producción e introspección en `development`/`test`.
> 3. Cumplir el contrato de errores en castellano de `AGENTS.md` §5 sin filtrar `"Apollo Server"`, consejos en inglés ni `stacktrace`.
> 4. Dejar preparada la configuración de `npm run test:seguridad` para ejecutar también suites de seguridad GraphQL (`tests/graphql/`).

---

## 2. Análisis Técnico y Decisiones Debatidas con el Agente

### Decisión 1 — Aislamiento del middleware HTTP por entorno (`crearMiddlewareGraphQL`)
- **Problema detectado durante el diseño (`plan.md` §1.2):**
  En la implementación inicial de `001`, `crearMiddlewareGraphQL()` en `src/graphql/servidor.ts` guardaba un único singleton (`promesaMiddlewareGraphQL`) inicializado en la primera petición. Si en una suite de tests `app` atendía primero una petición en `NODE_ENV=test` y luego otro test cambiaba `process.env.NODE_ENV = 'production'` para verificar la Falla #25, el singleton cacheado seguía usando `introspection: true` y Apollo Sandbox activo.
- **Resolución en `plan.md`:**
  - Agregar `OpcionesServidorApollo` (`{ readonly entorno?: string }`) en `crearServidorApollo(resolversExtra, opciones)` conservando compatibilidad total con `001`, `002` y `016`.
  - Mantener en `crearMiddlewareGraphQL()` promesas perezosas aisladas según `esEntornoProduccion(process.env.NODE_ENV)` (instancia productiva con `introspection: false` y `ApolloServerPluginLandingPageDisabled()`, separada de la instancia no productiva).

### Decisión 2 — Sanitización de `INTROSPECTION_DISABLED` sin *fingerprinting*
- **Hallazgo:**
  Cuando `introspection: false` rechaza `__schema` o `__type`, Apollo Server 4 emite `extensions.code: 'GRAPHQL_VALIDATION_FAILED'` y `extensions.validationErrorCode: 'INTROSPECTION_DISABLED'`, pero con el mensaje en inglés:
  `"GraphQL introspection is not allowed by Apollo Server, but the query contained __schema or __type. To enable introspection, pass introspection: true to ApolloServer in production"`.
- **Resolución en `spec.md` y `plan.md`:**
  Interceptar `formattedError.extensions?.validationErrorCode === 'INTROSPECTION_DISABLED'` en `formatearErrorGraphQL` (`src/graphql/seguridad.ts`) y normalizar la salida a:
  - `message`: `"La introspección del esquema está deshabilitada en producción."`
  - `extensions`: `{ code: "GRAPHQL_VALIDATION_FAILED" }`
  - Sin `stacktrace`, sin `"Apollo Server"` y sin instrucciones internas.

### Decisión 3 — Pirámide de tests y soporte transversal en `vitest.seguridad.config.ts`
- **Resolución en `plan.md` §1.4 y `tasks.md`:**
  - Crear `vitest.seguridad.config.ts` con `include: ['tests/graphql/**/*seguridad*.test.ts', 'tests/graphql/**/*falla-*.test.ts']` y encadenarlo en `package.json` dentro de `"test:seguridad"`. De este modo, las futuras ramas de Ola 3 (`005`, `006`, `012`, `013`, `018`, `019`) quedan automáticamente integradas sin conflictos en `package.json`.
  - Cubrir la unidad en tres niveles: `unit` (`esEntornoProduccion` y `formatearErrorGraphQL`), `resolver` (`executeOperation`) y `http` (`supertest` sobre `POST /graphql` y `GET /graphql` con `Accept: text/html`).

---

## 3. Contrato SDL y Criterios de Aceptación Congelados en `spec.md`

```graphql
# Bloqueados cuando NODE_ENV === "production":
#   Query.__schema: __Schema!
#   Query.__type(name: String!): __Type
#
# Permitido en todos los entornos:
#   <CualquierObjeto>.__typename: String!
```

| Criterio | Resumen verificado antes de TDD |
|---|---|
| **CA-1** | `POST /graphql` en `production` rechaza `__schema` (directo o con alias, incluso con sesión `ADMIN`) con `GRAPHQL_VALIDATION_FAILED` y mensaje en castellano sin mencionar `"Apollo Server"` ni `stacktrace`. |
| **CA-2** | `POST /graphql` en `production` rechaza `__type` (ej. `Mutation`, `Usuario`) con `GRAPHQL_VALIDATION_FAILED` y mismo mensaje sanitizado. |
| **CA-3** | `GET /graphql` con `Accept: text/html` en `production` (con o sin `Apollo-Require-Preflight`) no responde `text/html` ni entrega HTML de Apollo Sandbox / GraphQL Playground. |
| **CA-4** | `POST /graphql` en `production` permite operaciones de negocio legítimas incluyendo `__typename` con HTTP `200`. |
| **CA-5** | `POST /graphql` en `development` y `test` permite `__schema` y `__type` con HTTP `200`. |
| **CA-6** | `npm run test:seguridad` ejecuta la batería OWASP heredada y las suites Vitest de seguridad GraphQL (`*seguridad*`, `*falla-*`) en verde. |

---

## 4. Tareas Atómicas Definidas en `tasks.md` y Trazabilidad

1. **T-1:** `esEntornoProduccion` y normalización de `INTROSPECTION_DISABLED` en `src/graphql/seguridad.ts` → `tests/graphql/004-falla-25-introspeccion.unit.test.ts` (`CA-1`).
2. **T-2:** `introspection: !enProduccion` y `ApolloServerPluginLandingPageDisabled()` en `crearServidorApollo` (`src/graphql/servidor.ts`) → `tests/graphql/004-falla-25-introspeccion.resolver.test.ts` (`CA-1`, `CA-2`, `CA-4`, `CA-5`).
3. **T-3:** Aislamiento de instancia productiva en `crearMiddlewareGraphQL` (`src/graphql/servidor.ts`) → `tests/graphql/004-falla-25-introspeccion.http.test.ts` (`CA-1`..`CA-5`).
4. **T-4:** Creación de `vitest.seguridad.config.ts` y actualización de `package.json` → `CA-6`.
5. **T-5:** Verificación completa (`codegen`, `typecheck`, `test`, `test:seguridad`, `check:security`).

---

## 5. Cierre de la Fase SDD y Transición a TDD

- **Commit `225afc2` (`spec: 004-falla-25-introspeccion`):** creó exclusivamente `specs/004-falla-25-introspeccion/spec.md`, `plan.md` y `tasks.md` (166 líneas), sin modificar `src/` ni `tests/`.
- **Revisión humana en PR #12:** Julieta Dabús auditó los 6 criterios `CA` y el contrato de errores antes del paso a rojo.
- **Resultado posterior en TDD:**
  - `d2bd010` (`test: 004-falla-25-introspeccion (rojo)`): agregó `vitest.seguridad.config.ts` y los 3 archivos de test en rojo genuino.
  - `6c9d12f` (`feat: 004-falla-25-introspeccion (verde)`): implementó `seguridad.ts`, `servidor.ts` y corrigió además la combinación de `Query`/`Mutation` en `src/graphql/resolvers/index.ts`, dejando en verde todos los checks sin modificar ni un solo test de la fase roja.
