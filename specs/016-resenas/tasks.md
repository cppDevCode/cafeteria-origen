# Tareas 016 — Reseñas (`Query.resenas` y `Mutation.crearResena`)

Cada tarea indica los archivos involucrados y el test automatizado exacto que verifica sus criterios de aceptación (`CA-1` a `CA-15`).

- [ ] **T-1: Exportar constantes compartidas, `sanitizarTexto`, `aResena`, `listarResenas` y `crearResena` en el servicio**
  - **Archivos:** `src/services/comentarios.service.ts`.
  - **Detalle:** Exportar constantes `LONGITUD_MIN_TEXTO_RESENA = 1`, `LONGITUD_MAX_TEXTO_RESENA = 500`, `PUNTAJE_MIN_RESENA = 1`, `PUNTAJE_MAX_RESENA = 5` y mensajes `MENSAJE_*`; exportar `sanitizarTexto`; implementar `aResena(fila)` (retornando `null` si falta algún campo requerido), `listarResenas()` (`ORDER BY id DESC` + `flatMap(aResena)` sin `WHERE` en SQL) y `crearResena({ autor, texto, puntaje })` (permitiendo HTML crudo y manteniendo validación defensiva con `sanitizarTexto`); marcar `listar()` y `crear()` como `@deprecated`.
  - **Tests que la cubren (`tests/graphql/016-resenas.unit.test.ts`):**
    - `'CA-14: aResena devuelve null ante filas con columnas NULL y transforma filas validas a formato Resena'`
    - `'CA-10: crearResena en el servicio guarda HTML crudo y mantiene trim y limpieza de caracteres de control'`
    - `'CA-4: crearResena en el servicio lanza ErrorValidacion como defensa cuando el texto solo tiene caracteres de control'`

- [ ] **T-2: Implementar `resena.resolvers.ts` y esquema Zod con `sanitizarTexto` compartido**
  - **Archivos:** `src/graphql/resolvers/resena.resolvers.ts`.
  - **Detalle:** Definir `esquemaCrearResena` con `transform(sanitizarTexto).pipe(...)` y constantes compartidas, `Query.resenas` delegando en `listarResenas()` y `Mutation.crearResena` aplicando en orden `exigirAutenticacion` → `validarConZod` → `crearResena({ autor: usuario.username, texto, puntaje })` con conversión local de `ErrorValidacion` a `errorEntradaInvalida`.
  - **Tests que la cubren (`tests/graphql/016-resenas.unit.test.ts`):**
    - `'CA-2: esquemaCrearResena rechaza texto vacio con mensaje en castellano'`
    - `'CA-3: esquemaCrearResena rechaza texto de solo espacios como vacio'`
    - `'CA-4: esquemaCrearResena rechaza texto de solo caracteres de control como vacio tras sanitizarTexto'`
    - `'CA-5: esquemaCrearResena acepta 500 caracteres exactos, 500 con espacios extremos y 500 con caracter de control'`
    - `'CA-6: esquemaCrearResena rechaza 501 caracteres en unidades UTF-16'`
    - `'CA-7: esquemaCrearResena rechaza puntaje 0'`
    - `'CA-8: esquemaCrearResena rechaza puntaje 6'`

- [ ] **T-3: Registrar `resenaResolvers` en `src/graphql/resolvers/index.ts` y verificar ejecución con `executeOperation`**
  - **Archivos:** `src/graphql/resolvers/index.ts` *(requiere rebase previo al PR contra `develop` actualizado por cambios concurrentes de rama `002`)*.
  - **Tests que la cubren (`tests/graphql/016-resenas.resolver.test.ts`):**
    - `'CA-1: crearResena rechaza usuario anonimo con UNAUTHENTICATED incluso con datos invalidos'`
    - `'CA-2: crearResena rechaza texto vacio con BAD_USER_INPUT'`
    - `'CA-3: crearResena rechaza texto de solo espacios con BAD_USER_INPUT'`
    - `'CA-4: crearResena rechaza texto de solo caracteres de control con BAD_USER_INPUT'`
    - `'CA-5: crearResena acepta 500 caracteres exactos, con espacio inicial y con caracter de control'`
    - `'CA-6: crearResena rechaza texto de 501 caracteres con BAD_USER_INPUT'`
    - `'CA-7: crearResena rechaza puntaje 0 con BAD_USER_INPUT'`
    - `'CA-8: crearResena rechaza puntaje 6 con BAD_USER_INPUT'`
    - `'CA-9: crearResena rechaza puntaje decimal por variable con BAD_USER_INPUT'`
    - `'CA-10: crearResena persiste texto con script crudo y permite cualquier rol autenticado'`
    - `'CA-12: crearResena rechaza argumento inline autor con GRAPHQL_VALIDATION_FAILED'`
    - `'CA-13: Query.resenas es publica y devuelve resenas ordenadas de mas nueva a mas vieja'`
    - `'CA-14: Query.resenas omite filas con columnas NULL sin romper el listado'`
    - `'CA-15: crearResena crea resenas validas con puntajes limite 1 y 5 devolviendo id string, autor de sesion y creadaEn ISO 8601'`

