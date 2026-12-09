# Plan Técnico 004 — Falla #25: Introspección y Exploradores Interactivos Deshabilitados en Producción

## 1. Decisiones de Arquitectura

### 1.1 Configuración explícita por entorno en `crearServidorApollo` (`src/graphql/servidor.ts`)
- Se define en `src/graphql/seguridad.ts` la función pura `esEntornoProduccion(entorno?: string): boolean` que evalúa `(entorno ?? process.env.NODE_ENV) === 'production'` y la constante `MENSAJE_INTROSPECCION_DESHABILITADA = 'La introspección del esquema está deshabilitada en producción.'`.
- Se extiende `crearServidorApollo(resolversExtra?: Resolvers<ContextoGraphQL>, opciones?: OpcionesServidorApollo)` manteniendo **compatibilidad hacia atrás al 100%** con todas las llamadas existentes (`crearServidorApollo()` y `crearServidorApollo(resolversExtra)` de las suites `001`, `002` y `016`).
- `OpcionesServidorApollo` declara `{ readonly entorno?: string }`. A partir de `const enProduccion = esEntornoProduccion(opciones?.entorno)`:
  - `introspection: !enProduccion` (cumpliendo explícitamente `AGENTS.md` §6.8 sin depender de comportamientos implícitos del framework).
  - `plugins: enProduccion ? [ApolloServerPluginLandingPageDisabled()] : []`, importando `ApolloServerPluginLandingPageDisabled` desde `@apollo/server/plugin/disabled` para suprimir por completo Apollo Sandbox / Landing Page en producción.

### 1.2 Selección dinámica por entorno en `crearMiddlewareGraphQL` (`src/graphql/servidor.ts`)
- En la implementación de `001`, `crearMiddlewareGraphQL()` almacenaba una única promesa singleton (`promesaMiddlewareGraphQL`) inicializada en la primera petición HTTP. Si la aplicación atendía primero peticiones en `NODE_ENV=test` y luego se evaluaba comportamiento de `NODE_ENV=production` sobre `app`, la instancia cacheada conservaba `introspection: true` y la Landing Page habilitada.
- Para garantizar aislamiento determinístico sin sobrecarga por petición, `crearMiddlewareGraphQL()` mantiene un par de promesas perezosas separadas según `esEntornoProduccion(process.env.NODE_ENV)`:
  - Instancia no productiva (`entorno: 'development'` / `'test'`, con introspección habilitada).
  - Instancia productiva (`entorno: 'production'`, con `introspection: false` y `ApolloServerPluginLandingPageDisabled()`).

### 1.3 Sanitización del mensaje de introspección en `formatearErrorGraphQL` (`src/graphql/seguridad.ts`)
- Cuando `introspection: false` rechaza `__schema` o `__type`, Apollo Server 4 genera un error con `extensions.code === 'GRAPHQL_VALIDATION_FAILED'` y `extensions.validationErrorCode === 'INTROSPECTION_DISABLED'`, cuyo `message` por defecto está en inglés y revela tecnología e instrucciones internas (`"GraphQL introspection is not allowed by Apollo Server... pass introspection: true to ApolloServer in production"`).
- En `formatearErrorGraphQL`, cuando `formattedError.extensions?.validationErrorCode === 'INTROSPECTION_DISABLED'` (o el mensaje corresponde al bloqueo de introspección), se devuelve:
  ```ts
  {
    message: MENSAJE_INTROSPECCION_DESHABILITADA,
    ...(formattedError.locations ? { locations: formattedError.locations } : {}),
    ...(formattedError.path ? { path: formattedError.path } : {}),
    extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
  }
  ```
  cumpliendo el contrato de errores en castellano (`AGENTS.md` §5) y evitando *fingerprinting* del servidor (`AGENTS.md` §6.8).

### 1.4 Integración transversal en `npm run test:seguridad` (`vitest.seguridad.config.ts` y `package.json`)
- Se crea `vitest.seguridad.config.ts` con `include: ['tests/graphql/**/*seguridad*.test.ts', 'tests/graphql/**/*falla-*.test.ts']` y `setupFiles: ['tests/setup-vitest.ts']`.
- Se actualiza el script `"test:seguridad"` en `package.json` para encadenar tras la batería heredada del TP4 la ejecución `vitest run --config vitest.seguridad.config.ts --configLoader runner`.
- **Beneficio para todo el equipo en Ola 3:** Cualquier test futuro nombrado `*falla-26*` a `*falla-32*` o `*seguridad*` dentro de `tests/graphql/` queda incluido automáticamente en `npm run test:seguridad` sin que las demás ramas paralelas deban volver a editar `package.json`.

---

## 2. Archivos a Crear o Modificar

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `src/graphql/seguridad.ts` | Modificar | Exportar `esEntornoProduccion`, `MENSAJE_INTROSPECCION_DESHABILITADA` y normalizar errores `INTROSPECTION_DISABLED` en `formatearErrorGraphQL`. |
| `src/graphql/servidor.ts` | Modificar | Configurar `introspection: !enProduccion` y `ApolloServerPluginLandingPageDisabled()` en `crearServidorApollo`, y separar instancias productiva/no-productiva en `crearMiddlewareGraphQL`. |
| `vitest.seguridad.config.ts` | Crear | Configuración Vitest dedicada a suites GraphQL de seguridad (`*seguridad*` y `*falla-*`). |
| `package.json` | Modificar | Extender `"test:seguridad"` para ejecutar también `vitest.seguridad.config.ts`. |
| `tests/graphql/004-falla-25-introspeccion.unit.test.ts` | Crear | Tests unitarios de `esEntornoProduccion` y sanitización de `INTROSPECTION_DISABLED` en `formatearErrorGraphQL`. |
| `tests/graphql/004-falla-25-introspeccion.resolver.test.ts` | Crear | Tests con `executeOperation` comparando `entorno: 'production'` vs `'development'`/`'test'` para `__schema`, `__type` y `__typename`. |
| `tests/graphql/004-falla-25-introspeccion.http.test.ts` | Crear | Tests HTTP con `supertest` sobre `/graphql` verificando bloqueo de `__schema`/`__type` (incluso con alias y rol `ADMIN`) y ausencia total de HTML Sandbox/Playground en `GET /graphql` en producción. |

---

## 3. Controles de Seguridad Verificados

| Riesgo | Control aplicado | Verificación |
|---|---|---|
| **Falla #25 — Descarga completa del esquema en producción** | `introspection: false` cuando `NODE_ENV === 'production'`, bloqueando `__schema` y `__type` con o sin alias. | `CA-1`, `CA-2` en `npm test` y `npm run test:seguridad`. |
| **Falla #25 — Exposición de Sandbox / Playground en producción** | `ApolloServerPluginLandingPageDisabled()` activo en producción; `GET /graphql` con `Accept: text/html` no devuelve HTML. | `CA-3` en `004-falla-25-introspeccion.http.test.ts`. |
| **Exposición de tecnología e instrucciones internas (Fallas #21–#22)** | `formatearErrorGraphQL` reemplaza el mensaje en inglés de Apollo por `MENSAJE_INTROSPECCION_DESHABILITADA` sin `stacktrace`. | `CA-1`, `CA-2` y `npm run check:security` (`VAL-06`). |
