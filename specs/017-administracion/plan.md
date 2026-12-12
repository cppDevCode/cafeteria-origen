# Plan Técnico 017 — Administración (`usuarios`, `reportePorOrigen`, `cambiarRol`, `probarConexion` y `POST /api/admin/imagenes`)

## 1. Decisiones de Arquitectura

### 1.1 Alcance de archivos y coordinación Git entre ramas
- Se crea `src/graphql/resolvers/admin.resolvers.ts` y se registra en `src/graphql/resolvers/index.ts` mediante propagación mínima (`...adminResolvers.Query` y `...adminResolvers.Mutation`).
- **Advertencia obligatoria de coordinación Git:** `src/graphql/resolvers/index.ts` también es editado en paralelo por otras ramas (`002`, `015` y otras ramas de Ola 2/3). **Es obligatorio hacer `rebase` contra `develop` actualizado antes de pasar el Pull Request a revisión** para integrar limpiamente los resolvers registrados.
- **Dependencia con rama `002` (`feat/002-sesion-login-logout-yo`):** la rama `002` define `aUsuarioGraphQL` y `mapearRolAGraphQL` en `src/graphql/resolvers/usuario.resolvers.ts`. Para no duplicar lógica ni generar importaciones circulares pasando por `resolvers/index.ts`, `admin.resolvers.ts` importa `aUsuarioGraphQL` directamente desde `./usuario.resolvers`.
  - La fase **roja** (tests unitarios, de resolvers e HTTP) puede escribirse sin tener `002` integrada aún en `develop`; la fase **verde** (`feat`) requiere que `002` ya esté integrada en `develop` (o hacer rebase sobre ella antes de implementar).
- **Coordinación con rama `015` (y `010`/`011` de pedidos):** `reportePorOrigen` excluye pedidos cancelados usando `LOWER(p.estado) <> 'cancelado'`. La rama `015` debe guardar el estado cancelado como `'cancelado'` (en cualquier combinación de mayúsculas/minúsculas) para que el filtro del reporte siga siendo válido.
- No se modifican `src/graphql/schema.graphql`, `src/graphql/errores.ts`, `src/graphql/seguridad.ts`, `src/app.ts`, `src/routes/reportes.routes.ts`, `tests/reportes.test.ts` ni `tests/seguridad.test.ts`.

### 1.2 Control de sesión y rol `ADMIN`
- Se reutiliza directamente `exigirRol(context, ['admin'])` de `src/graphql/errores.ts` (sin modificar `errores.ts`), que ejecuta primero `exigirAutenticacion(context)` (`UNAUTHENTICATED`) y luego comprueba `'admin'` (`FORBIDDEN`).
- Todas las operaciones de `adminResolvers` respetan estrictamente el orden:
  1. `const usuarioAdmin = exigirRol(context, ['admin']);`
  2. `validarConZod(esquema, args)` (`BAD_USER_INPUT`)
  3. Reglas de negocio adicionales / delegación en servicio (`BAD_USER_INPUT` / `NOT_FOUND`).

### 1.3 `Query.usuarios` y `Mutation.cambiarRol` (`src/services/usuarios.service.ts` + `admin.resolvers.ts`)
- Se reutilizan `listar()` y `actualizar(id, cambios)` de `src/services/usuarios.service.ts` sin modificar el servicio.
- En `Query.usuarios`:
  - Tras `exigirRol(context, ['admin'])`, llama a `usuariosService.listar()` y mapea cada fila con `aUsuarioGraphQL(u)` (importado desde `./usuario.resolvers`), descartando `password`, `nombre` y `creado_en`.
