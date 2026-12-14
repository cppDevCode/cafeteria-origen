# Especificación 019 — Falla #31: Sugerencias de Esquema, Reflejo de Entrada y Controles Generales de Seguridad

## 1. Contexto y Objetivo

Esta especificación aborda la **Falla #31 — Sugerencias automáticas del esquema en producción (Ola 3 / Rama 3.5)** sobre la rama `feat/019-falla-31-sugerencias` (rama base: `develop`) de **Cafetería Origen**, junto con la mitigación transversal contra reflejo de entrada en coerción de variables (**Fallas #5–#7 del TP4 en GraphQL**) y la migración/trazabilidad de la batería general del TP4 (`tests/seguridad.test.ts`).

En GraphQL (`graphql-js`), cuando un cliente envía un campo inexistente o mal escrito, la fase de validación sugiere automáticamente campos reales cercanos con mensajes del tipo `"Did you mean \"usuarios\"?"` o `"Did you mean \"cambiarRol\"?"`. Incluso con la introspección deshabilitada en producción (especificación `004`), estas sugerencias y el nombrado de tipos (`Query`, `Mutation`) permiten reconstruir el esquema por ensayo y error.

Adicionalmente, cuando una operación parametrizada recibe variables con un tipo inválido, `graphql-js` genera un `BAD_USER_INPUT` antes de ejecutar el resolver cuyo mensaje en inglés repite literalmente el valor enviado por el usuario (incluyendo payloads HTML como `<script>alert(1)</script>` o valores decimales) y puede emitir sugerencias `"Did you mean"` para enums o campos de `input`.

### Observación manual en `localhost` (10/12/2026, Docker, sin sesión)

Antes de especificar la corrección se verificaron tres peticiones reales contra `POST /graphql` en el contenedor local:

1. `{"query":"{ usuarioss { id } }"}` devolvió:  
   `Cannot query field "usuarioss" on type "Query". Did you mean "usuarios"?` (`extensions.code: "GRAPHQL_VALIDATION_FAILED"`).
2. `{"query":"mutation { cambiarRool(usuarioId: \"1\", rol: ADMIN) { id } }"}` devolvió:  
   `Cannot query field "cambiarRool" on type "Mutation". Did you mean "cambiarRol"?` (`extensions.code: "GRAPHQL_VALIDATION_FAILED"`).
3. `crearResena` con variable `puntaje = "<script>alert(1)</script>"` devolvió:  
   `Variable "$puntaje" got invalid value "<script>alert(1)</script>"; Int cannot represent non-integer value: "<script>alert(1)</script>"` (`extensions.code: "BAD_USER_INPUT"`).

**Causa raíz:** `formatearErrorGraphQL` en `src/graphql/seguridad.ts` deja pasar sin modificar el `message` de todo error incluido en `CODIGOS_CONTROLADOS`, lo que abarca `GRAPHQL_VALIDATION_FAILED`, `GRAPHQL_PARSE_FAILED` y los `BAD_USER_INPUT` generados por `graphql-js` durante la coerción de variables.

> **Referencia a `specs/016-resenas/spec.md` §6 (Limitaciones conocidas):** La observación 3 confirma el comportamiento que en `specs/016-resenas/spec.md` había quedado marcado como *"pendiente de verificar"* para variables `Int!` con valores inválidos (como `puntaje: 4.5` o cadenas con HTML). Esa limitación queda verificada y resuelta de forma transversal en esta especificación (`CA-6`), sin modificar `specs/016-resenas/spec.md` (que se conserva inmutable como registro histórico de la rama `016`).

### Objetivos

