# Especificación 016 — Reseñas (`Query.resenas` y `Mutation.crearResena`)

## 1. Contexto y Objetivo

Esta especificación define la **Funcionalidad 7 — Reseñas (Ola 2)** de **Cafetería Origen** sobre el endpoint único `POST /graphql`, reutilizando la tabla `comentarios` (`docker/initdb/01-esquema.sql`) y el servicio `src/services/comentarios.service.ts`.

Sus objetivos son:

1. Exponer `Query.resenas` de acceso **público** (sin paginación en esta unidad; la paginación se aborda en la rama de la Falla #28), ordenada de la más nueva a la más vieja (`id DESC`) y tolerante a filas históricas con columnas `NULL`.
2. Exponer `Mutation.crearResena(texto, puntaje)` exigiendo **sesión activa** (cualquier rol autenticado), tomando `autor` exclusivamente desde `context.usuario.username`, validando `texto` de `1` a `500` caracteres (en unidades UTF-16) y `puntaje` entero de `1` a `5`.
3. Guardar el texto **tal cual** en cuanto a caracteres HTML (sin rechazar ni escapar etiquetas como `<script>` en la API), delegando el escape seguro al renderizado con `textContent` en el cliente (**Falla #6 del TP4**).
4. Mantener **coexistencia completa** con la ruta REST heredada `src/routes/comentarios.routes.ts` hasta su eliminación en `feat/020-falla-32-tamano-y-limpieza-rest`.

---

## 2. Referencia al Contrato SDL (`src/graphql/schema.graphql`)

El contrato SDL de reseñas **ya existe** en `src/graphql/schema.graphql` desde la unidad `001-endpoint-unico-graphql`. **Esta especificación lo cita únicamente como referencia y NO lo modifica:**

```graphql
type Resena {
  id: ID!
  autor: String!
  texto: String!
  puntaje: Int!
  creadaEn: String!
}

type Query {
  resenas: [Resena!]!
}

type Mutation {
  crearResena(texto: String!, puntaje: Int!): Resena!
}
```

### Traducción de nombres respecto de la tabla `comentarios`

| Columna en DB (`Comentario`) | Campo GraphQL (`Resena`) | Transformación |
|---|---|---|
| `id` (`number`) | `id` (`ID!`) | `String(fila.id)` |
| `autor` (`string \| null`) | `autor` (`String!`) | Se omite la fila si es `null` |
| `texto` (`string \| null`) | `texto` (`String!`) | Se omite la fila si es `null` |
| `calificacion` (`number \| null`) | `puntaje` (`Int!`) | Se omite la fila si es `null` |
| `creado_en` (`Date`) | `creadaEn` (`String!`) | ISO 8601 (`creado_en.toISOString()`); se omite la fila si es `null` |

---

## 3. Cambios de comportamiento respecto del servicio actual

En `src/services/comentarios.service.ts`, las funciones heredadas `listar()` y `crear({ autor, texto, calificacion })` presentan diferencias de dominio respecto de la API GraphQL:

| Aspecto | Servicio actual (`crear()` / `listar()`) | Nuevo comportamiento GraphQL (`crearResena()` / `listarResenas()`) |
|---|---|---|
| **Manejo de HTML** | Rechaza cualquier texto con etiquetas (`/<\/?[a-z][^>]*>/i`) lanzando `ErrorValidacion`. | **No rechaza ni escapa HTML.** Se mantienen únicamente el `.trim()` y la eliminación de caracteres de control no imprimibles (`sanitizarTexto`) que ya realiza el servicio; "tal cual" significa preservar etiquetas y caracteres especiales (`<script>`, `<`, `>`, `&`, etc.) sin alterarlos ni bloquearlos. |
| **Límite de `texto`** | `1` a `1000` caracteres (`LONGITUD_MAX_TEXTO = 1000`). | `1` a `500` caracteres medidos en **unidades UTF-16** (`string.length` / `z.string().max(500)`), calculados sobre el texto ya recortado y limpio de caracteres de control (que es exactamente lo que se persiste). Un texto de solo espacios cuenta como vacío. |
| **Origen de `autor`** | Parámetro `autor` libre (`1..100` caracteres) enviado en el body REST. | Se ignora cualquier entrada del cliente; `autor` se toma obligatoriamente de `context.usuario.username` tras exigir sesión activa (`exigirAutenticacion`). |
| **Filas con `NULL`** | `listar()` devuelve filas crudas de `comentarios` con `autor`, `texto` y `calificacion` nullable. | `aResena()` devuelve `null` si `autor`, `texto`, `calificacion` o `creado_en` es `null`; `listarResenas()` usa `flatMap` para omitir esas filas y no romper la no-nulabilidad de `[Resena!]!`. |

### Coexistencia con REST (justificación de no modificar `crear()` ni `listar()`)

- La ruta REST `src/routes/comentarios.routes.ts` permanece montada en `src/app.ts` hasta la rama `020` (`feat/020-falla-32-tamano-y-limpieza-rest`).
- En la batería actual de `tests/`, el test existente sobre reseñas es `tests/seguridad.test.ts` (`'no se aceptan reseñas sin límite de longitud'`), que envía `POST /api/comentarios` con `autor`, `texto: 'A'.repeat(5000)` y `calificacion: 5`. Además, `scripts/check-security.ts` (`XSS-04`) audita `comentarios.routes.ts` y `comentarios.service.ts`.
- Si se modificara `crear()` para quitar `autor` como parámetro o alterar sus reglas actuales, se rompería `src/routes/comentarios.routes.ts` (y su comportamiento esperado en REST mientras coexistan ambos transportes, incluyendo la validación de longitud ejercitada por `tests/seguridad.test.ts`).
- Por lo tanto, **NO se modifican `crear()` ni `listar()`** (quedan marcadas con `@deprecated` para ser eliminadas junto con `comentarios.routes.ts` en la rama `020`), y se agregan `crearResena()`, `listarResenas()` y `aResena()` en `src/services/comentarios.service.ts`. Todos los tests existentes permanecen intactos y en verde.

---

## 4. Criterios de Aceptación (Dado / Cuando / Entonces)

El orden de chequeos en `Mutation.crearResena` es estricto: **primero** `exigirAutenticacion(context)` (`UNAUTHENTICATED`) y **después** `validarConZod` (`BAD_USER_INPUT`).

- **CA-1 (Usuario anónimo rechazado antes de validar datos):**  
  **Dado** un cliente sin sesión activa (`context.usuario === null`), incluso si envía datos inválidos (por ejemplo `texto: ""` y `puntaje: 0`),  
  **Cuando** ejecuta `mutation CrearResena($texto: String!, $puntaje: Int!) { crearResena(texto: $texto, puntaje: $puntaje) { id } }`,  
  **Entonces** el resolver ejecuta primero `exigirAutenticacion`, rechaza la operación con `extensions.code: "UNAUTHENTICATED"` y mensaje `"Necesitás iniciar sesión para realizar esta operación."`, sin ejecutar la validación Zod ni consultar la base de datos.

- **CA-2 (Texto vacío rechazado):**  
  **Dado** un usuario autenticado con cualquier rol (`CLIENTE`, `BARISTA`, `MOZO` o `ADMIN`),  
  **Cuando** ejecuta `crearResena` con `texto: ""` y `puntaje: 5`,  
  **Entonces** rechaza la operación con `extensions.code: "BAD_USER_INPUT"` y el mensaje en castellano `"El texto de la reseña no puede estar vacío."`, sin reflejar ningún valor enviado.

- **CA-3 (Texto de solo espacios rechazado como vacío):**  
  **Dado** un usuario autenticado,  
  **Cuando** ejecuta `crearResena` con `texto: "   \t\n  "` (solo espacios en blanco) y `puntaje: 5`,  
  **Entonces** el recorte (`trim`) lo reduce a longitud `0` y rechaza con `extensions.code: "BAD_USER_INPUT"` y mensaje `"El texto de la reseña no puede estar vacío."`.

- **CA-4 (Texto de solo caracteres de control rechazado como vacío):**  
  **Dado** un usuario autenticado,  
  **Cuando** ejecuta `crearResena` con `texto: "\u0000\u0007\u001F"` (solo caracteres de control no imprimibles) y `puntaje: 5`,  
  **Entonces** `sanitizarTexto` aplicado dentro del esquema Zod (`esquemaCrearResena`) lo reduce a cadena vacía antes de `min(1)` y rechaza la operación con `extensions.code: "BAD_USER_INPUT"` y mensaje `"El texto de la reseña no puede estar vacío."` (manteniendo además la validación defensiva equivalente en `crearResena()` del servicio).

- **CA-5 (Borde válido de 500 caracteres exactos en UTF-16 tras recorte y limpieza):**  
  **Dado** un usuario autenticado,  
  **Cuando** ejecuta `crearResena` con `texto: "a".repeat(500)`, con `texto: " " + "a".repeat(500)` o con `texto: "a".repeat(500) + "\u0000"`, y `puntaje: 5`,  
  **Entonces** tras recortar espacios y limpiar caracteres de control quedan exactamente `500` unidades UTF-16, la reseña se persiste y se devuelve con `texto` de longitud `500`, `puntaje: 5` y `autor: context.usuario.username`.

- **CA-6 (Texto de 501 caracteres rechazado):**  
  **Dado** un usuario autenticado,  
  **Cuando** ejecuta `crearResena` con `texto: "a".repeat(501)` (501 unidades UTF-16 tras recorte) y `puntaje: 5`,  
  **Entonces** rechaza con `extensions.code: "BAD_USER_INPUT"` y mensaje `"El texto de la reseña no puede superar los 500 caracteres."`.

- **CA-7 (Puntaje 0 rechazado):**  
  **Dado** un usuario autenticado,  
  **Cuando** ejecuta `crearResena` con `texto: "Muy buen café"` y `puntaje: 0`,  
  **Entonces** rechaza con `extensions.code: "BAD_USER_INPUT"` y mensaje `"El puntaje debe ser un número entero entre 1 y 5."`.

- **CA-8 (Puntaje 6 rechazado):**  
  **Dado** un usuario autenticado,  
  **Cuando** ejecuta `crearResena` con `texto: "Muy buen café"` y `puntaje: 6`,  
  **Entonces** rechaza con `extensions.code: "BAD_USER_INPUT"` y mensaje `"El puntaje debe ser un número entero entre 1 y 5."`.

- **CA-9 (Puntaje decimal enviado por variable rechazado por `Int!`):**  
  **Dado** un usuario autenticado que envía la mutación parametrizada con variables (`$texto: String!, $puntaje: Int!`),  
  **Cuando** envía `variables: { texto: "Rico", puntaje: 4.5 }`,  
  **Entonces** la coerción escalar de `Int!` de GraphQL rechaza la petición antes de llegar al resolver devolviendo un error con `extensions.code: "BAD_USER_INPUT"` (el test verifica únicamente `extensions.code === "BAD_USER_INPUT"`, sin asertar el texto de `message`; ver sección 6).  
  *(Nota: si el puntaje decimal se envía como literal inline en la query, `crearResena(texto: "Rico", puntaje: 4.5)`, la validación estática de GraphQL devuelve `extensions.code: "GRAPHQL_VALIDATION_FAILED"`).*

- **CA-10 (Texto con `<script>` guardado crudo sin escapar ni reflejar en errores):**  
  **Dado** un usuario autenticado (cualquier rol),  
  **Cuando** ejecuta `crearResena` con `texto: '<script>alert("xss")</script> Excelente espresso'` y `puntaje: 5`,  
  **Entonces** la API **no rechaza ni escapa el HTML**: persiste y devuelve literalmente `'<script>alert("xss")</script> Excelente espresso'` en `Resena.texto` (el control contra XSS almacenado reside en renderizar con `textContent` en el cliente).

- **CA-11 (Autor tomado de la sesión ignorando variable extra `autor`):**  
  **Dado** un usuario autenticado cuyo `context.usuario.username` es `"valentina"` (aunque su `nombre` sea distinto),  
  **Cuando** ejecuta `POST /graphql` enviando en `variables` `{ texto: "Excelente atención", puntaje: 5, autor: "impostor" }`,  
  **Entonces** GraphQL ignora la variable extra `autor` y la reseña persistida y devuelta tiene `autor: "valentina"`.

- **CA-12 (Argumento inline `autor` rechazado por el contrato SDL):**  
  **Dado** cualquier cliente,  
  **Cuando** intenta invocar `mutation { crearResena(autor: "impostor", texto: "Excelente", puntaje: 5) { id } }`,  
  **Entonces** GraphQL rechaza el documento en validación de esquema con `extensions.code: "GRAPHQL_VALIDATION_FAILED"`, sin ejecutar el resolver.

- **CA-13 (Listado público ordenado del más nuevo al más viejo):**  
  **Dado** un conjunto de reseñas persistidas en la tabla `comentarios` y un cliente anónimo (`context.usuario === null`),  
  **Cuando** ejecuta `query ListarResenas { resenas { id autor texto puntaje creadaEn } }`,  
  **Entonces** responde HTTP `200` sin errores devolviendo todas las reseñas válidas ordenadas de la más nueva a la más vieja (`id DESC`), con `id` como `String`, `calificacion` traducida a `puntaje` y `creado_en` convertido a `creadaEn` en formato ISO 8601.

- **CA-14 (Filas históricas con `NULL` omitidas del listado):**  
  **Dado** que la tabla `comentarios` contiene al menos una fila con `NULL` en `autor`, `texto`, `calificacion` o `creado_en` junto a filas completas válidas,  
  **Cuando** se ejecuta `Query.resenas`,  
  **Entonces** la función pura `aResena` devuelve `null` para la fila incompleta y `listarResenas` (mediante `flatMap`) la omite del resultado, devolviendo únicamente las reseñas completas sin provocar fallos de nulabilidad sobre `[Resena!]!`.

- **CA-15 (Creación válida con puntajes límite 1 y 5):**  
  **Dado** un usuario autenticado,  
  **Cuando** ejecuta `crearResena` con texto válido (por ejemplo `"Muy buen espresso"`) y `puntaje: 1` o `puntaje: 5`,  
  **Entonces** la reseña se persiste y se devuelve sin errores con `id` como `String` (no vacío), `autor` igual a `context.usuario.username`, `texto` coincidente con el valor recortado y limpio, `puntaje` igual al enviado (`1` o `5`) y `creadaEn` en formato ISO 8601 válido.

---

## 5. Contrato de Errores Esperados

| Escenario | `extensions.code` | Mensaje al cliente (castellano) |
|---|---|---|
| `crearResena` sin sesión activa (`context.usuario === null`) | `UNAUTHENTICATED` | `"Necesitás iniciar sesión para realizar esta operación."` |
| `texto` vacío, solo espacios o solo caracteres de control | `BAD_USER_INPUT` | `"El texto de la reseña no puede estar vacío."` |
| `texto` supera `500` unidades UTF-16 tras recorte y limpieza | `BAD_USER_INPUT` | `"El texto de la reseña no puede superar los 500 caracteres."` |
| `puntaje` fuera de `1..5` o no entero (validación Zod/servicio) | `BAD_USER_INPUT` | `"El puntaje debe ser un número entero entre 1 y 5."` |
| `puntaje` decimal enviado por variable `$puntaje: Int!` | `BAD_USER_INPUT` | *(Según lo señalado, mensaje nativo de coerción de `graphql-js` pendiente de verificar con una petición real; ver Limitaciones conocidas en sección 6).* |
| `puntaje` decimal como literal inline o argumento `autor` inexistente inline | `GRAPHQL_VALIDATION_FAILED` | *(Error estándar de validación SDL de GraphQL).* |
| Excepción inesperada de base de datos o infraestructura | `INTERNAL_SERVER_ERROR` | `"Ocurrió un error interno."` *(enmascarado por `formatearErrorGraphQL`)* |

---

## 6. Limitaciones Conocidas

1. **Mensaje nativo de coerción de variables en `graphql-js` (`$puntaje: Int!` con valor decimal):**  
   Según lo señalado en el análisis de diseño —pendiente de verificar con una petición real—, cuando un cliente envía un decimal en `variables` (por ejemplo `puntaje: 4.5`), la librería `graphql-js` rechaza la coerción escalar de `Int!` antes de ejecutar el resolver generando `extensions.code: "BAD_USER_INPUT"`, con un `message` nativo en inglés que reflejaría el valor numérico enviado.  
   De confirmarse ese comportamiento en la ejecución real, entraría en tensión con las reglas de `AGENTS.md` (mensajes de error en castellano en la sección 5 y no reflejar valores de entrada en la sección 6.2). Dado que `formatearErrorGraphQL` en `src/graphql/seguridad.ts` es infraestructura transversal compartida de `001` y modificarlo en esta rama generaría riesgo de conflictos y alcance excedido, **cualquier ajuste global sobre mensajes de coerción de variables queda fuera de esta unidad y se deriva a otra rama**. En esta rama, el CA-9 verifica exclusivamente `extensions.code === "BAD_USER_INPUT"`.
2. **Nota sobre literales inline:** Si un cliente envía `puntaje: 4.5` directamente como literal en el documento GraphQL en lugar de usar variables, la regla de validación estática de GraphQL lo rechaza con `extensions.code: "GRAPHQL_VALIDATION_FAILED"`.