- En `Mutation.cambiarRol`:
  - Constantes exportadas en `admin.resolvers.ts`:
    - `MAX_ID_POSTGRES = 2147483647`
    - `MENSAJE_USUARIO_ID_INVALIDO = 'El identificador de usuario es inválido.'`
    - `MENSAJE_AUTOCAMBIO_ROL = 'No podés modificar tu propio rol.'`
    - `MENSAJE_USUARIO_NO_ENCONTRADO = 'El usuario solicitado no existe.'`
    - `MENSAJE_ROL_INVALIDO = 'El rol indicado no es válido.'`
  - Esquema Zod `esquemaCambiarRol`:
    - `usuarioId`: cadena que cumple estrictamente `/^[1-9]\d*$/` (sin espacios, ceros a la izquierda, signos ni decimales) y `Number(v) <= MAX_ID_POSTGRES`.
    - `rol`: `z.enum(['ADMIN', 'BARISTA', 'MOZO', 'CLIENTE'], { message: MENSAJE_ROL_INVALIDO })`.
  - Mapeo explícito de `Rol` GraphQL → `Rol` dominio (`ADMIN: 'admin'`, `BARISTA: 'barista'`, `MOZO: 'mozo'`, `CLIENTE: 'cliente'`).
  - Verifica `if (idNumerico === usuarioAdmin.id) throw errorEntradaInvalida(MENSAJE_AUTOCAMBIO_ROL);`.
  - Llama a `usuariosService.actualizar(idNumerico, { rol: rolDominio })` (pasando **exclusivamente** `{ rol }`, nunca `username`, `nombre` ni `password`).
  - Si retorna `null`, lanza `errorNoEncontrado(MENSAJE_USUARIO_NO_ENCONTRADO)`; caso contrario devuelve `aUsuarioGraphQL(actualizado)`.

### 1.4 `Query.reportePorOrigen` (`src/services/reportes.service.ts` + `admin.resolvers.ts`)
- Las funciones REST heredadas en `src/services/reportes.service.ts` (`facturacion`, `cantidadVendidaPorTipo`, `masVendido`, `ventasPorVariedad`, `ticketPromedio`) permanecen intactas y marcadas `@deprecated` para su retiro en la rama `020`.
- Se exportan constantes compartidas en `src/services/reportes.service.ts`:
  - `REGEX_FECHA_YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/`
  - `OFFSET_ARGENTINA = '-03:00'`
  - `MENSAJE_FECHA_FORMATO = 'La fecha debe tener formato YYYY-MM-DD.'`
  - `MENSAJE_FECHA_INEXISTENTE = 'La fecha indicada no existe en el calendario.'`
  - `MENSAJE_RANGO_FECHAS = "La fecha 'desde' no puede ser posterior a la fecha 'hasta'."`
- Helper puro exportado `esFechaCalendarioValida(fecha: string): boolean`:
  - Verifica `REGEX_FECHA_YYYY_MM_DD.test(fecha)` (sin `.trim()`, por lo que `""` o espacios fallan).
  - Descompone `anio`, `mes`, `dia`, construye `new Date(Date.UTC(anio, mes - 1, dia))` y comprueba coincidencia exacta (`getUTCFullYear() === anio && getUTCMonth() === mes - 1 && getUTCDate() === dia`), rechazando fechas inexistentes como `'2026-02-30'`.
- Helpers puros de límites en `-03:00`:
  - `inicioDiaArgentina(fecha: string): Date` → `new Date(\`${fecha}T00:00:00.000-03:00\`)`.
  - `finExclusivoDiaArgentina(fecha: string): Date` → calcula el día calendario siguiente en UTC a partir de `anio/mes/dia` (`Date.UTC(anio, mes - 1, dia + 1)`), lo formatea como `YYYY-MM-DD` y construye `new Date(\`${siguiente}T00:00:00.000-03:00\`)`.
- Esquema Zod `esquemaReportePorOrigen` en `admin.resolvers.ts`:
  - `desde` y `hasta` aceptan `string | null | undefined` (`null` normalizado a `undefined`).
  - Cuando es `string`, aplica `regex(REGEX_FECHA_YYYY_MM_DD, MENSAJE_FECHA_FORMATO)` seguido de `.refine(esFechaCalendarioValida, MENSAJE_FECHA_INEXISTENTE)`.
  - `.superRefine` valida que si ambos existen, `desde <= hasta` (comparación lexicográfica válida sobre `YYYY-MM-DD`), sino emite `MENSAJE_RANGO_FECHAS`.
