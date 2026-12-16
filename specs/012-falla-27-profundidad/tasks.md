# Tareas 012 — Falla #27: Consultas Profundas (`limiteDeProfundidad`)

Convención de tests: cada `it()` lleva el prefijo `CA-N:` de `spec.md`.

- [ ] **T-1: Regla AST `limiteDeProfundidad` en `src/graphql/seguridad.ts`**
  - **Archivo:** `src/graphql/seguridad.ts`
  - **Tests (`tests/graphql/012-falla-27-profundidad.unit.test.ts`):**
    - `'CA-1: limiteDeProfundidad(6) acepta consultas de hasta 6 niveles de profundidad'`
    - `'CA-2: limiteDeProfundidad(6) rechaza consulta ciclica de 7 niveles con BAD_USER_INPUT'`
    - `'CA-3: limiteDeProfundidad(6) expande fragmentos nombrados e inline y rechaza profundidad efectiva mayor a 6'`
    - `'CA-4: limiteDeProfundidad(6) corta fragmentos ciclicos sin desbordamiento de pila'`
    - `'CA-5: limiteDeProfundidad(6) rechaza mutaciones profundas y documentos con varias operaciones si alguna supera 6 niveles'`

- [ ] **T-2: Registro de `limiteDeProfundidad` en `src/graphql/servidor.ts`**
  - **Archivo:** `src/graphql/servidor.ts`
  - **Tests (`tests/graphql/012-falla-27-profundidad.resolver.test.ts`):**
    - `'CA-1: executeOperation permite consulta legitima de 5 niveles y en el limite exacto de 6 niveles'`
    - `'CA-2: executeOperation rechaza consulta ciclica de 7 niveles con BAD_USER_INPUT sin tocar la base'`
    - `'CA-3: executeOperation rechaza profundidad mayor a 6 oculta en fragmentos nombrados e inline sin tocar la base'`
    - `'CA-5: executeOperation rechaza mutacion crearPedido con seleccion de 7 niveles sin insertar en la base'`
    - `'CA-6: executeOperation en production preserva BAD_USER_INPUT y mensaje en castellano sin filtrar metadatos'`

- [ ] **T-3: Integración HTTP en `POST /graphql` (incluida en `npm run test:seguridad`)**
  - **Tests (`tests/graphql/012-falla-27-profundidad.http.test.ts`):**
    - `'CA-1: POST /graphql ejecuta consulta legitima de 5 niveles sobre pedido con variedad'`
    - `'CA-2: POST /graphql rechaza consulta ciclica de 7 niveles con BAD_USER_INPUT sin tocar la base ni exponer codigoSeguridad'`
    - `'CA-3: POST /graphql rechaza consulta profunda oculta en fragmentos con BAD_USER_INPUT'`
    - `'CA-6: POST /graphql en production rechaza consulta profunda con BAD_USER_INPUT sin revelar el esquema'`

- [ ] **T-4: Verificación integral de calidad y seguridad**
  - `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:seguridad`, `npm run check:security` en verde.
