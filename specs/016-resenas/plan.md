# Plan Técnico 016 — Reseñas (`Query.resenas` y `Mutation.crearResena`)

## 1. Decisiones de Arquitectura

### 1.1 Alcance de archivos y convivencia con otras ramas
- Se implementa un resolver delgado en `src/graphql/resolvers/resena.resolvers.ts` y se integra con un cambio mínimo en `src/graphql/resolvers/index.ts`.
- **Advertencia de coordinación Git:** `src/graphql/resolvers/index.ts` también es modificado en paralelo por la rama `feat/002-sesion-login-logout-yo` (y otras ramas de Ola 2). **Es obligatorio hacer `rebase` contra `develop` actualizado antes de abrir el Pull Request** para integrar limpiamente los registros de `Query` y `Mutation`.
- No se modifican `src/graphql/schema.graphql`, `src/graphql/errores.ts`, `src/graphql/seguridad.ts`, `src/routes/comentarios.routes.ts` ni los archivos del frontend (`src/public/*`, migrados en Ola 4).

### 1.2 Servicio `src/services/comentarios.service.ts` y constantes compartidas
Para mantener intactas las rutas REST (`/api/comentarios`) y sus tests hasta `feat/020-falla-32-tamano-y-limpieza-rest`:
- Se conservan sin cambios funcionales `listar()` y `crear({ autor, texto, calificacion })`, agregando únicamente un comentario JSDoc `@deprecated` indicando que serán eliminadas junto con `src/routes/comentarios.routes.ts` en la rama `020`.
- Se definen y exportan constantes únicas compartidas entre el servicio y el esquema Zod del resolver:
  - `LONGITUD_MIN_TEXTO_RESENA = 1`
  - `LONGITUD_MAX_TEXTO_RESENA = 500`
  - `PUNTAJE_MIN_RESENA = 1`
  - `PUNTAJE_MAX_RESENA = 5`
  - `MENSAJE_TEXTO_VACIO_RESENA = 'El texto de la reseña no puede estar vacío.'`
  - `MENSAJE_TEXTO_LARGO_RESENA = 'El texto de la reseña no puede superar los 500 caracteres.'`
  - `MENSAJE_PUNTAJE_RESENA = 'El puntaje debe ser un número entero entre 1 y 5.'`
- Se exporta `sanitizarTexto(valor: string): string` (ya existente como función interna en `comentarios.service.ts`) para que tanto el esquema Zod del resolver como `crearResena()` del servicio midan las reglas de longitud sobre exactamente el mismo texto recortado y libre de caracteres de control.
- Se exporta la función pura `aResena(fila: Comentario): Resena | null`:
  - Si `fila.autor === null || fila.texto === null || fila.calificacion === null || fila.creado_en === null`, retorna `null` para evitar que filas históricas incompletas rompan el tipo no nulo `[Resena!]!`.
  - Caso contrario, traduce los nombres del modelo de base de datos al tipo `Resena` del contrato GraphQL (`id: String(fila.id)`, `autor: fila.autor`, `texto: fila.texto`, `puntaje: fila.calificacion`, `creadaEn: fila.creado_en.toISOString()`).
- Se exporta `listarResenas(): Promise<Resena[]>`:
  - Ejecuta `SELECT * FROM comentarios ORDER BY id DESC` (**sin cláusula `WHERE` en SQL**) y aplica `.flatMap((fila) => { const resena = aResena(fila); return resena ? [resena] : []; })`. De este modo la regla de filtrado de nulos vive exclusivamente en `aResena`.
- Se exporta `crearResena({ autor, texto, puntaje }: NuevaResena): Promise<Resena>`:
  - Aplica `sanitizarTexto(texto)` (elimina caracteres de control `[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]` y aplica `.trim()`, manteniendo intactas etiquetas HTML y caracteres especiales).
  - Valida `textoSanitizado.length` contra `LONGITUD_MIN_TEXTO_RESENA` y `LONGITUD_MAX_TEXTO_RESENA` (unidades UTF-16 sobre el texto ya limpio y recortado) lanzando `ErrorValidacion(MENSAJE_TEXTO_VACIO_RESENA)` o `ErrorValidacion(MENSAJE_TEXTO_LARGO_RESENA)` si no cumple.
  - Valida `esEnteroEnRango(puntaje, PUNTAJE_MIN_RESENA, PUNTAJE_MAX_RESENA)` lanzando `ErrorValidacion(MENSAJE_PUNTAJE_RESENA)` si no cumple.
  - Valida `esTextoValido(autor, 1, 100)` como invariante defensivo de servicio antes de insertar con SQL parametrizado (`INSERT INTO comentarios (autor, texto, calificacion) VALUES ($1, $2, $3) RETURNING *`) y devuelve `aResena(rows[0])` (validando que no sea `null`).

