# Tareas 017 — Administración (`usuarios`, `reportePorOrigen`, `cambiarRol`, `probarConexion` y `POST /api/admin/imagenes`)

Cada tarea detalla los archivos involucrados y los tests exactos (`'CA-N: ...'`) en `tests/graphql/017-administracion.*.test.ts` que verifican los criterios `CA-1` a `CA-9`.

> **Entorno de base de datos y limpieza en tests:** Los tests de Vitest corren sobre `pg-mem` (`src/db.ts`, con `NODE_ENV=test` y sin `USE_REAL_DB`), no sobre un PostgreSQL real. Por una limitación de `pg-mem`, la limpieza de los datos de prueba en `afterEach` debe borrar por `id` de a una fila en un bucle (`DELETE FROM pedido_items WHERE pedido_id = $1` y `DELETE ... WHERE id = $1`, respetando el orden `pedido_items`, `pedidos`, `productos`, `usuarios`) y **no** usar `= ANY($1::int[])`.

- [ ] **T-1: Implementar `src/services/conexion.service.ts` (`probarConexion`)**
  - **Archivos:** `src/services/conexion.service.ts`.
  - **Detalle:** Exportar `HOSTS_PERMITIDOS`, `TIMEOUT_PING_MS = 5000`, `MENSAJE_HOST_NO_PERMITIDO`, `EjecutorSpawn` y `probarConexion(host, ejecutor = spawn)` validando host contra lista blanca exacta, ejecutando `spawn('ping', ['-c', '3', host], { shell: false })`, con timeout de `5000` ms (`proc.kill()`), manejo de evento `error` y guard de resolución única.
  - **Tests que la cubren (`tests/graphql/017-administracion.unit.test.ts`):**
    - `'CA-3: probarConexion en servicio rechaza host fuera de lista blanca o con metacaracteres sin invocar spawn'`
    - `'CA-9: probarConexion en servicio ejecuta ping con shell false y devuelve true ante codigo 0'`
    - `'CA-9: probarConexion en servicio devuelve false ante codigo distinto de 0 o evento error'`
    - `'CA-9: probarConexion en servicio mata el proceso y devuelve false al vencer el timeout de 5000 ms'`

- [ ] **T-2: Implementar `reportePorOrigen(desde, hasta)` en `src/services/reportes.service.ts`**
  - **Archivos:** `src/services/reportes.service.ts`.
  - **Detalle:** Agregar constantes y validadores de fecha (`REGEX_FECHA_YYYY_MM_DD`, `esFechaCalendarioValida`, `inicioDiaArgentina`, `finExclusivoDiaArgentina` en `-03:00`), e implementar `reportePorOrigen(desde, hasta)` con consulta parametrizada (`$1`, `$2`), `pr.variedad IS NOT NULL`, `LOWER(p.estado) <> 'cancelado'`, agrupación por `pr.variedad`, orden alfabético ascendente y conversión a enteros. Conservar intactas las funciones REST heredadas con JSDoc `@deprecated`.
  - **Tests que la cubren (`tests/graphql/017-administracion.unit.test.ts`):**
    - `'CA-8: esFechaCalendarioValida rechaza fechas inexistentes, vacias o con espacios y acepta YYYY-MM-DD validas'`
    - `'CA-8: reportePorOrigen en servicio delimita el rango en zona -03:00 e incluye pedido de las 23:30 Argentina en el mismo dia'`
    - `'CA-7: reportePorOrigen en servicio excluye pasteleria, pedidos cancelados y ordena origenes alfabeticamente'`

- [ ] **T-3: Agregar `POST /api/admin/imagenes` con verificación de firma binaria en `src/routes/admin.routes.ts`**
  - **Archivos:** `src/routes/admin.routes.ts`.
  - **Detalle:** Extraer `manejarSubidaArchivo` sin alterar sus validaciones ni las de `/subir-archivo` (marcada `@deprecated`), implementar y exportar `tieneFirmaBinariaValida(extension, buffer)` para PNG, JPEG, GIF, WEBP y PDF, y registrar `router.post('/imagenes', express.json({ limit: '8mb' }), validarFirmaImagen, manejarSubidaArchivo)`.
  - **Tests que la cubren:**
    - `tests/graphql/017-administracion.unit.test.ts`:
      - `'CA-4: tieneFirmaBinariaValida acepta magic bytes validos para PNG, JPEG, GIF, WEBP y PDF y rechaza firmas falsas'`
    - `tests/graphql/017-administracion.http.test.ts` *(cada test usa un nombre de archivo único y `afterEach` elimina solo ese archivo)*:
      - `'CA-4: POST /api/admin/imagenes permite a un ADMIN subir imagen valida con magic bytes y devuelve url'`
      - `'CA-4: POST /api/admin/imagenes rechaza anonimo con 401 y rol cliente con 403'`
      - `'CA-4: POST /api/admin/imagenes rechaza firma binaria incongruente con la extension con 400 sin reflejar el nombre'`
      - `'CA-4: POST /api/admin/imagenes rechaza path traversal, extension prohibida y Base64 invalido con 400'`

