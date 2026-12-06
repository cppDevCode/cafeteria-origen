# Especificación 002 — Sesión y Autenticación GraphQL (`Mutation.login`, `Mutation.logout`, `Query.yo`)

## 1. Contexto y Objetivo

Esta especificación define la **Funcionalidad 8 — Sesión (Ola 2)** de **Cafetería Origen** sobre `POST /graphql`, reutilizando sin duplicar lógica el servicio de usuarios (`src/services/usuarios.service.ts`) y el gestor seguro de sesiones con cookie del TP4 (`src/middleware/sesion.ts`).

Sus objetivos son:

1. Exponer `Mutation.login(usuario, contrasena)` validando formato de entrada con `zod`, autenticando contra hash `bcryptjs` mediante consultas SQL parametrizadas (**Fallas #1 y #11 del TP4**), emitiendo la cookie `sid` (`HttpOnly`, `SameSite=lax`, `Secure` en producción, ID aleatorio de 32 bytes y regeneración previa anti-fijación, **Fallas #8, #13, #14 y #15 del TP4**) y devolviendo el `Usuario` autenticado sin exponer jamás el hash de contraseña.
2. Garantizar que el fallo de credenciales en `Mutation.login` devuelva exactamente el mismo código `UNAUTHENTICATED` y el mismo mensaje genérico en castellano (`"Usuario o contraseña incorrectos."`) tanto si el usuario no existe como si la contraseña no coincide (**Falla #17 del TP4** — prevención de enumeración de cuentas).
3. Exponer `Mutation.logout` invalidando la sesión en el almacén del servidor (`destruirSesion`, **Falla #16 del TP4**), limpiando la cookie `sid` en la respuesta HTTP y retornando `true`.
4. Consolidar `Query.yo` en `src/graphql/resolvers/usuario.resolvers.ts`, devolviendo el `Usuario` de la sesión activa o `null` cuando no hay cookie `sid`, fue cerrada con `logout`, o venció por inactividad (`TTL_SESION_MS`) o vida máxima (`MAX_VIDA_MS`).
5. Migrar a GraphQL la cobertura funcional de `tests/auth.test.ts` y la batería de seguridad de login `tests/seguridad-login.test.ts`, manteniendo coexistencia completa con `src/routes/auth.routes.ts` hasta su retiro programado en `feat/020-falla-32-tamano-y-limpieza-rest`.

> **Alcance respecto de Fuerza Bruta y Alias:** El límite de intentos de login contabilizado por invocación del resolver junto con el tope AST de alias se especifican e implementan en la rama dedicada `feat/005-falla-26-alias` (Ola 3).

---

## 2. Referencia al Contrato SDL (`src/graphql/schema.graphql`)

El contrato SDL de sesión y usuario **ya fue declarado** en `src/graphql/schema.graphql` en la unidad `001-endpoint-unico-graphql`. **Esta especificación lo cita como referencia y NO requiere modificar `schema.graphql`:**

```graphql
enum Rol {
  ADMIN
  BARISTA
  MOZO
  CLIENTE
}

type Usuario {
  id: ID!
  usuario: String!
  rol: Rol!
}

type Query {
  yo: Usuario
}

type Mutation {
  login(usuario: String!, contrasena: String!): Usuario!
  logout: Boolean!
}
```

### Traducción de campos respecto del modelo de dominio (`Usuario` / `UsuarioSesion`)

| Campo en DB / Sesión (`src/tipos.ts`) | Campo GraphQL (`Usuario`) | Transformación |
|---|---|---|
| `id` (`number`) | `id` (`ID!`) | `String(u.id)` |
| `username` (`string`) | `usuario` (`String!`) | `u.username` |
| `rol` (`'admin' \| 'barista' \| 'mozo' \| 'cliente'`) | `rol` (`Rol!`) | `'ADMIN' \| 'BARISTA' \| 'MOZO' \| 'CLIENTE'` (`mapearRolAGraphQL`) |
| `password` (`string`, hash bcrypt) | *(No expuesto en SDL)* | Nunca viaja en la sesión ni en respuestas GraphQL |

---

## 3. Coexistencia con REST durante las Olas 2 y 3

- `src/routes/auth.routes.ts`, `tests/auth.test.ts` y `tests/seguridad-login.test.ts` **no se eliminan ni modifican** en esta rama porque:
  1. `tests/helpers.ts` (`login()`) es utilizado aún por las suites heredadas hasta completar su migración en la rama `020`.
  2. `scripts/check-security.ts` inspecciona actualmente `src/routes/auth.routes.ts` en los controles estáticos `AUTH-11` (*"El logout invalida la sesión en el servidor"*) y `AUTH-12` (*"Los mensajes de login son genéricos"*).
- La equivalencia completa para el retiro seguro en `feat/020-falla-32-tamano-y-limpieza-rest` queda documentada en `tasks.md`.

---

## 4. Criterios de Aceptación (Dado / Cuando / Entonces)

- **CA-1 (Login válido emite cookie `sid` segura y devuelve `Usuario`):**  
  **Dado** un usuario registrado en la tabla `usuarios` con contraseña hasheada con `bcryptjs` (para cualquiera de los roles `admin`, `barista`, `mozo` o `cliente`),  
  **Cuando** envía `mutation Login($usuario: String!, $contrasena: String!) { login(usuario: $usuario, contrasena: $contrasena) { id usuario rol } }` sobre `POST /graphql` con credenciales válidas,  
  **Entonces** responde HTTP `200` sin `errors`, retorna `{ id, usuario, rol }` con el rol en mayúsculas del enum `Rol`, registra la sesión en `sesiones` y envía la cabecera `Set-Cookie` con `sid=<64-hex>`, `HttpOnly`, `SameSite=Lax`, `Path=/` (y `Secure` cuando `NODE_ENV === "production"`).

- **CA-2 (Mensaje genérico idéntico sin enumeración de usuarios — Falla #17 TP4):**  
  **Dado** un usuario existente con contraseña conocida y otro nombre de usuario inexistente en la base,  
  **Cuando** un cliente ejecuta `Mutation.login` primero con el usuario inexistente y luego con el usuario existente pero contraseña errónea,  
  **Entonces** ambos intentos fallan con `extensions.code: "UNAUTHENTICATED"` y exactamente el mismo `message`: `"Usuario o contraseña incorrectos."`, sin crear sesión ni emitir cookie `sid`.

- **CA-3 (Validación Zod de campos vacíos o de solo espacios en `usuario`):**  
  **Dado** cualquier cliente,  
  **Cuando** ejecuta `Mutation.login` con `usuario: ""`, `usuario: "   "` o `contrasena: ""`,  
  **Entonces** `validarConZod` rechaza la entrada antes de consultar la base de datos con `extensions.code: "BAD_USER_INPUT"` y mensaje `"Debés ingresar usuario y contraseña."`.  
  *(Nota: `usuario` aplica `.trim()`, mientras que `contrasena` **no** aplica `.trim()` para respetar espacios significativos en contraseñas válidas).*

- **CA-4 (Límites de longitud máxima en `usuario` y `contrasena`):**  
  **Dado** cualquier cliente,  
  **Cuando** ejecuta `Mutation.login` con `usuario` mayor a `100` caracteres o `contrasena` mayor a `200` caracteres,  
  **Entonces** `validarConZod` rechaza la operación con `extensions.code: "BAD_USER_INPUT"` y mensaje en castellano (`"El usuario no puede superar los 100 caracteres."` o `"La contraseña no puede superar los 200 caracteres."`), previniendo sobrecarga de hashing en `bcryptjs`.

- **CA-5 (`Query.yo` con sesión activa devuelve el usuario autenticado):**  
  **Dado** un cliente que inició sesión mediante `Mutation.login` y conserva la cookie `sid` vigente,  
  **Cuando** ejecuta `query ConsultarYo { yo { id usuario rol } }` sobre `POST /graphql`,  
  **Entonces** responde HTTP `200` devolviendo los datos exactos del usuario autenticado y renovando el vencimiento por inactividad de la sesión.

- **CA-6 (`Query.yo` sin sesión o con sesión expirada devuelve `null`):**  
  **Dado** un cliente sin cookie `sid`, con un `sid` inexistente, o cuya sesión superó `TTL_SESION_MS` (inactividad) o `MAX_VIDA_MS` (vida máxima absoluta),  
  **Cuando** ejecuta `Query.yo`,  
  **Entonces** responde HTTP `200` sin `errors` y con `data: { yo: null }` (a diferencia del antiguo `401` de REST), eliminando del servidor la sesión vencida.

- **CA-7 (`Mutation.logout` invalida la sesión en el servidor y limpia la cookie — Falla #16 TP4):**  
  **Dada** una sesión activa con cookie `sid`,  
  **Cuando** el cliente ejecuta `mutation CerrarSesion { logout }` sobre `POST /graphql`,  
  **Entonces** devuelve `data: { logout: true }`, borra la entrada del `Map` `sesiones` en el servidor (`destruirSesion`), instruye al navegador limpiar la cookie `sid` en `Set-Cookie`, e incluso si un atacante reenvía manualmente la antigua cookie `sid` capturada, una consulta posterior a `Query.yo` devuelve `null`. Si `logout` se invoca sin sesión previa, responde igualmente `true` de forma idempotente.

- **CA-8 (Regeneración del identificador `sid` al iniciar sesión — Prevención de fijación de sesión, Falla #15 TP4):**  
  **Dada** una petición de `Mutation.login` que ya trae una cookie `sid` previa activa en el servidor,  
  **Cuando** el login se completa con credenciales válidas,  
  **Entonces** `crearSesion` destruye el `sid` anterior en `sesiones` y emite un nuevo `sid` distinto en `Set-Cookie`, quedando inválido el identificador viejo.

- **CA-9 (Neutralización de bypass por Inyección SQL `' OR 1=1 --` — Falla #1 TP4):**  
  **Dado** el catálogo de usuarios cargados en la base,  
  **Cuando** un cliente envía `Mutation.login` con `usuario: "' OR 1=1 --"` y cualquier contraseña,  
  **Entonces** la consulta parametrizada trata el payload como texto literal, rechaza el login con `extensions.code: "UNAUTHENTICATED"`, no emite cookie `sid` y una consulta subsiguiente a `Query.yo` con el mismo agente HTTP devuelve `null`.

- **CA-10 (Neutralización de comentario SQL `admin'--` — Falla #1 TP4):**  
  **Dado** un usuario `admin` registrado en la base,  
  **Cuando** un cliente envía `Mutation.login` con `usuario: "admin'--"` y una contraseña cualquiera,  
  **Entonces** rechaza la operación con `extensions.code: "UNAUTHENTICATED"` y mensaje `"Usuario o contraseña incorrectos."`.

- **CA-11 (No reflexión de HTML/XSS en errores de login — Falla #5 TP4):**  
  **Dado** un payload con etiquetas como `usuario: "<script>alert(1)</script>"`,  
  **Cuando** `Mutation.login` falla por validación o por credenciales inválidas,  
  **Entonces** `errors[].message` contiene únicamente el mensaje estático en castellano y jamás incluye `<script>` ni el valor enviado por el cliente.

---

## 5. Contrato de Errores Esperados

| Escenario | `extensions.code` | Mensaje al cliente (castellano) |
|---|---|---|
| `usuario` vacío / solo espacios o `contrasena` vacía | `BAD_USER_INPUT` | `"Debés ingresar usuario y contraseña."` |
| `usuario` supera `100` caracteres (tras `trim`) | `BAD_USER_INPUT` | `"El usuario no puede superar los 100 caracteres."` |
| `contrasena` supera `200` caracteres | `BAD_USER_INPUT` | `"La contraseña no puede superar los 200 caracteres."` |
| Usuario inexistente o contraseña incorrecta (incluye payloads SQLi) | `UNAUTHENTICATED` | `"Usuario o contraseña incorrectos."` |
| `Query.yo` sin sesión o con sesión expirada/cerrada | *(Sin error — HTTP 200)* | Devuelve `data: { yo: null }` |
| Excepción inesperada de base de datos o infraestructura | `INTERNAL_SERVER_ERROR` | `"Ocurrió un error interno."` *(enmascarado por `formatearErrorGraphQL`)* |