### 1.3 Esquema Zod y Orden de Validación en `resena.resolvers.ts`
Se define el esquema exacto con mensajes en castellano reutilizando las constantes y `sanitizarTexto` desde `../../services/comentarios.service` (sin reflejar ningún valor de entrada):

```ts
export const esquemaCrearResena = z.object({
  texto: z
    .string({
      invalid_type_error: MENSAJE_TEXTO_VACIO_RESENA,
      required_error: MENSAJE_TEXTO_VACIO_RESENA,
    })
    .transform(sanitizarTexto)
    .pipe(
      z
        .string()
        .min(LONGITUD_MIN_TEXTO_RESENA, MENSAJE_TEXTO_VACIO_RESENA)
        .max(LONGITUD_MAX_TEXTO_RESENA, MENSAJE_TEXTO_LARGO_RESENA)
    ),
  puntaje: z
    .number({
      invalid_type_error: MENSAJE_PUNTAJE_RESENA,
      required_error: MENSAJE_PUNTAJE_RESENA,
    })
    .int(MENSAJE_PUNTAJE_RESENA)
    .min(PUNTAJE_MIN_RESENA, MENSAJE_PUNTAJE_RESENA)
    .max(PUNTAJE_MAX_RESENA, MENSAJE_PUNTAJE_RESENA),
});
```

> **Nota sobre unidades UTF-16 y caracteres de control:** En JavaScript/TypeScript `string.length` y `z.string().max(500)` cuentan unidades de código UTF-16. Al aplicar `.transform(sanitizarTexto).pipe(z.string().min(1).max(500))`, Zod primero elimina los caracteres de control no imprimibles y recorta los espacios extremos, y recién después verifica el rango `1..500`. Así Zod y `crearResena()` del servicio miden exactamente la misma cadena persistida: `"a".repeat(500) + "\u0000"` y `" " + "a".repeat(500)` resultan válidos (`500` unidades UTF-16), mientras que `"\u0000\u0007\u001F"` se rechaza ya en Zod como vacío con `BAD_USER_INPUT` y `"El texto de la reseña no puede estar vacío."`. La validación interna equivalente en `crearResena()` permanece como defensa en profundidad cuando el servicio se invoca de forma directa.

### 1.4 Flujo de Ejecución y Conversión de Errores en `resena.resolvers.ts`

1. **`Query.resenas`:**
   - Pública (no exige sesión).
   - Delega directamente en `listarResenas()`.
2. **`Mutation.crearResena`:**
   - **Paso 1 (Sesión):** `const usuario = exigirAutenticacion(context);` — si `context.usuario` es `null`, lanza `UNAUTHENTICATED` antes de inspeccionar argumentos.
   - **Paso 2 (Validación de entrada):** `const { texto, puntaje } = validarConZod(esquemaCrearResena, args);` — traduce cualquier fallo Zod a `BAD_USER_INPUT` con el primer mensaje en castellano (`issues[0].message`).
   - **Paso 3 (Delegación y mapeo de `ErrorValidacion`):**
     ```ts
     try {
       return await crearResena({
         autor: usuario.username,
         texto,
         puntaje,
       });
     } catch (err) {
       if (err instanceof ErrorValidacion) {
         throw errorEntradaInvalida(err.message);
       }
       throw err;
     }
     ```
   - **Por qué es indispensable este `try/catch`:** `ErrorValidacion` (de `src/validacion.ts`) no posee `extensions.code`, y `formatearErrorGraphQL` en `src/graphql/seguridad.ts` enmascara todo error sin código conocido en `CODIGOS_CONTROLADOS` como `INTERNAL_SERVER_ERROR`. Al convertir exclusivamente `instanceof ErrorValidacion` en `errorEntradaInvalida(err.message)` (`BAD_USER_INPUT`) dentro de `resena.resolvers.ts` y relanzar cualquier otro error sin tocar, cualquier fallo defensivo de validación lanzado por el servicio conserva `BAD_USER_INPUT`, mientras que los errores inesperados de PostgreSQL siguen enmascarándose como `INTERNAL_SERVER_ERROR` sin editar `errores.ts` ni `seguridad.ts`.

