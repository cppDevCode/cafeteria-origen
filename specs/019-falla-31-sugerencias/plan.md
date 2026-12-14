# Plan Técnico 019 — Falla #31: Sugerencias de Esquema, Reflejo de Entrada y Controles Generales de Seguridad

**Rama de trabajo:** `feat/019-falla-31-sugerencias` (rama base: `develop`).

## 1. Decisiones de Arquitectura

### 1.1 Detección estructural de coerción de variables en `formatearErrorGraphQL` (`src/graphql/seguridad.ts`)

Al analizar `graphql@16.15.0` (`graphql/execution/values.js`) y `@apollo/server@4.13.0` (`requestPipeline.js` e `internalErrorClasses.js`):

- Cuando `getVariableValues` detecta un error en las variables enviadas (`got invalid value`, `of required type` o `of non-null type`), construye un `GraphQLError` con `nodes: varDefNode`, cuyo `kind` es `Kind.VARIABLE_DEFINITION`.
- Apollo Server 4 identifica ese error en `isBadUserInputGraphQLError` comprobando exactamente `error.nodes[0].kind === Kind.VARIABLE_DEFINITION` y lo envuelve en `UserInputError` (subclase de `GraphQLError`) con `extensions.code = 'BAD_USER_INPUT'`, preservando `nodes: graphqlError.nodes`.
- Por el contrario, los errores `BAD_USER_INPUT` propios del dominio (`errorEntradaInvalida` y `validarConZod` en `src/graphql/errores.ts`) se lanzan dentro de resolvers: `graphql-js` les asocia nodos `Kind.FIELD` (o ninguno en invocaciones unitarias directas), **nunca** `Kind.VARIABLE_DEFINITION`.

Por lo tanto, se implementa en `src/graphql/seguridad.ts` una función pura basada exclusivamente en el AST real de `graphql-js` (sin coincidencia frágil de texto en inglés y sin código de respaldo artificial para objetos sintéticos de test):

```ts
export const MENSAJE_CONSULTA_INVALIDA = 'La consulta GraphQL no es válida.';
export const MENSAJE_VARIABLES_INVALIDAS =
  'Los datos enviados en las variables de la consulta no son válidos.';

export function esErrorCoercionVariable(error: unknown): boolean {
  if (!(error instanceof GraphQLError)) {
    return false;
  }
  return Boolean(error.nodes?.some((nodo) => nodo.kind === Kind.VARIABLE_DEFINITION));
}
```

> **Criterio de testing sin código de producción artificial:** Los tests unitarios de `esErrorCoercionVariable` y `formatearErrorGraphQL` construirán un `GraphQLError` real adjuntando un `VariableDefinitionNode` real obtenido mediante `parse(...)` de `graphql` (sin `any`), complementado con tests de integración a nivel `executeOperation` y HTTP sobre `POST /graphql`.

### 1.2 Reemplazo completo del mensaje en producción vs. recorte parcial de `"Did you mean"`

Ante un `GRAPHQL_VALIDATION_FAILED` en `NODE_ENV === "production"` (distinto de `INTROSPECTION_DISABLED` y sin `extensions.codigoSeguridad`), se decide **reemplazar el `message` completo** por `MENSAJE_CONSULTA_INVALIDA` (`"La consulta GraphQL no es válida."`) en lugar de recortar únicamente la subcadena `"Did you mean ..."`:

1. El mensaje original de `graphql-js` (p. ej. `Cannot query field "cambiarRool" on type "Mutation". Did you mean "cambiarRol"?`) también expone nombres de tipos internos del esquema (`Query`, `Mutation`, `FiltroProductos`, etc.) y repite literalmente el identificador o literal inline enviado por el usuario (por ejemplo `Int cannot represent non-integer value: "<script>alert(1)</script>"`).
2. Reemplazar el mensaje completo elimina de una sola vez: sugerencias `"Did you mean"`, nombres de campos y tipos del esquema, texto en inglés (alineado con `AGENTS.md` §5) y cualquier reflejo de literales inline.
3. El mismo criterio y constante (`MENSAJE_CONSULTA_INVALIDA`) se aplica en `production` a `GRAPHQL_PARSE_FAILED`, evitando el reflejo de cadenas como `Syntax Error: Expected Name, found String "<script>alert(1)</script>".` mientras se conserva el detalle de sintaxis en `development` y `test`.

### 1.3 Precedencia en `formatearErrorGraphQL` y propagación del entorno desde `crearServidorApollo`