- Función `reportePorOrigen(desde?: string | null, hasta?: string | null): Promise<ReporteOrigen[]>` en `src/services/reportes.service.ts`:
  - Aplica también la validación defensiva de fechas lanzando `ErrorValidacion` (convertido en `admin.resolvers.ts` a `BAD_USER_INPUT`, igual que en `resena.resolvers.ts`).
  - Construye `condiciones: string[]` base: `['pr.variedad IS NOT NULL', "LOWER(p.estado) <> 'cancelado'"]` y `params: unknown[] = []`.
  - Si `desde`: agrega `p.creado_en >= $${params.length + 1}` con `inicioDiaArgentina(desde)`.
  - Si `hasta`: agrega `p.creado_en < $${params.length + 1}` con `finExclusivoDiaArgentina(hasta)`.
  - Ejecuta la consulta parametrizada usando `WHERE ${condiciones.join(' AND ')}` (respetando la excepción explícita de `.join(` en la regla `SQLI-01` de `scripts/check-security.ts`):
    ```sql
    SELECT pr.variedad AS origen,
           SUM(pi.cantidad) AS unidades,
           SUM(pi.cantidad * pi.precio_unitario) AS facturado
      FROM pedido_items pi
      JOIN pedidos p ON p.id = pi.pedido_id
      JOIN productos pr ON pr.id = pi.producto_id
     WHERE ${condiciones.join(' AND ')}
     GROUP BY pr.variedad
     ORDER BY pr.variedad ASC
    ```
  - Mapea cada fila a `{ origen: fila.origen, unidades: Number(fila.unidades), facturado: Number(fila.facturado) }`.

### 1.5 Extracción de `probarConexion` (`src/services/conexion.service.ts`)
- Se crea `src/services/conexion.service.ts` (la ruta `/probar-conexion` en `src/routes/admin.routes.ts` permanece intacta hasta `020` por compatibilidad con `scripts/check-security.ts` `CMD-02` y `CMD-03`).
- Constantes exportadas:
  - `HOSTS_PERMITIDOS = ['127.0.0.1', 'localhost', 'google.com', '8.8.8.8'] as const`
  - `TIMEOUT_PING_MS = 5000`
  - `MENSAJE_HOST_NO_PERMITIDO = 'El host indicado no está permitido.'`
- Esquema Zod `esquemaProbarConexion` en `admin.resolvers.ts`:
  - `{ host: z.string({ ... }).refine((h) => (HOSTS_PERMITIDOS as readonly string[]).includes(h), MENSAJE_HOST_NO_PERMITIDO) }` (sin `.trim()` ni `.toLowerCase()`).
- Firma del servicio:
  ```ts
  export type EjecutorSpawn = typeof spawn;

  export function probarConexion(
    host: string,
    ejecutor: EjecutorSpawn = spawn
  ): Promise<boolean>
  ```
- Flujo interno de `probarConexion`:
  1. Valida defensivamente `HOSTS_PERMITIDOS.includes(host)`; si falla lanza `ErrorValidacion(MENSAJE_HOST_NO_PERMITIDO)`.
  2. Ejecuta `const proc = ejecutor('ping', ['-c', '3', host], { shell: false });` (conforme a `AGENTS.md` §6.7).
  3. Mantiene `let finalizado = false` y un helper `cerrar(resultado: boolean)` que limpia el `timer` y resuelve una sola vez.
  4. Programa `setTimeout(() => { proc.kill(); cerrar(false); }, TIMEOUT_PING_MS)`.
  5. Registra `proc.on('error', () => cerrar(false))` y `proc.on('close', (code) => cerrar(code === 0))`.
- El resolver `Mutation.probarConexion` invoca `probarConexion(host)` con un solo argumento (nunca pasa `ejecutor` desde el exterior).

