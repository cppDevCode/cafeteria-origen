# Tareas 019 — Falla #31: Sugerencias de Esquema, Reflejo de Entrada y Controles Generales de Seguridad

**Rama de trabajo:** `feat/019-falla-31-sugerencias` (rama base: `develop`).

Cada tarea indica los archivos involucrados y el nombre exacto de cada test automatizado que verifica los criterios de aceptación (`CA-1` a `CA-7`).

> **Nota sobre la fase TDD en rojo (`test:`):** En el commit de tests en rojo, indicar explícitamente en el mensaje de commit que los **4 tests de `tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts` son tests de regresión migrados que pasan desde el inicio**, mientras que el **rojo de la rama** lo producen los tests de la Falla #31 (`CA-1`, `CA-5`) y los del reflejo de entrada en coerción de variables (`CA-6`).  
> Ejemplo de cuerpo del commit de fase roja:  
> `test: falla 31 sugerencias y reflejo de entrada (rojo)`  
> `Los 4 tests migrados en 019-falla-31-sugerencias.controles-generales.test.ts son de regresión y pasan desde el inicio; el rojo corresponde a los CA de la Falla #31 (CA-1, CA-5) y del reflejo de entrada en coerción de variables (CA-6).`

---

## Lista de Tareas

- [ ] **T-1: Implementar detección estructural de coerción de variables y sanitización de validación/parseo en producción en `seguridad.ts`**
  - **Archivos:** `src/graphql/seguridad.ts`.
  - **Detalle:** Exportar `MENSAJE_CONSULTA_INVALIDA = 'La consulta GraphQL no es válida.'`, `MENSAJE_VARIABLES_INVALIDAS = 'Los datos enviados en las variables de la consulta no son válidos.'` y `esErrorCoercionVariable(error: unknown): boolean` (verificando `error instanceof GraphQLError` y `Kind.VARIABLE_DEFINITION`, sin respaldos sintéticos). Extender `formatearErrorGraphQL(formattedError, error, entorno?)` respetando la precedencia: `INTROSPECTION_DISABLED` → coerción de variables (`BAD_USER_INPUT` en todos los entornos) → `GRAPHQL_VALIDATION_FAILED` (salvo cuando trae `extensions.codigoSeguridad` válido de `CODIGOS_CONTROLADOS`, convención `005`) y `GRAPHQL_PARSE_FAILED` solo en producción → resto de `CODIGOS_CONTROLADOS` → `INTERNAL_SERVER_ERROR`.
  - **Tests que la cubren (`tests/graphql/019-falla-31-sugerencias.unit.test.ts`):**
    - `'CA-1: formatearErrorGraphQL en production reemplaza GRAPHQL_VALIDATION_FAILED sin Did you mean ni nombres del esquema'`
    - `'CA-3: formatearErrorGraphQL en development y test conserva el mensaje nativo de GRAPHQL_VALIDATION_FAILED con sugerencias'`
    - `'CA-4: formatearErrorGraphQL en production mantiene el mensaje especifico de INTROSPECTION_DISABLED'`
    - `'CA-4: formatearErrorGraphQL en production conserva el mensaje de un GraphQLError con extensions.codigoSeguridad'`
    - `'CA-5: formatearErrorGraphQL reemplaza GRAPHQL_PARSE_FAILED solo en production y lo conserva en development y test'`
    - `'CA-6: esErrorCoercionVariable identifica GraphQLError con nodo Kind.VARIABLE_DEFINITION y formatearErrorGraphQL sanea las tres variantes en todos los entornos'`
    - `'CA-7: formatearErrorGraphQL preserva intactos los BAD_USER_INPUT del dominio sin nodo Kind.VARIABLE_DEFINITION en todos los entornos'`

- [ ] **T-2: Propagar el entorno efectivo al `formatError` en `crearServidorApollo`**
  - **Archivos:** `src/graphql/servidor.ts` *(único cambio en el archivo: conectar `formatError` con el `enProduccion` ya calculado)*.
  - **Tests que la cubren (`tests/graphql/019-falla-31-sugerencias.resolver.test.ts`):**
    - `'CA-1: executeOperation en production oculta sugerencias Did you mean y nombres de campos ante usuarioss y cambiarRool'`
    - `'CA-3: executeOperation en development y test conserva las sugerencias Did you mean ante campos mal escritos'`
    - `'CA-4: executeOperation en production sigue rechazando __schema y __type con el mensaje de introspeccion deshabilitada'`
    - `'CA-5: executeOperation en production sanea errores GRAPHQL_PARSE_FAILED con HTML y en development conserva Syntax Error'`
    - `'CA-6: executeOperation en production, development y test sanea coercion de variables con HTML, decimal, faltante y null sin reflejar la entrada'`
    - `'CA-7: executeOperation preserva el mensaje en castellano de validarConZod en crearResena en production y test'`