1. **Falla #31 (solo producción):** Cuando `NODE_ENV === "production"` (o `crearServidorApollo` recibe `{ entorno: "production" }`), reemplazar el `message` completo de los errores `GRAPHQL_VALIDATION_FAILED` —excepto `INTROSPECTION_DISABLED` de la rama `004` y errores de reglas AST marcados con `extensions.codigoSeguridad` según la convención de la rama `005`— y `GRAPHQL_PARSE_FAILED` por el mensaje genérico en castellano `"La consulta GraphQL no es válida."`, conservando `extensions: { code }` y `locations`, sin incluir `"Did you mean"`, nombres de campos/tipos del esquema ni valores reflejados. En `development` y `test` los mensajes nativos se conservan intactos.
2. **Justificación del alcance por entorno:** Los datos cargados por un usuario desde la aplicación viajan siempre en `variables`, por lo que la coerción de variables se sanea en **todos los entornos** (objetivo 3). En cambio, un literal inline o un error de sintaxis solo aparece cuando alguien escribe o manipula el documento GraphQL a mano, por lo que alcanza con proteger `GRAPHQL_VALIDATION_FAILED` y `GRAPHQL_PARSE_FAILED` en `production` sin perder diagnósticos útiles durante el desarrollo local.
3. **No reflejo de entrada en coerción de variables (todos los entornos):** Interceptar en `formatearErrorGraphQL` las tres variantes de `BAD_USER_INPUT` que genera `graphql-js` al convertir variables (`got invalid value`, `of required type` y `of non-null type`), identificándolas estructuralmente por su nodo AST `Kind.VARIABLE_DEFINITION`, y reemplazar su mensaje por `"Los datos enviados en las variables de la consulta no son válidos."`, conservando `extensions: { code: "BAD_USER_INPUT" }`. Los `BAD_USER_INPUT` propios del dominio (`errorEntradaInvalida`, `validarConZod`) permanecen intactos.
4. **Migración y trazabilidad de `tests/seguridad.test.ts`:** Migrar a Vitest los 4 controles generales independientes de la API REST (`tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts`, recogido automáticamente por `vitest.seguridad.config.ts`) conservando íntegramente lo que verifica cada test original, cubrir en GraphQL el control de HTML sin escapar en errores, y documentar en `tasks.md` la tabla de equivalencias completa de los **24 tests** de `tests/seguridad.test.ts` sin modificar ni eliminar `tests/seguridad.test.ts` en esta rama (su eliminación corresponde a la rama `020`).

---

## 2. Referencia al Contrato SDL (`src/graphql/schema.graphql`)

Esta unidad **no modifica** `src/graphql/schema.graphql`. Opera transversalmente sobre `formatearErrorGraphQL` (`src/graphql/seguridad.ts`) y su conexión con el entorno en `crearServidorApollo` (`src/graphql/servidor.ts`) para cualquier operación definida en el esquema actual, incluyendo a modo ilustrativo:

```graphql
type Query {
  usuarios: [Usuario!]!
}

type Mutation {
  crearResena(texto: String!, puntaje: Int!): Resena!
  cambiarRol(usuarioId: ID!, rol: Rol!): Usuario!
}
```

---

## 3. Criterios de Aceptación (Dado / Cuando / Entonces)