### 1.6 `POST /api/admin/imagenes` y firma binaria (`src/routes/admin.routes.ts`)
- Se extrae el callback actual de `router.post('/subir-archivo', ...)` a una función interna nombrada `manejarSubidaArchivo: RequestHandler` dentro de `src/routes/admin.routes.ts`, conservando intactas todas las validaciones y literales exigidos por `scripts/check-security.ts`.
- Se agrega un helper puro exportado `tieneFirmaBinariaValida(extension: string, buffer: Buffer): boolean` (o en módulo auxiliar / exportado desde `admin.routes.ts` para test unitario) y un middleware `validarFirmaImagen: RequestHandler` aplicado **exclusivamente** a `/imagenes`:
  - `.png`: `buffer.length >= 8` y bytes `89 50 4E 47 0D 0A 1A 0A`.
  - `.jpg` / `.jpeg`: `buffer.length >= 3` y bytes `FF D8 FF`.
  - `.gif`: `buffer.length >= 6` y prefijo ASCII `GIF87a` o `GIF89a`.
  - `.webp`: `buffer.length >= 12`, bytes `0..3` igual a `RIFF` y bytes `8..11` igual a `WEBP`.
  - `.pdf`: `buffer.length >= 5` y prefijo ASCII `%PDF-`.
- `validarFirmaImagen` verifica primero que `nombre` y `contenidoBase64` sean strings válidos (si faltan o son inválidos en formato/extensión/nombre, delega o responde con los mismos `400` de `manejarSubidaArchivo` para mantener mensajes consistentes sin reflejar `nombre`) y luego decodifica el `Buffer` y comprueba `tieneFirmaBinariaValida(ext, buffer)`; si no coincide, responde `400` con `{ error: 'El contenido del archivo no coincide con la extensión declarada.' }`.
- Registro final en `src/routes/admin.routes.ts`:
  - `router.post('/imagenes', express.json({ limit: '8mb' }), validarFirmaImagen, manejarSubidaArchivo);`
  - `router.post('/subir-archivo', express.json({ limit: '8mb' }), manejarSubidaArchivo);` *(marcada como `@deprecated` en JSDoc hasta la rama `020`)*.

### 1.7 Estrategia de aislamiento y limpieza de datos en tests (`pg-mem`)
- Los tests de Vitest (`tests/graphql/017-administracion.*.test.ts`) se ejecutan sobre `pg-mem` en memoria (`src/db.ts`, con `NODE_ENV=test` y sin `USE_REAL_DB`), y **no** contra un servidor PostgreSQL real.
- Por una limitación de `pg-mem`, las sentencias `DELETE ... WHERE <columna> = ANY($1::int[])` devuelven `rowCount: 0` y no eliminan filas, lo que dejaría datos residuales entre casos de prueba dentro del mismo archivo.
- Por lo tanto, la limpieza de datos de prueba en `afterEach` debe borrar los registros de a una fila en un bucle parametrizado (`DELETE FROM pedido_items WHERE pedido_id = $1`, `DELETE FROM pedidos WHERE id = $1`, `DELETE FROM productos WHERE id = $1`, `DELETE FROM usuarios WHERE id = $1`), respetando estrictamente el orden `pedido_items` → `pedidos` → `productos` → `usuarios`, y **nunca** usar `= ANY($1::int[])`.

---