- [ ] **T-4: Implementar `src/graphql/resolvers/admin.resolvers.ts` y registrar en `src/graphql/resolvers/index.ts`**
  - **Archivos:** `src/graphql/resolvers/admin.resolvers.ts`, `src/graphql/resolvers/index.ts` *(requiere que la rama `002` esté integrada en `develop` para la fase verde y hacer `rebase` contra `develop` antes del PR)*.
  - **Detalle:** Definir `esquemaReportePorOrigen`, `esquemaCambiarRol` y `esquemaProbarConexion` con mensajes propios en castellano; reutilizar `exigirRol(context, ['admin'])` de `src/graphql/errores.ts` y `aUsuarioGraphQL` desde `./usuario.resolvers`; registrar `adminResolvers` en `index.ts`.
  - **Tests que la cubren:**
    - `tests/graphql/017-administracion.unit.test.ts`:
      - `'CA-2: esquemaCambiarRol acepta IDs positivos validos y rechaza IDs no numericos, cero, negativos o fuera de rango'`
      - `'CA-3: esquemaProbarConexion acepta solo la lista blanca exacta sin trim ni cambio de mayusculas'`
      - `'CA-8: esquemaReportePorOrigen rechaza formato invalido, fecha inexistente y desde posterior a hasta'`
    - `tests/graphql/017-administracion.resolver.test.ts`:
      - `'CA-1: usuarios, reportePorOrigen, cambiarRol y probarConexion rechazan anonimo con UNAUTHENTICATED aun con datos invalidos'`
      - `'CA-1: usuarios, reportePorOrigen, cambiarRol y probarConexion rechazan CLIENTE, BARISTA y MOZO con FORBIDDEN aun con datos invalidos'`
      - `'CA-2: cambiarRol rechaza con BAD_USER_INPUT cuando ADMIN intenta cambiar su propio rol'`
      - `'CA-3: probarConexion rechaza host con metacaracteres o fuera de lista blanca con BAD_USER_INPUT sin invocar spawn'`
      - `'CA-5: Query.usuarios devuelve usuarios ordenados por id con rol en mayusculas y rechaza solicitar password'`
      - `'CA-6: cambiarRol actualiza unicamente el rol de otro usuario y devuelve Usuario actualizado'`
      - `'CA-6: cambiarRol devuelve NOT_FOUND ante usuarioId inexistente y BAD_USER_INPUT ante usuarioId no numerico'`
      - `'CA-7: Query.reportePorOrigen agrupa ventas por origen excluyendo pasteleria y pedidos cancelados'`
      - `'CA-8: Query.reportePorOrigen filtra por desde y hasta en -03:00 incluyendo pedido de 23:30 Argentina y rechaza fechas invalidas'`
      - `'CA-9: probarConexion con host permitido devuelve true si ping termina con 0 y false si falla o vence timeout'`

- [ ] **T-5: Verificar flujo HTTP extremo a extremo sobre `POST /graphql` con cookie `sid`**
  - **Archivos:** `tests/graphql/017-administracion.http.test.ts`.
  - **Tests que la cubren (`tests/graphql/017-administracion.http.test.ts`):**
    - `'CA-1: POST /graphql rechaza operaciones de administracion con UNAUTHENTICATED sin cookie sid y con FORBIDDEN sin rol ADMIN'`
    - `'CA-2: POST /graphql cambiarRol con usuarioId propio del ADMIN responde BAD_USER_INPUT'`
    - `'CA-3: POST /graphql probarConexion con inyeccion de comandos responde BAD_USER_INPUT sin reflejar el host'`
    - `'CA-5: POST /graphql Query.usuarios devuelve listado sin hash de contrasena para ADMIN'`
    - `'CA-6: POST /graphql cambiarRol persiste el nuevo rol sin alterar username, nombre ni password'`
    - `'CA-7: POST /graphql Query.reportePorOrigen devuelve totales enteros por origen ordenados alfabeticamente'`
    - `'CA-8: POST /graphql Query.reportePorOrigen respeta bordes en -03:00 y rechaza rango o fecha inexistente con BAD_USER_INPUT'`
    - `'CA-9: POST /graphql probarConexion devuelve booleano segun el resultado del ejecutor simulado'`

- [ ] **T-6: Verificación integral de calidad, coexistencia REST y seguridad**
  - **Comandos:** `npm run codegen`, `npm run typecheck`, `npm test`, `npm run check:security`, `npm run test:rest`, `npm run test:seguridad`.
  - **Criterio:** Cero `any`, todos los tests nuevos (`tests/graphql/017-administracion.*.test.ts`) y existentes (`tests/reportes.test.ts`, `tests/seguridad.test.ts`) en verde, y controles críticos de `check:security` aprobados.