- [ ] **T-3: Verificar flujo HTTP extremo a extremo sobre `POST /graphql` alternando `NODE_ENV`**
  - **Archivos:** `tests/graphql/019-falla-31-sugerencias.http.test.ts`.
  - **Detalle:** Replicar las tres observaciones manuales por HTTP contra `app` con `supertest` (restaurando `process.env.NODE_ENV` en `afterEach`, igual que `004-falla-25-introspeccion.http.test.ts`), cubriendo además el control migrado de `tests/seguridad.test.ts` (`"el servidor NO devuelve HTML sin escapar en los errores"`).
  - **Tests que la cubren (`tests/graphql/019-falla-31-sugerencias.http.test.ts`):**
    - `'CA-1: POST /graphql en production oculta Did you mean, nombres del esquema y literales inline en errores de validacion'`
    - `'CA-3: POST /graphql en development devuelve sugerencias Did you mean para usuarioss y cambiarRool'`
    - `'CA-4: POST /graphql en production mantiene el rechazo especifico de introspeccion de la rama 004'`
    - `'CA-5: POST /graphql en production no refleja script en errores de sintaxis GRAPHQL_PARSE_FAILED'`
    - `'CA-6: POST /graphql nunca devuelve HTML sin escapar ni valores reflejados en errores de coercion de variables en ningun entorno'`
    - `'CA-7: POST /graphql conserva el mensaje de validacion de dominio en castellano al fallar crearResena con Zod'`

- [ ] **T-4: Migrar a Vitest los 4 controles generales de `tests/seguridad.test.ts` independientes de la API REST**
  - **Archivos:** `tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts`.
  - **Detalle:** Migrar sin debilitar ninguna aserción los 4 controles transversales del TP4. `tests/seguridad.test.ts` **no se modifica ni se elimina** en esta rama; la duplicación temporal de estos 4 controles queda documentada hasta su retiro en la rama `020`. Estos 4 tests son de regresión y pasan desde la fase roja.
  - **Tests que la cubren (`tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts`):**
    - `'CA-2: la aplicacion NO se conecta con un superusuario de la base'`
    - `'CA-2: las contrasenas NO se guardan en texto plano'`
    - `'CA-2: el cliente NO inserta datos con innerHTML'`
    - `'CA-2: el sitio envia cabeceras de seguridad'`

- [ ] **T-5: Verificación integral de calidad, tipos y batería de seguridad**
  - **Comandos:** `npm run typecheck`, `npm test`, `npm run test:seguridad`, `npm run check:security`.
  - **Criterio:** Cero `any`, cero cambios en `schema.graphql`, `errores.ts`, `tests/seguridad.test.ts`, `scripts/check-security.ts` ni `specs/016-resenas/spec.md`, y todas las suites (`001`, `002`, `004`, `016`, `019` y batería heredada) en verde.

---

## Tabla de Equivalencias de los 24 Tests de `tests/seguridad.test.ts` (para verificación y retiro en rama `020`)

> **Conteo real verificado:** `tests/seguridad.test.ts` contiene exactamente **24** bloques `test(...)` (`5` de Inyección SQL, `3` de XSS, `1` de CSRF, `4` de Validación, `6` de Autenticación y sesiones, `2` de Inyección de comandos y `3` de Configuración y exposición).  
> En esta rama (`019`) el archivo `tests/seguridad.test.ts` **no se modifica ni se borra** (por lo que los 4 controles generales migrados en T-4 conviven temporalmente duplicados hasta la rama `020`). Antes de eliminar `tests/seguridad.test.ts`, la rama `020` verificará que todas las filas marcadas como pendientes por otras ramas ya estén integradas en `develop`.

