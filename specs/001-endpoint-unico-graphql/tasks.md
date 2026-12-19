# Tareas 001 — Único Endpoint GraphQL, Contrato SDL Base y Manejo Seguro de Errores

Cada tarea indica los archivos involucrados y el test automatizado exacto que verifica sus criterios de aceptación (`CA-1` a `CA-6`).

- [ ] **T-1: Configurar dependencias exactas, Vitest sin Docker y GraphQL Codegen**
  - **Archivos:** `package.json`, `codegen.ts`, `vitest.config.ts`, `tests/setup-vitest.ts`.
  - **Verificación:** `npm run codegen` y `npm run typecheck` ejecutan con código `0` y versiones fijas sin `^` ni `~`.

- [ ] **T-2: Eliminar los `any` heredados del TP4**
  - **Archivos:** `src/tipos.ts`, `src/db.ts`, `src/middleware/csrf.ts`.
  - **Verificación:** `npm run typecheck` pasa con `"strict": true` y búsqueda estática de `any` en `src/` arroja `0` resultados.

- [ ] **T-3: Implementar helpers de errores tipados, validación Zod y guardias de rol**
  - **Archivos:** `src/graphql/errores.ts`, `src/graphql/seguridad.ts`.
  - **Tests que la cubren (`tests/graphql/001-endpoint-unico.unit.test.ts`):**
    - `'CA-4: validarConZod convierte fallos de esquema en BAD_USER_INPUT con mensaje en castellano'`
    - `'CA-4: exigirRol lanza UNAUTHENTICATED sin sesion y FORBIDDEN cuando el rol no alcanza'`
    - `'CA-5: formatearErrorGraphQL oculta stack trace y detalles SQL devolviendo INTERNAL_SERVER_ERROR'`

- [ ] **T-4: Definir `schema.graphql`, generar tipos y crear contexto de sesión + loaders base**
  - **Archivos:** `src/graphql/schema.graphql`, `src/graphql/generated/types.ts`, `src/graphql/loaders.ts`, `src/graphql/contexto.ts`, `src/graphql/resolvers/index.ts`.
  - **Tests que la cubren (`tests/graphql/001-endpoint-unico.resolver.test.ts`):**
    - `'CA-1: executeOperation resuelve consulta valida sobre el esquema tipado'`
    - `'CA-4: executeOperation preserva extensions.code de errores controlados sin degradarlos a INTERNAL_SERVER_ERROR'`
    - `'CA-5: executeOperation enmascara excepciones inesperadas sin filtrar stack ni SQL'`

- [ ] **T-5: Montar Apollo Server 4 en `POST /graphql`, bloquear mutaciones por `GET` y conservar `/api/salud`**
  - **Archivos:** `src/graphql/servidor.ts`, `src/app.ts`.
  - **Tests que la cubren (`tests/graphql/001-endpoint-unico.http.test.ts`):**
    - `'CA-1: POST /graphql responde HTTP 200 con data ante una query valida'`
    - `'CA-2: GET /graphql rechaza cualquier mutacion y nunca ejecuta su resolver'`
    - `'CA-3: POST /graphql construye el contexto leyendo el usuario desde la cookie sid'`
    - `'CA-6: GET /api/salud conserva respuesta HTTP 200 ok true para healthcheck'`

- [ ] **T-6: Verificación integral de calidad y seguridad**
  - **Comandos:** `npm run codegen`, `npm run typecheck`, `npm test`, `npm run check:security`.