## 2. Archivos a Crear o Modificar

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `src/services/conexion.service.ts` | Crear | Exportar `HOSTS_PERMITIDOS`, `TIMEOUT_PING_MS`, `MENSAJE_HOST_NO_PERMITIDO`, `EjecutorSpawn` y `probarConexion(host, ejecutor?)` con `spawn('ping', ['-c', '3', host], { shell: false })` y timeout. |
| `src/services/reportes.service.ts` | Modificar | Agregar constantes de fecha, `esFechaCalendarioValida`, `inicioDiaArgentina`, `finExclusivoDiaArgentina` y `reportePorOrigen(desde, hasta)` parametrizado en `-03:00`. Marcar funciones REST heredadas como `@deprecated`. |
| `src/graphql/resolvers/admin.resolvers.ts` | Crear | Exportar esquemas Zod y `adminResolvers` tipados con `Resolvers<ContextoGraphQL>` para `Query.usuarios`, `Query.reportePorOrigen`, `Mutation.cambiarRol` y `Mutation.probarConexion`, importando `aUsuarioGraphQL` desde `./usuario.resolvers` y `exigirRol` desde `../errores`. |
| `src/graphql/resolvers/index.ts` | Modificar | Cambio mínimo: incorporar `...adminResolvers.Query` y `...adminResolvers.Mutation`. *(Requiere `rebase` contra `develop` antes del PR por ediciones concurrentes de `002`, `015` y otras ramas).* |
| `src/routes/admin.routes.ts` | Modificar | Extraer `manejarSubidaArchivo`, exportar/agregar `tieneFirmaBinariaValida` y middleware `validarFirmaImagen`, y registrar `POST /api/admin/imagenes` manteniendo `/subir-archivo` intacta (`@deprecated`) y todas las rutas existentes sin cambios. |

---

## 3. Riesgos de Seguridad y Controles

Controles verificados contra `scripts/check-security.ts` y las fallas de la consigna:

| Riesgo | Control aplicado | Verificación |
|---|---|---|
| **Acceso administrativo sin sesión o sin rol `ADMIN` (Falla #18 TP4):** | `exigirRol(context, ['admin'])` al inicio de las 4 operaciones GraphQL; `requiereSesion` + `requiereRol('admin')` en `POST /api/admin/imagenes`. | `CA-1`, `CA-4`, `npm run check:security` (`AUTH-14`, `AUTH-15`). |
| **Auto-escalada / auto-cambio de rol del admin (Falla #19 TP4):** | Chequeo `idNumerico === usuarioAdmin.id` → `BAD_USER_INPUT`; además `cambiarRol` solo envía `{ rol }` a `usuarios.actualizar`. | `CA-2`, `CA-6`. |
| **Inyección de comandos (Falla #20 TP4):** | Lista blanca cerrada `HOSTS_PERMITIDOS` sin `.trim()` ni cambio de mayúsculas + `spawn('ping', ['-c', '3', host], { shell: false })` + timeout `5000` ms. Prohibido `exec` o `shell: true`. | `CA-3`, `CA-9`, `npm run check:security` (`CMD-01`, `CMD-02`, `CMD-03`). |
| **Inyección SQL en reportes (Fallas #1–#4 TP4):** | `reportePorOrigen` usa marcadores `$1, $2` y `${condiciones.join(' AND ')}` únicamente sobre predicados estáticos; sin interpolación de entradas. | `CA-7`, `CA-8`, `npm run check:security` (`SQLI-01`, `SQLI-02`). |
| **Subida de archivos maliciosos o *path traversal* (Fallas #9–#10 TP4):** | `POST /api/admin/imagenes` suma validación de *magic bytes* por extensión (`validarFirmaImagen`) sobre las validaciones de `manejarSubidaArchivo` (`path.basename`, sin `..`, extensión, Base64, 5 MB). | `CA-4`, `npm run check:security` (`VAL-04`, `VAL-05`). |
| **Exposición de hash `password` o reflejo de entrada en errores (XSS reflejado):** | `aUsuarioGraphQL` solo proyecta `id`, `usuario`, `rol`; todos los mensajes de error son literales estáticos en castellano. | `CA-3` a `CA-8`, `npm run check:security` (`XSS-02`). |
| **Regresión en rutas REST heredadas y `check:security` antes de la rama `020`:** | No se modifican ni eliminan las rutas heredadas de `admin.routes.ts` ni `reportes.routes.ts`. | `npm run check:security`, `npm run test:rest`, `npm run test:seguridad`. |