Se agrega un tercer parámetro opcional `entorno?: string` a `formatearErrorGraphQL(formattedError, error, entorno?)` (default `undefined`, que `esEntornoProduccion(entorno)` resuelve con `process.env.NODE_ENV`), manteniendo **100% de compatibilidad** con todas las llamadas existentes de 2 argumentos (`001` y `004`).

Orden de evaluación dentro de `formatearErrorGraphQL`:

1. **`INTROSPECTION_DISABLED`** (`formattedError.extensions?.validationErrorCode === 'INTROSPECTION_DISABLED'`): devuelve `MENSAJE_INTROSPECCION_DESHABILITADA` con `extensions: { code: 'GRAPHQL_VALIDATION_FAILED' }` y `locations`/`path` si existen (comportamiento exacto de la rama `004`, nunca pisado por la regla genérica de `019`).
2. **Coerción de variables en cualquier entorno** (`codigoOriginal === 'BAD_USER_INPUT' && esErrorCoercionVariable(error)`): devuelve `MENSAJE_VARIABLES_INVALIDAS` con `extensions: { code: 'BAD_USER_INPUT' }` y `locations`/`path` si existen.
3. **Validación y parseo en producción** (`esEntornoProduccion(entorno)`):
   - Para `GRAPHQL_VALIDATION_FAILED`, si trae `extensions.codigoSeguridad` con un código válido de `CODIGOS_CONTROLADOS` (convención de la rama `005`), **no** se reemplaza: continúa al paso 4 para conservar su mensaje propio.
   - Para cualquier otro `GRAPHQL_VALIDATION_FAILED` o para `GRAPHQL_PARSE_FAILED`, devuelve `MENSAJE_CONSULTA_INVALIDA` con `extensions: { code: codigoOriginal }` y `locations`/`path` si existen.
4. **Resto de `CODIGOS_CONTROLADOS`** (incluyendo `BAD_USER_INPUT` del dominio, errores de reglas AST con `extensions.codigoSeguridad`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `TOO_MANY_REQUESTS`, `BAD_REQUEST`, y `GRAPHQL_VALIDATION_FAILED`/`GRAPHQL_PARSE_FAILED` fuera de producción): conserva `formattedError.message`, `locations`/`path` y `extensions: { code: codigoOriginal }` (eliminando siempre `stacktrace` y cualquier otra extensión interna).
5. **Fallback no controlado:** devuelve `'Ocurrió un error interno.'` con `extensions: { code: 'INTERNAL_SERVER_ERROR' }`.

En `src/graphql/servidor.ts`, el **único cambio** consiste en propagar el entorno ya calculado (`enProduccion`) al formateador dentro de `crearServidorApollo`:

```ts
formatError: (formattedError, error) =>
  formatearErrorGraphQL(formattedError, error, enProduccion ? 'production' : 'development'),
```

Esto garantiza que el modo producción funcione de forma idéntica tanto al probar con `crearServidorApollo(undefined, { entorno: 'production' })` (patrón de `004-falla-25-introspeccion.resolver.test.ts` sin mutar `process.env.NODE_ENV`) como en HTTP con `process.env.NODE_ENV = 'production'` mediante `crearMiddlewareGraphQL()`.

### 1.4 Compatibilidad con reglas AST de seguridad (`extensions.codigoSeguridad` de la rama `005`) y coordinación de `rebase`

