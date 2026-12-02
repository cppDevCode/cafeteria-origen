# Plan Técnico 001 — Único Endpoint GraphQL, Contrato SDL Base y Manejo Seguro de Errores

## 1. Decisiones de Arquitectura

### 1.1 Montaje de Apollo Server 4 en Express (`src/app.ts` y `src/graphql/servidor.ts`)
- Se crea una fábrica `crearServidorApollo()` en `src/graphql/servidor.ts` que lee `src/graphql/schema.graphql`, enlaza `resolvers` tipados con `Resolvers<ContextoGraphQL>`, configura `csrfPrevention: true` y registra `formatearErrorGraphQL` como `formatError`.
- Para preservar la compatibilidad sincrónica de `export default app` (requerida por `src/server.ts` y `tests/helpers.ts`) sin condiciones de carrera en el arranque asíncrono `await server.start()` de Apollo Server 4, se encapsula la inicialización en una promesa única (`obtenerMiddlewareGraphQL()`) invocada por la ruta `/graphql`.
- La ruta `/graphql` se monta en `src/app.ts` **antes** del middleware `validarCsrf` heredado de REST (`/api/*`), dado que GraphQL aplica su propia protección anti-CSRF (`csrfPrevention: true` + cookie `SameSite=lax`) mientras que las rutas REST remanentes conservan su guardia durante la transición de las Olas 2 y 3.

### 1.2 Bloqueo Estricto de Mutaciones por `GET`
- Antes de delegar en `expressMiddleware`, un guardia HTTP sobre `/graphql` inspecciona las peticiones `GET`: si el parámetro `query` contiene una definición de operación `mutation` (analizando el AST con `parse` de `graphql` para evitar evasiones con espacios o comentarios), responde inmediatamente con HTTP `405` y formato de error GraphQL (`extensions.code: 'BAD_USER_INPUT'`), garantizando que ningún resolver de mutación pueda ejecutarse jamás por `GET`.

### 1.3 Generación de Tipos y Cero `any` (`codegen.ts`)
- `codegen.ts` genera `src/graphql/generated/types.ts` a partir de `src/graphql/schema.graphql` usando `@graphql-codegen/typescript` y `@graphql-codegen/typescript-resolvers`, mapeando `contextType` hacia `../contexto#ContextoGraphQL` y los modelos internos hacia `../../tipos` donde corresponda.
- Se eliminan las dos únicas ocurrencias heredadas de `any` en el repositorio del TP4:
  - En `src/tipos.ts`: se añade `csrfToken?: string` en `interface Sesion` para suprimir los `as any` de `src/middleware/csrf.ts`.
  - En `src/db.ts`: se reemplaza `= any` por `= QueryResultRow` en la firma genérica `query<T extends QueryResultRow = QueryResultRow>`.

### 1.4 Contexto, Autorización y Manejo de Errores (`contexto.ts`, `errores.ts`, `seguridad.ts`, `loaders.ts`)
- `src/graphql/contexto.ts`: `crearContexto(req, res)` invoca `obtenerSesion(req)` de `src/middleware/sesion.ts`, expone `req`, `res`, `usuario: UsuarioSesion | null` e instancia `loaders: crearLoaders()` frescos por petición.
- `src/graphql/errores.ts`: constructores puros para los códigos del contrato (`errorEntradaInvalida`, `errorNoEncontrado`, `errorNoAutenticado`, `errorProhibido`, `errorDemasiadasPeticiones`), convertidor `validarConZod<T>(esquema, datos)` que traduce `ZodError` a `BAD_USER_INPUT` sin reflejar entradas crudas (prevención XSS reflejado), y guardias reutilizables `exigirAutenticacion(ctx)` y `exigirRol(ctx, rolesPermitidos)`.
- `src/graphql/seguridad.ts`: función `formatearErrorGraphQL(formattedError, error)` que preserva errores con códigos conocidos (`BAD_USER_INPUT`, `NOT_FOUND`, `UNAUTHENTICATED`, `FORBIDDEN`, `TOO_MANY_REQUESTS`, `GRAPHQL_VALIDATION_FAILED`, `BAD_REQUEST`) eliminando siempre `extensions.stacktrace`, y transforma cualquier error inesperado en `{ message: 'Ocurrió un error interno.', extensions: { code: 'INTERNAL_SERVER_ERROR' } }`.