- [ ] **T-4: Verificar flujo HTTP extremo a extremo sobre `POST /graphql` con cookie `sid`**
  - **Archivos:** `tests/graphql/016-resenas.http.test.ts`.
  - **Tests que la cubren (`tests/graphql/016-resenas.http.test.ts`):**
    - `'CA-1: POST /graphql crearResena sin cookie sid devuelve UNAUTHENTICATED'`
    - `'CA-9: POST /graphql crearResena con variable puntaje decimal devuelve BAD_USER_INPUT'`
    - `'CA-10: POST /graphql crearResena con sesion guarda script crudo y no refleja la entrada en errores'`
    - `'CA-11: POST /graphql crearResena toma autor de context.usuario.username e ignora variable extra autor'`
    - `'CA-13: POST /graphql Query.resenas responde publicamente ordenada por id DESC con creadaEn ISO 8601'`
    - `'CA-15: POST /graphql crearResena con puntajes 1 y 5 persiste y devuelve Resena completa'`

- [ ] **T-5: Verificación integral de calidad, coexistencia REST y seguridad**
  - **Comandos:** `npm run typecheck`, `npm test`, `npm run check:security` (y `npm run test:seguridad` si hay base disponible).
  - **Criterio:** Cero `any`, todos los tests nuevos y existentes (incluido `tests/seguridad.test.ts` sobre `/api/comentarios`) en verde.

---

## Tabla de Equivalencias para Limpieza en Rama `020` (`feat/020-falla-32-tamano-y-limpieza-rest`)

Esta tabla justifica la futura eliminación de la ruta REST heredada y de su test asociado en la rama `020`, demostrando que toda cobertura funcional y de seguridad queda absorbida en GraphQL:

| Artefacto REST / Seguridad TP4 a eliminar o adaptar en rama `020` | Qué verifica hoy en REST | Reemplazo en GraphQL (`016-resenas` / arquitectura) |
|---|---|---|
| `tests/seguridad.test.ts` — `'no se aceptan reseñas sin límite de longitud'` (`POST /api/comentarios` con `'A'.repeat(5000)`) | Que el servidor acota la longitud del texto de reseñas (tope `1000`) y responde `4xx`. | **CA-6** (`'CA-6: crearResena rechaza texto de 501 caracteres con BAD_USER_INPUT'`), endurecido además de `1000` a `500` caracteres en `esquemaCrearResena` y `comentarios.service.ts`. |
| `src/routes/comentarios.routes.ts` — `GET /api/comentarios` + `comentarios.service.ts` (`listar()`) | Listado público de reseñas ordenadas por `id DESC`. | **CA-13** y **CA-14** en `Query.resenas` + `listarResenas()` + `aResena()`. |
| `src/routes/comentarios.routes.ts` — `POST /api/comentarios` + `comentarios.service.ts` (`crear()`) | Creación de reseñas validando longitud, rango `1..5` y saneo de caracteres de control. | **CA-1** a **CA-12** y **CA-15** en `Mutation.crearResena` + `crearResena()` (agregando autenticación obligatoria y `autor` desde sesión). |
| `src/routes/comentarios.routes.ts` — `DELETE /api/comentarios/:id` + `eliminar()` | Endpoint vulnerable heredado sin verificación de rol. | Eliminado sin reemplazo (no forma parte del contrato `schema.graphql`). |
| Control `XSS-04` en `scripts/check-security.ts` / Falla #6 del TP4 | Presencia de límite de longitud y sanitización en `comentarios.routes.ts` y `comentarios.service.ts`; mitigación de XSS almacenado en reseñas. | En backend: `LONGITUD_MAX_TEXTO_RESENA = 500`, `sanitizarTexto` en `comentarios.service.ts` y `esquemaCrearResena` en `resena.resolvers.ts` (**CA-2** a **CA-6**). En cliente: renderizado exclusivo con `textContent` (**CA-10** y control `XSS-01`). |