- **CA-1 (Falla #31 — Supresión de sugerencias y nombres del esquema en producción):**  
  **Dado** el servidor GraphQL ejecutándose con `NODE_ENV === "production"` (o instanciado con `crearServidorApollo(undefined, { entorno: "production" })`),  
  **Cuando** un atacante envía un campo mal escrito buscando descubrir el esquema (como `{ usuarioss { id } }` o `mutation { cambiarRool(usuarioId: "1", rol: ADMIN) { id } }`) o cualquier otra consulta que dispare `GRAPHQL_VALIDATION_FAILED` (incluyendo literales inline inválidos como `puntaje: "<script>alert(1)</script>"`),  
  **Entonces** el servidor rechaza la operación con `extensions: { code: "GRAPHQL_VALIDATION_FAILED" }` (conservando `locations` y sin `stacktrace`) y `message: "La consulta GraphQL no es válida."`, de modo que `errors[].message` **no** contiene `"Did you mean"`, nombres de campos del esquema (`usuarios`, `cambiarRol`), nombres de tipos (`Query`, `Mutation`), el campo mal escrito ni HTML reflejado.

- **CA-2 (Batería general OWASP del TP4 — alcance de la rama `019` y cierre en `020`):**  
  **Dado** el contrato del equipo que exige que la batería general del TP4 (`tests/seguridad.test.ts`), migrada contra `/graphql` y `/api/admin/imagenes`, quede en verde en todos los controles OWASP (SQLi, XSS, CSRF, RBAC, inyección de comandos, path traversal y cabeceras),  
  **Cuando** se ejecuta la suite de seguridad en esta rama (`npm run test:seguridad` y `npm test`),  
  **Entonces** se cumple la parte que depende de la `019` —los 4 controles generales independientes de REST migrados a Vitest en `tests/graphql/019-falla-31-sugerencias.controles-generales.test.ts` (conexión sin superusuario, contraseñas hasheadas con bcrypt, ausencia de `innerHTML` en `src/public/js/*.js` y cabeceras de seguridad en `GET /`) en verde sin debilitar aserciones, el test 6 (*"el servidor NO devuelve HTML sin escapar en los errores"*) cubierto en GraphQL por `CA-6`, y la tabla de equivalencias completa de los 24 tests en `tasks.md` manteniendo `tests/seguridad.test.ts` intacto y en verde—; mientras que la verificación final de la batería completa migrada queda para la rama `020`, que antes de borrar `tests/seguridad.test.ts` comprueba que cada fila de la tabla tenga su equivalente en verde en `develop`.

- **CA-3 (Sugerencias preservadas en `development` y `test`):**  
  **Dado** el servidor GraphQL ejecutándose con `NODE_ENV === "development"` o `NODE_ENV === "test"` (o `crearServidorApollo(undefined, { entorno: "development" })`),  
  **Cuando** un desarrollador envía un campo mal escrito como `{ usuarioss { id } }` o `mutation { cambiarRool(usuarioId: "1", rol: ADMIN) { id } }`,  
  **Entonces** el servidor responde `extensions: { code: "GRAPHQL_VALIDATION_FAILED" }` conservando el mensaje nativo de `graphql-js` que incluye `"Did you mean"` y la sugerencia correspondiente (`"usuarios"` / `"cambiarRol"`), verificando que la protección de la Falla #31 aplica solo en producción.

- **CA-4 (Preservación en producción de errores de validación de seguridad: introspección `004` y reglas AST con `extensions.codigoSeguridad` de `005`):**  
  **Dado** el servidor GraphQL ejecutándose con `NODE_ENV === "production"`,  
  **Cuando** se formatea un error `GRAPHQL_VALIDATION_FAILED` que corresponde a: (a) una consulta de introspección sobre `__schema` o `__type` (`extensions.validationErrorCode === "INTROSPECTION_DISABLED"` de la rama `004`), o (b) una regla AST de seguridad que incluye un `extensions.codigoSeguridad` válido de `CODIGOS_CONTROLADOS` (convención de la rama `005`),  
  **Entonces** en (a) `formatearErrorGraphQL` sigue respondiendo `extensions: { code: "GRAPHQL_VALIDATION_FAILED" }` con `message: "La introspección del esquema está deshabilitada en producción."`, y en (b) conserva el `message` propio del error de seguridad sin sobrescribirlo por `"La consulta GraphQL no es válida."`.

- **CA-5 (Sanitización de `GRAPHQL_PARSE_FAILED` solo en producción):**  
  **Dado** el servidor GraphQL ejecutándose con `NODE_ENV === "production"`,  
  **Cuando** un cliente envía un documento con error de sintaxis que contiene HTML o texto arbitrario (por ejemplo `{"query": "{ \"<script>alert(1)</script>\" }"}`),  
  **Entonces** el servidor responde `extensions: { code: "GRAPHQL_PARSE_FAILED" }` (conservando `locations` y sin `stacktrace`) y `message: "La consulta GraphQL no es válida."`, sin reflejar `<script>` ni el fragmento enviado; mientras que en `development` y `test` conserva el mensaje nativo `Syntax Error` de `graphql-js`.

- **CA-6 (Fallas #5–#7 — Coerción de variables saneada sin reflejo de entrada en todos los entornos):**  
  **Dado** el servidor GraphQL ejecutándose en **cualquier entorno** (`development`, `test` o `production`),  
  **Cuando** un cliente envía una operación parametrizada cuya coerción de variables falla en `graphql-js` en cualquiera de sus tres variantes con nodo AST `Kind.VARIABLE_DEFINITION` —(a) valor inválido con HTML o tipo incompatible (ej. `crearResena` con `puntaje: "<script>alert(1)</script>"` o `puntaje: 4.5`, o un valor inválido en `Rol`/`FiltroProductos` que emitiría `"Did you mean"`), (b) variable requerida omitida (`of required type`), o (c) `null` en variable no nula (`of non-null type`)—,  
  **Entonces** el servidor responde `extensions: { code: "BAD_USER_INPUT" }` (conservando `locations` y sin `stacktrace`) y `message: "Los datos enviados en las variables de la consulta no son válidos."`, sin reflejar `<script>`, el valor enviado, nombres de variables/tipos ni `"Did you mean"`. *(Cubre en GraphQL el control `"el servidor NO devuelve HTML sin escapar en los errores"` de `tests/seguridad.test.ts` y resuelve la limitación de `specs/016-resenas/spec.md` §6).*

- **CA-7 (Preservación intacta de `BAD_USER_INPUT` propios del dominio en todos los entornos):**  
  **Dado** el servidor GraphQL ejecutándose en **cualquier entorno** (`development`, `test` o `production`),  
  **Cuando** un resolver lanza un `BAD_USER_INPUT` del dominio mediante `validarConZod` o `errorEntradaInvalida` (por ejemplo `Mutation.crearResena` autenticado con `texto: ""` o `puntaje: 0`),  
  **Entonces** `formatearErrorGraphQL` identifica que no proviene de un nodo `Kind.VARIABLE_DEFINITION` y preserva intactos `extensions: { code: "BAD_USER_INPUT" }` y el mensaje específico en castellano del dominio (ej. `"El texto de la reseña no puede estar vacío."`, `"El puntaje debe ser un número entero entre 1 y 5."`).

---

## 4. Contrato de Errores Esperados

| Escenario | Entorno | `extensions.code` | Mensaje al cliente (castellano) |
|---|---|---|---|
| Campo/argumento inválido o literal inline inválido (`GRAPHQL_VALIDATION_FAILED`, salvo `INTROSPECTION_DISABLED` y `extensions.codigoSeguridad`) | `production` | `GRAPHQL_VALIDATION_FAILED` | `"La consulta GraphQL no es válida."` |
| Campo/argumento inválido o literal inline inválido (`GRAPHQL_VALIDATION_FAILED`) | `development` / `test` | `GRAPHQL_VALIDATION_FAILED` | *(Mensaje nativo de `graphql-js`, incluyendo `"Did you mean"`)* |
| Consulta de introspección `__schema` o `__type` (`INTROSPECTION_DISABLED`) | `production` | `GRAPHQL_VALIDATION_FAILED` | `"La introspección del esquema está deshabilitada en producción."` |
| Error de regla AST de seguridad con `extensions.codigoSeguridad` válido (convención `005`) | `production` | `GRAPHQL_VALIDATION_FAILED` *(o el código restituido por el puente `codigoSeguridad` al integrar `005`)* | *(Conserva el mensaje propio de la regla AST, sin sobrescribirlo)* |
| Error de sintaxis en documento GraphQL (`GRAPHQL_PARSE_FAILED`) | `production` | `GRAPHQL_PARSE_FAILED` | `"La consulta GraphQL no es válida."` |
| Error de sintaxis en documento GraphQL (`GRAPHQL_PARSE_FAILED`) | `development` / `test` | `GRAPHQL_PARSE_FAILED` | *(Mensaje nativo `Syntax Error` de `graphql-js`)* |
| Error de coerción de variables (`got invalid value`, `of required type`, `of non-null type`) | Todos (`development`, `test`, `production`) | `BAD_USER_INPUT` | `"Los datos enviados en las variables de la consulta no son válidos."` |
| Error de validación de dominio (`validarConZod` / `errorEntradaInvalida`) | Todos (`development`, `test`, `production`) | `BAD_USER_INPUT` | Mensaje específico del dominio en castellano (sin cambios) |
| Excepción no prevista / error de infraestructura | Todos | `INTERNAL_SERVER_ERROR` | `"Ocurrió un error interno."` *(sin `stacktrace` ni SQL)* |

---

## 5. Limitaciones Conocidas

1. **Entorno de Docker (`docker-compose.yml`):** Actualmente `docker-compose.yml` ejecuta el servicio `app` con `NODE_ENV: development`. Mientras esa configuración no cambie (decisión pendiente del grupo), en el contenedor Docker **no está activa** la protección exclusiva de producción (`CA-1`, `CA-4` y `CA-5`), aunque sí está activa la sanitización de coerción de variables en todos los entornos (`CA-6`).
2. **Mensajes nativos de `GRAPHQL_VALIDATION_FAILED` y `GRAPHQL_PARSE_FAILED` en `development` y `test`:** En entornos no productivos se conservan los mensajes nativos de `graphql-js` para facilitar el diagnóstico local. Si alguien redacta manualmente una consulta con un literal inline malicioso o un error de sintaxis en `development` o `test`, el mensaje de error puede reflejar ese fragmento de la query. Esta condición aplica hoy también en Docker por correr con `NODE_ENV=development`.
3. **Verificación completa de CA-2 diferida a la rama `020`:** En esta rama se cumple únicamente la porción de `CA-2` que depende de `019` (los 4 controles generales migrados, el test 6 cubierto por `CA-6`, la tabla de equivalencias completa de los 24 tests y `tests/seguridad.test.ts` intacto en verde). El resto de los controles migrados depende de ramas todavía no integradas en `develop` (`008`, `010`, `006`, `015` y `020`) y de `017` (PR #11). La verificación integral de la batería completa migrada y el retiro de `tests/seguridad.test.ts` corresponden a la rama `020`.
4. **Resolución de la limitación previa de `specs/016-resenas/spec.md` §6:** El mensaje en inglés con reflejo del valor decimal/HTML al enviar variables inválidas a `$puntaje: Int!` en `crearResena` —documentado como *"pendiente de verificar"* en `specs/016-resenas/spec.md` §6— quedó confirmado en la observación manual 3 y se corrige de forma general mediante `CA-6`, sin editar el archivo histórico `specs/016-resenas/spec.md`.
5. **Coordinación de integración con la rama `005` (PR #13, pendiente de merge a `develop`):** Tanto la rama `005` (Falla #26 — límite de alias y puente `extensions.codigoSeguridad`) como la `019` modifican `formatearErrorGraphQL` en `src/graphql/seguridad.ts` (y `crearServidorApollo` en `src/graphql/servidor.ts`). La rama que se integre segunda en `develop` deberá resolver el conflicto en el `rebase` conservando ambos comportamientos (el puente `codigoSeguridad` de `005` y la sanitización de `019`) y verificar que las suites de tests de ambas ramas sigan en verde.
