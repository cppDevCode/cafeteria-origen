# Tareas 008 — Catálogo con filtros

Convención de tests: cada `it()` lleva el prefijo `CA-N:` de `spec.md`.

- [ ] **T-1: Extender `listar()` con `origen`, `texto` (ILIKE parametrizado + refinamiento literal en memoria, sin `ESCAPE`) y `precioMax`; agregar `obtenerActivo(id)`**
  - **Archivo:** `src/services/catalogo.service.ts`
  - **Tests (`tests/graphql/008-catalogo-con-filtros.unit.test.ts`):**
    - `'CA-1: listar combina tipo, origen, texto y precioMax y devuelve solo activos'`
    - `'CA-2: listar sin filtros devuelve solo activos con precio de calcularPrecio'`
    - `'CA-4: listar trata % y _ de texto como literales'`
    - `'CA-4: listar con inyeccion SQL en texto y origen devuelve vacio y la tabla sigue intacta'`
    - `'CA-6: obtenerActivo devuelve el producto con precio calculado'`
    - `'CA-7: obtenerActivo devuelve null si no existe o esta inactivo'`

- [ ] **T-2: Esquemas `zod`, traductor de `TipoProducto` y mapeador puro `aProductoGraphQL`**
  - **Archivo:** `src/graphql/resolvers/producto.resolvers.ts`
  - **Tests (`tests/graphql/008-catalogo-con-filtros.unit.test.ts`):**
    - `'CA-3: traductor convierte EXPRESO, FILTRADO y PASTELERIA al tipo de dominio y viceversa'`
    - `'CA-5: esquemaFiltroProductos rechaza precioMax negativo o mayor al tope'`
    - `'CA-5: esquemaFiltroProductos rechaza texto y origen vacios o de mas de 100 caracteres'`
    - `'CA-5: esquemaFiltroProductos rechaza tipo fuera del enum con mensaje en castellano'`
    - `'CA-5: esquemaFiltroProductos acepta precioMax 0 como filtro valido'`
    - `'CA-8: esquemaIdProducto rechaza ids que no son enteros positivos'`
    - `'CA-8: esquemaIdProducto rechaza ids mayores a 2147483647 con BAD_USER_INPUT'`
    - `'CA-6: aProductoGraphQL mapea id, nombre, tipo y precio y deja tamanio, gramosCafe y variedad en null'`

- [ ] **T-3: Resolvers `Query.productos` y `Query.producto` (retornan el tipo GraphQL `Producto` vía `aProductoGraphQL`, sin cambios en `codegen.ts`) y registro en `index.ts`**
  - **Archivos:** `src/graphql/resolvers/producto.resolvers.ts`, `src/graphql/resolvers/index.ts`
  - **Tests (`tests/graphql/008-catalogo-con-filtros.resolver.test.ts`, con `server.executeOperation`):**
    - `'CA-1: productos combina los cuatro filtros'`
    - `'CA-1: productos con precioMax 0 aplica el filtro y devuelve lista vacia'`
    - `'CA-2: productos sin filtro devuelve activos con precio igual a calcularPrecio'`
    - `'CA-3: productos expone tipo como enum GraphQL'`
    - `'CA-4: productos con inyeccion SQL en texto y origen no altera la consulta'`
    - `'CA-5: productos con filtro invalido falla con BAD_USER_INPUT y sin consultar la base'`
    - `'CA-6: producto devuelve el producto activo por id'`
    - `'CA-7: producto inexistente o inactivo devuelve null'`
    - `'CA-8: producto con id invalido falla con BAD_USER_INPUT sin consultar la base'`

- [ ] **T-4: Integración HTTP anónima contra `POST /graphql`**
  - **Test (`tests/graphql/008-catalogo-con-filtros.http.test.ts`, con `supertest`):**
    - `'CA-9: anonimo consulta productos y producto por POST /graphql con HTTP 200'`
    - `'CA-4: inyeccion SQL en variables de la query HTTP es inocua'`
    - `'CA-5: filtro invalido por HTTP responde BAD_USER_INPUT en errors'`

- [ ] **T-5: Verificación de calidad**
  - `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:seguridad`, `npm run check:security` en verde.
  - `tests/productos.test.ts` (REST) permanece intacto y en verde.