---

## Tabla de Equivalencias de Tests REST para Limpieza en Rama `020`

Esta tabla cubre la totalidad de `tests/reportes.test.ts` y los tests de administración y reportes de `tests/seguridad.test.ts`, documentando su destino de cara a `feat/020-falla-32-tamano-y-limpieza-rest` (durante `017`, ambos archivos originales permanecen intactos):

| Archivo y nombre exacto del test REST existente | Qué verifica hoy | Equivalente en `017-administracion` / Estado para rama `020` |
|---|---|---|
| `tests/reportes.test.ts` — `'GET /api/reportes/facturacion devuelve el total facturado'` | Total facturado y cantidad de pedidos | **Sin equivalente en el esquema; su eliminación se justifica en el PR de la 020.** |
| `tests/reportes.test.ts` — `'la facturación crece al crear un pedido'` | Incremento de facturación al crear un pedido | **Sin equivalente en el esquema; su eliminación se justifica en el PR de la 020.** |
| `tests/reportes.test.ts` — `'GET /api/reportes/cantidad-vendida agrupa por tipo'` | Unidades vendidas agrupadas por tipo de producto | **Sin equivalente en el esquema; su eliminación se justifica en el PR de la 020.** |
| `tests/reportes.test.ts` — `'GET /api/reportes/mas-vendido devuelve el producto más vendido'` | Producto con mayor cantidad de unidades vendidas | **Sin equivalente en el esquema; su eliminación se justifica en el PR de la 020.** |
| `tests/reportes.test.ts` — `'GET /api/reportes/ventas-por-variedad filtra por origen'` | Reporte de ventas por origen de café | Migrado a `Query.reportePorOrigen`: **CA-7** y **CA-8** en `tests/graphql/017-administracion.resolver.test.ts` y `.http.test.ts`. |
| `tests/reportes.test.ts` — `'la página principal se sirve'` | Respuesta HTTP `200` de `GET /` | **Sigue vigente** (no es API REST a migrar). |
| `tests/reportes.test.ts` — `'el panel de administración se sirve'` | Respuesta HTTP `200` de `GET /admin.html` | **Sigue vigente** (no es API REST a migrar). |
| `tests/reportes.test.ts` — `'GET /api/salud responde ok'` | Healthcheck Docker `GET /api/salud` | **Sigue vigente** (excepción REST permanente). |
| `tests/seguridad.test.ts` — `'el reporte por origen NO filtra otras tablas con UNION'` | Consulta parametrizada y protección contra SQLi `UNION` en reporte por origen | Migrado a `Query.reportePorOrigen` con consulta parametrizada (`$1, $2`), validación estricta de fechas y rol `ADMIN`: **CA-1**, **CA-7** y **CA-8**. |
| `tests/seguridad.test.ts` — `'no se aceptan archivos ejecutables ni se escribe fuera de uploads'` | Rechazo de `.html` y *path traversal* en `/api/admin/subir-archivo` | Migrado a `POST /api/admin/imagenes` sumando verificación de *magic bytes*: **CA-4** en `tests/graphql/017-administracion.http.test.ts`. |
| `tests/seguridad.test.ts` — `'un usuario sin rol admin NO puede entrar al panel'` | Bloqueo `401`/`403` para rol `cliente` en rutas admin | Migrado a `exigirRol(context, ['admin'])` en las 4 operaciones GraphQL (**CA-1**) y `requiereRol('admin')` en `POST /api/admin/imagenes` (**CA-4**). |
| `tests/seguridad.test.ts` — `'un usuario NO puede cambiar su propio rol a admin'` | Bloqueo de auto-escalada de privilegios en `PUT /api/admin/usuarios/:id` | Migrado a `Mutation.cambiarRol`: bloqueo de no-admin (**CA-1**) y rechazo `BAD_USER_INPUT` cuando un `ADMIN` intenta cambiar su propio rol (**CA-2**). |
| `tests/seguridad.test.ts` — `'el endpoint de conexión NO ejecuta el comando inyectado'` | Rechazo de `'127.0.0.1; echo ...'` sin ejecutar shell | Migrado a `Mutation.probarConexion` con lista blanca cerrada y `spawn(..., { shell: false })`: **CA-3** y **CA-9**. |
| `tests/seguridad.test.ts` — `'el endpoint de conexión NO ejecuta un segundo comando encadenado'` | Rechazo de `'127.0.0.1 && id'` sin ejecutar shell | Migrado a `Mutation.probarConexion` con lista blanca cerrada y `spawn(..., { shell: false })`: **CA-3** y **CA-9**. |