### 1.5 Entorno de Testing sin Docker (`vitest.config.ts` + `pg-mem`)
- Se incorpora **Vitest** para ejecutar `npm test` sin requerir Docker levantado.
- En modo test sin base externa (`pg-mem`), un setup de pruebas inicializa las variables de entorno requeridas por `src/config.ts` sin modificar `src/config.ts` (manteniendo intacto el control estático `CFG-02` de `npm run check:security`) y levanta el esquema de `docker/initdb/01-esquema.sql` en memoria.

---

## 2. Archivos a Crear o Modificar

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `package.json` | Modificar | Fijar versiones exactas (sin `^` ni `~`), agregar `@apollo/server`, `graphql`, `zod`, `dataloader`, `@graphql-codegen/*`, `vitest`, `pg-mem`, `@playwright/test` y script `codegen`. |
| `codegen.ts` | Crear | Configuración de GraphQL Codegen apuntando a `src/graphql/schema.graphql`. |
| `vitest.config.ts` | Crear | Configuración de Vitest para correr tests unitarios, de resolvers e integración HTTP sin Docker. |
| `src/tipos.ts` y `src/db.ts` | Modificar | Tipar `csrfToken?: string` en `Sesion` y quitar `= any` en `db.query` (0 `any` en todo el repo). |
| `src/middleware/csrf.ts` | Modificar | Reemplazar `(sesion as any)` por acceso tipado limpio. |
| `src/graphql/schema.graphql` | Crear | Contrato SDL único de referencia. |
| `src/graphql/generated/types.ts` | Generar | Tipos estrictos autogenerados por `npm run codegen`. |
| `src/graphql/errores.ts` | Crear | Fábricas de `GraphQLError` tipadas, helper `validarConZod` y helpers `exigirAutenticacion` / `exigirRol`. |
| `src/graphql/loaders.ts` | Crear | Estructura de fábrica `crearLoaders()` por petición (lista para poblar en `003-dataloader`). |
| `src/graphql/contexto.ts` | Crear | `ContextoGraphQL` y `crearContexto(req, res)` leyendo `obtenerSesion(req)`. |
| `src/graphql/seguridad.ts` | Crear | `formatearErrorGraphQL` sin filtración de stack ni SQL, y guardia anti-mutaciones por `GET`. |
| `src/graphql/resolvers/index.ts` | Crear | Mapa base tipado `Resolvers<ContextoGraphQL>` para habilitar el arranque del esquema en Ola 1. |
| `src/graphql/servidor.ts` | Crear | Instanciación de `ApolloServer<ContextoGraphQL>` y middleware Express para `/graphql`. |
| `src/app.ts` | Modificar | Montar `/graphql` conservando `helmet`, `GET /api/salud` y las rutas existentes durante la transición. |

---

## 3. Controles de Seguridad Verificados en esta Unidad

- **Fallas #5–#7 (XSS en errores):** `validarConZod` y `formatearErrorGraphQL` nunca interpolan el valor crudo enviado por el cliente dentro de `errors[].message`.
- **Falla #8 (CSRF) y Funcionalidad 1:** `csrfPrevention: true` activo desde el primer commit y rechazo AST de mutaciones sobre `GET /graphql`.
- **Fallas #21–#22 (Exposición de información):** `formatearErrorGraphQL` suprime `extensions.stacktrace` en todos los entornos y reemplaza errores internos/SQL por `"Ocurrió un error interno."`.
- **Compatibilidad estática:** `npm run check:security` se mantiene en `37/37` controles aprobados.
