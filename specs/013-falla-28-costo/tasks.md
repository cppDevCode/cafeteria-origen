# Tareas 013 — Falla #28: Consultas Costosas y Paginación Acotada

Convención de tests: cada `it()` lleva el prefijo `CA-N:` de `spec.md`.

- [ ] **T-1: Argumento `limit: Int` en `schema.graphql` y regeneración Codegen**
  - **Archivos:** `src/graphql/schema.graphql`, `src/graphql/generated/types.ts`.
  - **Verificación:** `npm run codegen` y `npm run typecheck` limpios.

- [ ] **T-2: Regla AST `limiteDeCosto(1000)` y `esquemaLimiteListado` en `src/graphql/seguridad.ts`**
  - **Archivo:** `src/graphql/seguridad.ts`
  - **Tests (`tests/graphql/013-falla-28-costo.unit.test.ts`):**
    - `'CA-1: limiteDeCosto(1000) rechaza consulta con listados anidados y multiples listados pesados con TOO_MANY_REQUESTS'`
    - `'CA-2: limiteDeCosto(1000) acepta consultas legitimas del dominio incluyendo ColaDeLaBarra'`
    - `'CA-3: limiteDeCosto(1000) contabiliza fragmentos nombrados repetidos e inline y corta fragmentos ciclicos sin desbordamiento'`
    - `'CA-4: esquemaLimiteListado rechaza valores fuera de 1..100 y decimales sin reflejar la entrada'`

- [ ] **T-3: Paginación acotada en servicios y resolvers (`productos`, `resenas`, `usuarios`) + registro de `limiteDeCosto` en `servidor.ts`**
  - **Archivos:** `src/graphql/servidor.ts`, `src/services/catalogo.service.ts`, `src/services/comentarios.service.ts`, `src/services/usuarios.service.ts`, `src/graphql/resolvers/producto.resolvers.ts`, `src/graphql/resolvers/resena.resolvers.ts`, `src/graphql/resolvers/admin.resolvers.ts`.
  - **Tests (`tests/graphql/013-falla-28-costo.resolver.test.ts`):**
    - `'CA-1: executeOperation rechaza consulta costosa con TOO_MANY_REQUESTS sin tocar la base ni exponer codigoSeguridad'`
    - `'CA-2: executeOperation permite consultas legitimas de catalogo, pedido completo y listado con limit valido'`
    - `'CA-3: executeOperation rechaza costo excesivo oculto en fragmentos nombrados repetidos sin tocar la base'`
    - `'CA-4: executeOperation rechaza limit 500, 101, 0 y negativo con BAD_USER_INPUT en productos, resenas y usuarios'`
    - `'CA-5: executeOperation aplica limit valido tras filtros de productos y en resenas y usuarios'`
    - `'CA-6: executeOperation en production preserva TOO_MANY_REQUESTS y mantiene orden de autorizacion en usuarios'`

- [ ] **T-4: Integración HTTP en `POST /graphql` (incluida en `npm run test:seguridad`)**
  - **Tests (`tests/graphql/013-falla-28-costo.http.test.ts`):**
    - `'CA-1: POST /graphql rechaza consulta costosa con TOO_MANY_REQUESTS sin tocar la base'`
    - `'CA-4: POST /graphql rechaza limit 500 y limit decimal con BAD_USER_INPUT sin reflejar la entrada'`
    - `'CA-5: POST /graphql respeta limit valido en productos y resenas con HTTP 200'`
    - `'CA-6: POST /graphql en production rechaza consulta costosa con TOO_MANY_REQUESTS sin revelar el esquema'`

- [ ] **T-5: Verificación integral de calidad y seguridad**
  - `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad`, `npm run check:security` en verde.