En Apollo Server 4, todo error emitido desde `validationRules` se envuelve en `ValidationError` sobrescribiendo `extensions.code` con `'GRAPHQL_VALIDATION_FAILED'`, pero conservando las demás propiedades de `extensions`. La convención acordada por el equipo a partir de la rama `005` (Falla #26 — `limiteDeAlias`, extensible a profundidad #27 y costo #28) consiste en marcar los errores de reglas AST propias con `extensions.codigoSeguridad` (con un código válido de `CODIGOS_CONTROLADOS`).

Por lo tanto, en `NODE_ENV === "production"`, un error `GRAPHQL_VALIDATION_FAILED` conserva su mensaje propio únicamente en dos casos:

1. `extensions.validationErrorCode === 'INTROSPECTION_DISABLED'` (convención nativa de Apollo Server manejada por la rama `004`).
2. `extensions.codigoSeguridad` presente y perteneciente a `CODIGOS_CONTROLADOS` (convención del equipo introducida en la rama `005`).

Todos los demás errores `GRAPHQL_VALIDATION_FAILED` en producción se reemplazan por `MENSAJE_CONSULTA_INVALIDA` (`"La consulta GraphQL no es válida."`), conservando `locations` y `extensions: { code }`.

> **Coordinación Git con la rama `005` (PR #13):** Tanto `005` como `019` modifican `formatearErrorGraphQL` en `src/graphql/seguridad.ts` (y `crearServidorApollo` en `src/graphql/servidor.ts`). La rama que se integre segunda en `develop` deberá resolver el conflicto en el `rebase` manteniendo tanto el puente `codigoSeguridad` de `005` como las reglas de sanitización de `019`, y verificar que los tests de ambas ramas sigan en verde.

### 1.5 Migración de los 4 controles generales de `tests/seguridad.test.ts`

Se crea `tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts`, que ingresa automáticamente a `npm run test:seguridad` por el patrón `tests/graphql/**/*falla-*.test.ts` de `vitest.seguridad.config.ts` y corre también en `npm test` sin Docker:

1. **Superusuario de base de datos:** Ejecuta la misma consulta sobre `current_user` y `pg_roles` (`rolsuper`) aprovechando el soporte ya configurado en `src/db.ts` para `pg-mem` (y PostgreSQL real cuando `USE_REAL_DB=true`), verificando `es_superusuario === false`.
2. **Contraseñas hasheadas con bcrypt:** Invoca `inicializarBase()` en `beforeAll`, consulta `SELECT username, password FROM usuarios`, verifica `rows.length > 0` y que todas cumplan `/^\$2[aby]\$\d{2}\$/`.
3. **Ausencia de `innerHTML` en cliente:** Recorre `src/public/js/*.js` verificando que ningún archivo (salvo uso explícito de `DOMPurify`) contenga `/\.innerHTML\s*=/`.
4. **Cabeceras de seguridad:** Envía `GET /` sobre `app` con `supertest` verificando `content-security-policy`, `x-content-type-options: nosniff`, `x-frame-options` o `frame-ancestors` en CSP, y `referrer-policy`.

`tests/seguridad.test.ts` **no se modifica ni se elimina** en esta rama (queda una duplicación temporal y documentada de estos 4 controles hasta que la rama `020` valide la tabla de equivalencias y retire `tests/seguridad.test.ts`).

---

## 2. Auditoría de Compatibilidad con Tests Existentes

Se revisaron todas las suites existentes en `tests/graphql/` y `tests/seguridad.test.ts` para garantizar cero regresiones:

| Suite revisada | Qué aserta hoy en `errors[].message` / `extensions.code` | Impacto de `019` |
|---|---|---|
| `001-endpoint-unico.*.test.ts` | `INTERNAL_SERVER_ERROR` (`'Ocurrió un error interno.'`), errores de dominio (`BAD_USER_INPUT`, `NOT_FOUND`, `UNAUTHENTICATED`, `FORBIDDEN`, `TOO_MANY_REQUESTS`) y `rechazarMutacionesPorGet`. | Sin impacto (`formatearErrorGraphQL` conserva 2 argumentos y los errores de dominio no tienen `Kind.VARIABLE_DEFINITION`). |
| `002-sesion-login-logout-yo.*.test.ts` y `002-seguridad-login.http.test.ts` | `UNAUTHENTICATED` (`'Usuario o contraseña incorrectos.'`) y `BAD_USER_INPUT` de `esquemaLogin` (Zod). | Sin impacto (son errores de dominio lanzados en el resolver). |
| `004-falla-25-introspeccion.*.test.ts` | `INTROSPECTION_DISABLED` → `GRAPHQL_VALIDATION_FAILED` con `'La introspección del esquema está deshabilitada en producción.'` y `locations`. | Sin impacto (`INTROSPECTION_DISABLED` se evalúa primero en `formatearErrorGraphQL`). |
| `016-resenas.*.test.ts` | CA-1..CA-8 y CA-10 asertan mensajes de dominio (`UNAUTHENTICATED` y Zod `BAD_USER_INPUT`). CA-9 (`puntaje: 4.5` por variable) aserta únicamente `extensions.code === 'BAD_USER_INPUT'`. CA-12 (`autor` inline) corre en `test` y aserta únicamente `extensions.code === 'GRAPHQL_VALIDATION_FAILED'`. | Sin impacto (CA-9 sigue recibiendo `BAD_USER_INPUT`, ahora con mensaje seguro en castellano). |
| `tests/seguridad.test.ts` | 24 tests sobre rutas REST y controles generales. | Sin impacto (no se modifica ni se eliminan rutas REST en `019`). |

---

## 3. Archivos a Crear o Modificar

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `src/graphql/seguridad.ts` | Modificar | Exportar `MENSAJE_CONSULTA_INVALIDA`, `MENSAJE_VARIABLES_INVALIDAS` y `esErrorCoercionVariable`; actualizar `formatearErrorGraphQL(formattedError, error, entorno?)` para sanear coerción de variables en todos los entornos y `GRAPHQL_VALIDATION_FAILED`/`GRAPHQL_PARSE_FAILED` solo en producción. |
| `src/graphql/servidor.ts` | Modificar | Único cambio: conectar `formatError` en `crearServidorApollo` pasando el entorno efectivo (`enProduccion ? 'production' : 'development'`). |
| `tests/graphql/019-falla-31-sugerencias.unit.test.ts` | Crear | Tests unitarios de `esErrorCoercionVariable` y `formatearErrorGraphQL` usando `GraphQLError` reales con nodos AST `Kind.VARIABLE_DEFINITION` (`CA-1`, `CA-3`, `CA-4`, `CA-5`, `CA-6`, `CA-7`). |
| `tests/graphql/019-falla-31-sugerencias.resolver.test.ts` | Crear | Tests con `executeOperation` comparando `entorno: 'production'` vs `'development'`/`'test'` para sugerencias, sintaxis, introspección, coerción de variables y errores de dominio (`CA-1`, `CA-3`, `CA-4`, `CA-5`, `CA-6`, `CA-7`). |
| `tests/graphql/019-falla-31-sugerencias.http.test.ts` | Crear | Tests HTTP con `supertest` sobre `POST /graphql` alternando `process.env.NODE_ENV` (`production`, `development`, `test`), replicando las 3 observaciones manuales y verificando ausencia de `"Did you mean"` y de HTML sin escapar (`CA-1`, `CA-3`, `CA-4`, `CA-5`, `CA-6`, `CA-7`). |
| `tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts` | Crear | Migración íntegra a Vitest de los 4 controles generales de `tests/seguridad.test.ts` independientes de REST (`CA-2`). |

**Archivos explícitamente NO modificados en esta rama:** `src/graphql/schema.graphql`, `src/graphql/errores.ts`, `tests/seguridad.test.ts`, `scripts/check-security.ts`, `docker-compose.yml` y `specs/016-resenas/spec.md`.

---

## 4. Riesgos de Seguridad y Controles

| Riesgo | Control aplicado | Verificación |
|---|---|---|
| **Falla #31 — Descubrimiento del esquema mediante sugerencias `"Did you mean"` en producción** | En `NODE_ENV === 'production'`, `formatearErrorGraphQL` reemplaza todo `GRAPHQL_VALIDATION_FAILED` (salvo `INTROSPECTION_DISABLED` y errores marcados con `extensions.codigoSeguridad`) y `GRAPHQL_PARSE_FAILED` por `MENSAJE_CONSULTA_INVALIDA`. | `CA-1`, `CA-3`, `CA-4`, `CA-5` en `npm test` y `npm run test:seguridad`. |
| **Fallas #5–#7 — XSS reflejado en mensajes de error (`graphql-js`)** | `esErrorCoercionVariable` detecta errores `BAD_USER_INPUT` con nodo AST `Kind.VARIABLE_DEFINITION` y reemplaza su mensaje por `MENSAJE_VARIABLES_INVALIDAS` en todos los entornos; en producción también se sanean `GRAPHQL_VALIDATION_FAILED` y `GRAPHQL_PARSE_FAILED`. | `CA-1`, `CA-5`, `CA-6` + `npm run check:security` (`XSS-02`, `XSS-03`). |
| **Regresión de Falla #25 (`004`) y reglas AST con `codigoSeguridad` (`005`) en producción** | `INTROSPECTION_DISABLED` y `extensions.codigoSeguridad` válido se excluyen del reemplazo genérico de `GRAPHQL_VALIDATION_FAILED` en producción. | `CA-4` y suite `004-falla-25-introspeccion.*.test.ts`. |
| **Degradación de mensajes de dominio o fuga de `stacktrace` (Fallas #21–#22)** | Solo se interceptan errores con `Kind.VARIABLE_DEFINITION` para `BAD_USER_INPUT`; toda respuesta elimina `stacktrace` y conserva únicamente `extensions: { code }`. | `CA-7`, suite `001` y `npm run check:security` (`VAL-06`). |
| **Pérdida de cobertura de controles generales OWASP al retirar `tests/seguridad.test.ts` en rama `020`** | Migración sin debilitamiento de los 4 controles generales a `019-falla-31-sugerencias.controles-generales.test.ts` + tabla completa de 24 tests en `tasks.md`. | `CA-2` + `npm run test:seguridad` + `npm run check:security` (`SQLI-05`, `XSS-01`, `AUTH-01`, `AUTH-02`, `CFG-01`). |