---

## 2. Archivos a Crear o Modificar

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `src/services/comentarios.service.ts` | Modificar | Exportar constantes compartidas (`LONGITUD_*`, `PUNTAJE_*`, `MENSAJE_*`), `sanitizarTexto`, función pura `aResena(fila)`, `listarResenas()` y `crearResena({ autor, texto, puntaje })`. Marcar `listar()` y `crear()` como `@deprecated` para su retiro en rama `020`. |
| `src/graphql/resolvers/resena.resolvers.ts` | Crear | Exportar `esquemaCrearResena` y `resenaResolvers` tipados con `Resolvers<ContextoGraphQL>` implementando `Query.resenas` y `Mutation.crearResena` con orden sesión → Zod → servicio + conversión de `ErrorValidacion`. |
| `src/graphql/resolvers/index.ts` | Modificar | Cambio mínimo: registrar `...resenaResolvers.Query` y `Mutation: { ...resenaResolvers.Mutation }`. *(Requiere rebase previo al PR contra `develop` actualizado por ediciones concurrentes de la rama `002`)*. |

---

## 3. Riesgos de Seguridad y Controles

Controles verificados en `scripts/check-security.ts` (IDs y títulos exactos existentes en el script):

| Riesgo | Control aplicado | Verificación |
|---|---|---|
| **XSS almacenado (Falla #6 TP4):** el texto con `<script>` o HTML se guarda crudo en `comentarios.texto`. | El backend no escapa ni rechaza HTML, pero exige que todo renderizado en el cliente utilice exclusivamente `textContent` / `document.createElement` (prohibido `innerHTML`, auditado por **`XSS-01`** — *"El cliente no inyecta datos con innerHTML"* y `tests/seguridad.test.ts`). Además, la política CSP (`helmet`) en `src/app.ts` bloquea scripts inline. | `CA-10` + `npm run check:security` (`XSS-01`) + `tests/seguridad.test.ts`. |
| **XSS reflejado en mensajes de error (Fallas #5–#7):** devolver la entrada del usuario dentro de `errors[].message`. | Todos los mensajes definidos en `MENSAJE_*` y `validarConZod` son literales estáticos en castellano que jamás interpolan el texto ni el puntaje enviado. *(Excepción pendiente de verificación documentada en `spec.md` §6 para coerción nativa de `Int!` en `graphql-js`).* | `CA-2` a `CA-8`, `CA-10`. |
| **Suplantación de autor en reseñas:** un usuario intenta publicar a nombre de otro. | El contrato SDL de `crearResena` no declara parámetro `autor` y `resena.resolvers.ts` pasa siempre `usuario.username` obtenido de `exigirAutenticacion(context)`. | `CA-11`, `CA-12`. |
| **Inyección SQL (Fallas #1–#4):** persistencia y consulta en `comentarios`. | `listarResenas` sin concatenaciones y `crearResena` con marcadores posicionales `$1, $2, $3`. | `npm run check:security`: **`SQLI-01`** (*"Ninguna consulta SQL interpola la entrada del usuario"*) y **`SQLI-02`** (*"La capa de servicios usa consultas parametrizadas"*). |
| **Regresión en ruta REST heredada durante Ola 2:** ruptura de `/api/comentarios` antes de la rama `020`. | `crear()` y `listar()` permanecen intactas; `tests/seguridad.test.ts` (`'no se aceptan reseñas sin límite de longitud'`) y **`XSS-04`** (*"El contenido enviado por el usuario se acota en el servidor"*) continúan aprobando sin cambios. | `npm run test:seguridad` + `npm run check:security` (`XSS-04`). |