| # | Categoría en `tests/seguridad.test.ts` | Nombre exacto del test en `tests/seguridad.test.ts` | Estado en `develop` | Rama responsable | Equivalente en GraphQL / Vitest |
|---|---|---|---|---|---|
| 1 | Inyección SQL | `la búsqueda del catálogo NO se puede ampliar con SQL` | Pendiente de integración | `008` | `008` CA-3 (spec pendiente) |
| 2 | Inyección SQL | `el filtro por origen NO se puede ampliar con SQL` | Pendiente de integración | `008` | `008` CA-3 (spec pendiente) |
| 3 | Inyección SQL | `el filtro por mesa NO se puede ampliar con SQL` | Pendiente de integración | `015` | `015` (spec pendiente) |
| 4 | Inyección SQL | `el reporte por origen NO filtra otras tablas con UNION` | Cubierto en PR #11 (pendiente de merge a `develop`) | `017` | `017` **CA-8**: `'CA-8: POST /graphql Query.reportePorOrigen respeta bordes en -03:00 y rechaza rango o fecha inexistente con BAD_USER_INPUT'`, `'CA-8: Query.reportePorOrigen filtra por desde y hasta en -03:00 incluyendo pedido de 23:30 Argentina y rechaza fechas invalidas'`, `'CA-8: esFechaCalendarioValida rechaza fechas inexistentes, vacias o con espacios y acepta YYYY-MM-DD validas'` y `'CA-8: esquemaReportePorOrigen rechaza formato invalido, fecha inexistente y desde posterior a hasta'`. *(Nota: el vector de inyección `UNION` del TP4 desaparece en GraphQL porque `Query.reportePorOrigen` no acepta texto libre como `variedad`, solo `desde` y `hasta` con formato estricto `YYYY-MM-DD`.)* |
| 5 | Inyección SQL | `la aplicación NO se conecta con un superusuario de la base` | Migrado en esta rama *(duplicado temporal hasta `020`)* | `019` | `tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts` — `'CA-2: la aplicacion NO se conecta con un superusuario de la base'` |
| 6 | Cross-Site Scripting | `el servidor NO devuelve HTML sin escapar en los errores` | Cubierto en esta rama | `019` | `tests/graphql/019-falla-31-sugerencias.http.test.ts` — `'CA-6: POST /graphql nunca devuelve HTML sin escapar ni valores reflejados en errores de coercion de variables en ningun entorno'` (y `CA-1`/`CA-5` en producción) |
| 7 | Cross-Site Scripting | `el login NO devuelve HTML sin escapar en el mensaje de error` | Ya cubierto en `develop` | `002` | `tests/graphql/002-seguridad-login.http.test.ts` — `'CA-11: login en GraphQL nunca refleja etiquetas script en errors[].message'` |
| 8 | Cross-Site Scripting | `el cliente NO inserta datos con innerHTML` | Migrado en esta rama *(duplicado temporal hasta `020`)* | `019` | `tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts` — `'CA-2: el cliente NO inserta datos con innerHTML'` |
| 9 | CSRF | `existe un token anti-CSRF y las peticiones sin token se rechazan` | Pendiente de integración | `006` | `006` CA-2 (spec pendiente) |
| 10 | Validación de entrada | `no se aceptan cantidades negativas` | Pendiente de integración | `010` | `010` CA-3 (spec pendiente) |
| 11 | Validación de entrada | `no se aceptan cantidades no numéricas` | Pendiente de integración | `010` | `010` CA-3 (spec pendiente) |
| 12 | Validación de entrada | `no se aceptan reseñas sin límite de longitud` | Ya cubierto en `develop` | `016` | `tests/graphql/016-resenas.unit.test.ts` (`'CA-6: esquemaCrearResena rechaza 501 caracteres en unidades UTF-16'`) y `tests/graphql/016-resenas.resolver.test.ts` (`'CA-6: crearResena rechaza texto de 501 caracteres con BAD_USER_INPUT'`) |
| 13 | Validación de entrada | `no se aceptan archivos ejecutables ni se escribe fuera de uploads` | Cubierto en PR #11 (pendiente de merge a `develop`) | `017` | `017` **CA-4**: `'CA-4: POST /api/admin/imagenes rechaza path traversal, extension prohibida y Base64 invalido con 400'`, `'CA-4: POST /api/admin/imagenes rechaza firma binaria incongruente con la extension con 400 sin reflejar el nombre'` y `'CA-4: tieneFirmaBinariaValida acepta magic bytes validos para PNG, JPEG, GIF, WEBP y PDF y rechaza firmas falsas'` |
| 14 | Autenticación y sesiones | `las contraseñas NO se guardan en texto plano` | Migrado en esta rama *(duplicado temporal hasta `020`)* | `019` | `tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts` — `'CA-2: las contrasenas NO se guardan en texto plano'` |
| 15 | Autenticación y sesiones | `la cookie de sesión lleva HttpOnly, Secure y SameSite` | Ya cubierto en `develop` | `002` | `tests/graphql/002-sesion-login-logout-yo.http.test.ts` — `'CA-1: POST /graphql login valido emite cookie sid con HttpOnly, SameSite=Lax y Secure en produccion'` |
| 16 | Autenticación y sesiones | `el identificador de sesión es aleatorio y no predecible` | Ya cubierto en `develop` | `002` | `tests/graphql/002-sesion-login-logout-yo.http.test.ts` — `'CA-1: POST /graphql login valido emite cookie sid con HttpOnly, SameSite=Lax y Secure en produccion'` y `'CA-8: POST /graphql Mutation.login regenera el identificador sid e invalida la sesion previa'` |
| 17 | Autenticación y sesiones | `el logout invalida la sesión en el servidor` | Ya cubierto en `develop` | `002` | `tests/graphql/002-sesion-login-logout-yo.http.test.ts` — `'CA-7: POST /graphql Mutation.logout destruye la sesion en el servidor e invalida reutilizar la cookie sid'` |
| 18 | Autenticación y sesiones | `un usuario sin rol admin NO puede entrar al panel` | Cubierto en PR #11 (pendiente de merge a `develop`) | `017` | `017` **CA-1** y **CA-4**: `'CA-1: POST /graphql rechaza operaciones de administracion con UNAUTHENTICATED sin cookie sid y con FORBIDDEN sin rol ADMIN'`, `'CA-1: usuarios, reportePorOrigen, cambiarRol y probarConexion rechazan anonimo con UNAUTHENTICATED aun con datos invalidos'`, `'CA-1: usuarios, reportePorOrigen, cambiarRol y probarConexion rechazan CLIENTE, BARISTA y MOZO con FORBIDDEN aun con datos invalidos'` y `'CA-4: POST /api/admin/imagenes rechaza anonimo con 401 y rol cliente con 403'` |
| 19 | Autenticación y sesiones | `un usuario NO puede cambiar su propio rol a admin` | Cubierto en PR #11 (pendiente de merge a `develop`) | `017` | `017` **CA-1** y **CA-2**: `'CA-1: usuarios, reportePorOrigen, cambiarRol y probarConexion rechazan CLIENTE, BARISTA y MOZO con FORBIDDEN aun con datos invalidos'`, `'CA-1: POST /graphql rechaza operaciones de administracion con UNAUTHENTICATED sin cookie sid y con FORBIDDEN sin rol ADMIN'`, `'CA-2: POST /graphql cambiarRol con usuarioId propio del ADMIN responde BAD_USER_INPUT'` y `'CA-2: cambiarRol rechaza con BAD_USER_INPUT cuando ADMIN intenta cambiar su propio rol'` |
| 20 | Inyección de comandos | `el endpoint de conexión NO ejecuta el comando inyectado` | Cubierto en PR #11 (pendiente de merge a `develop`) | `017` | `017` **CA-3** y **CA-9**: `'CA-3: POST /graphql probarConexion con inyeccion de comandos responde BAD_USER_INPUT sin reflejar el host'`, `'CA-3: probarConexion rechaza host con metacaracteres o fuera de lista blanca con BAD_USER_INPUT sin invocar spawn'`, `'CA-3: probarConexion en servicio rechaza host fuera de lista blanca o con metacaracteres sin invocar spawn'`, `'CA-3: esquemaProbarConexion acepta solo la lista blanca exacta sin trim ni cambio de mayusculas'` y `'CA-9: probarConexion en servicio ejecuta ping con shell false y devuelve true ante codigo 0'` |
| 21 | Inyección de comandos | `el endpoint de conexión NO ejecuta un segundo comando encadenado` | Cubierto en PR #11 (pendiente de merge a `develop`) | `017` | `017` **CA-3** y **CA-9**: `'CA-3: POST /graphql probarConexion con inyeccion de comandos responde BAD_USER_INPUT sin reflejar el host'`, `'CA-3: probarConexion rechaza host con metacaracteres o fuera de lista blanca con BAD_USER_INPUT sin invocar spawn'`, `'CA-3: probarConexion en servicio rechaza host fuera de lista blanca o con metacaracteres sin invocar spawn'`, `'CA-3: esquemaProbarConexion acepta solo la lista blanca exacta sin trim ni cambio de mayusculas'` y `'CA-9: probarConexion en servicio ejecuta ping con shell false y devuelve true ante codigo 0'` |
| 22 | Configuración y exposición | `el endpoint de diagnóstico NO expone secretos` | Pendiente de integración | `020` | `020` (spec pendiente) *(Nota del código actual: `tests/seguridad.test.ts` consulta `GET /api/_diagnostico`; `src/routes/debug.routes.ts` existe en el repositorio pero ya no está montada en `src/app.ts`.)* |
| 23 | Configuración y exposición | `la API NO devuelve stack traces al cliente` | Ya cubierto en `develop` | `001` | `tests/graphql/001-endpoint-unico.unit.test.ts` (`'CA-5: formatearErrorGraphQL oculta stack trace y detalles SQL devolviendo INTERNAL_SERVER_ERROR'`) y `tests/graphql/001-endpoint-unico.resolver.test.ts` (`'CA-5: executeOperation enmascara excepciones inesperadas sin filtrar stack ni SQL'`) |
| 24 | Configuración y exposición | `el sitio envía cabeceras de seguridad` | Migrado en esta rama *(duplicado temporal hasta `020`)* | `019` | `tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts` — `'CA-2: el sitio envia cabeceras de seguridad'` |
