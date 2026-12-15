# Tareas 009 — Precio y datos de dominio del producto

Convención de tests: cada `it()` lleva el prefijo `CA-N:` de `spec.md`.

- [ ] **T-1: `mappers` en Codegen y regeneración de tipos**
  - **Archivos:** `codegen.ts`, `src/graphql/generated/types.ts` (autogenerado).
  - **Verificación:** `npm run codegen` + `npm run typecheck` sin errores (los resolvers de `Producto` reciben `ProductoConPrecio`).

- [ ] **T-2: `obtenerVariedad` en el servicio**
  - **Archivo:** `src/services/catalogo.service.ts`
  - **Tests (`tests/graphql/009-precio-del-dominio.unit.test.ts`):**
    - `'CA-3: obtenerVariedad devuelve nombre y nota de cata de NOTAS_ORIGEN para Brasil, Colombia y Etiopia'`
    - `'CA-4: obtenerVariedad devuelve null para null'`
    - `'CA-3: obtenerVariedad devuelve null para un origen fuera de NOTAS_ORIGEN sin lanzar error'`

- [ ] **T-3: Field resolvers `Producto.*` y retiro de `aProductoGraphQL`**
  - **Archivos:** `src/graphql/resolvers/producto.resolvers.ts`, `src/graphql/resolvers/index.ts`
  - **Tests (`tests/graphql/009-precio-del-dominio.unit.test.ts`):**
    - `'CA-1: Producto.precio devuelve el precio calculado por calcularPrecio() para Espresso Mediano Colombia (7360)'`
    - `'CA-5: Producto.tamanio y Producto.gramosCafe devuelven los datos de la fila y null en pasteleria'`
    - `'CA-6: Producto.tipo traduce cada tipo de dominio al enum GraphQL y los traductores son inversos'`
  - **Test de la 008 reemplazado (justificado en el PR):** se retira `'CA-6: aProductoGraphQL mapea id, nombre, tipo y precio y deja tamanio, gramosCafe y variedad en null'` de `tests/graphql/008-catalogo-con-filtros.unit.test.ts`.

- [ ] **T-4: Verificación con `executeOperation`**
  - **Tests (`tests/graphql/009-precio-del-dominio.resolver.test.ts`):**
    - `'CA-1: productos devuelve precio 7360 para Espresso Mediano Colombia'`
    - `'CA-2: el precio de todos los productos coincide con calcularPrecio() y con la tabla de la consigna'`
    - `'CA-3: variedad devuelve nombre y descripcion del dominio para cafes'`
    - `'CA-4: variedad, tamanio y gramosCafe son null en pasteleria'`
    - `'CA-5: tamanio y gramosCafe devuelven los datos del cafe'`
    - `'CA-6: tipo devuelve el enum GraphQL para espresso, filtrado y pasteleria'`
    - `'CA-7: una consulta sin variedad, tamanio ni gramosCafe no invoca esos resolvers'`

- [ ] **T-5: Integración HTTP anónima contra `POST /graphql`**
  - **Tests (`tests/graphql/009-precio-del-dominio.http.test.ts`):**
    - `'CA-8: anonimo consulta todos los campos de Producto por POST /graphql con HTTP 200'`
    - `'CA-1: POST /graphql devuelve precio 7360 para Espresso Mediano Colombia'`
    - `'CA-4: POST /graphql devuelve null en variedad de pasteleria'`

- [ ] **T-6: Verificación de calidad**
  - `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:seguridad`, `npm run check:security` en verde.
