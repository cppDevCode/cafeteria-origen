# Tareas 002 — Sesión y Autenticación GraphQL (`Mutation.login`, `Mutation.logout`, `Query.yo`)

Cada tarea indica los archivos involucrados y el test automatizado exacto que verifica sus criterios de aceptación (`CA-1` a `CA-11`).

- [ ] **T-1: Definir `esquemaLogin`, constantes de validación y transformadores `mapearRolAGraphQL` / `aUsuarioGraphQL`**
  - **Archivos:** `src/graphql/resolvers/usuario.resolvers.ts`.
  - **Tests que la cubren (`tests/graphql/002-sesion-login-logout-yo.unit.test.ts`):**
    - `'CA-3: esquemaLogin recorta espacios en usuario, rechaza vacios y preserva espacios en contrasena'`
    - `'CA-4: esquemaLogin rechaza usuario mayor a 100 caracteres y contrasena mayor a 200 caracteres'`
    - `'CA-11: esquemaLogin no refleja payloads HTML ni scripts en mensajes de error'`
    - `'CA-1: aUsuarioGraphQL transforma id numerico a string, mapea los cuatro roles y omite datos sensibles'`

- [ ] **T-2: Implementar resolvers `Query.yo`, `Mutation.login` y `Mutation.logout` y registrarlos en `resolvers/index.ts`**
  - **Archivos:** `src/graphql/resolvers/usuario.resolvers.ts`, `src/graphql/resolvers/index.ts`.
  - **Tests que la cubren (`tests/graphql/002-sesion-login-logout-yo.resolver.test.ts`):**
    - `'CA-1: Mutation.login autentica credenciales validas en los cuatro roles devolviendo Usuario tipado'`
    - `'CA-2: Mutation.login devuelve UNAUTHENTICATED con el mismo mensaje generico ante usuario inexistente o contrasena erronea'`
    - `'CA-3: Mutation.login rechaza entradas vacias o de solo espacios con BAD_USER_INPUT antes de autenticar'`
    - `'CA-4: Mutation.login rechaza entradas que superan la longitud maxima con BAD_USER_INPUT'`
    - `'CA-5: Query.yo devuelve el usuario actual para sesion activa y CA-6 devuelve null para anonimo'`
    - `'CA-7: Mutation.logout devuelve true de forma idempotente con o sin sesion activa'`

- [ ] **T-3: Migrar `tests/auth.test.ts` a integración HTTP sobre `POST /graphql` verificando ciclo completo de cookie `sid`**
  - **Archivos:** `tests/graphql/002-sesion-login-logout-yo.http.test.ts`.
  - **Tests que la cubren (`tests/graphql/002-sesion-login-logout-yo.http.test.ts`):**
    - `'CA-1: POST /graphql login valido emite cookie sid con HttpOnly, SameSite=Lax y Secure en produccion'`
    - `'CA-2: POST /graphql login rechaza contrasena incorrecta y usuario inexistente sin emitir cookie sid'`
    - `'CA-5: POST /graphql Query.yo devuelve el usuario autenticado al enviar la cookie sid de login'`
    - `'CA-6: POST /graphql Query.yo devuelve null sin cookie o cuando la sesion vence por TTL o vida maxima'`
    - `'CA-7: POST /graphql Mutation.logout destruye la sesion en el servidor e invalida reutilizar la cookie sid'`
    - `'CA-8: POST /graphql Mutation.login regenera el identificador sid e invalida la sesion previa'`

- [ ] **T-4: Migrar `tests/seguridad-login.test.ts` a integración HTTP de seguridad sobre `POST /graphql`**
  - **Archivos:** `tests/graphql/002-seguridad-login.http.test.ts`.
  - **Tests que la cubren (`tests/graphql/002-seguridad-login.http.test.ts`):**
    - `'CA-2: los mensajes de login en GraphQL son genericos e identicos sin enumeracion de usuarios'`
    - `'CA-9: login en GraphQL bloquea bypass SQL OR 1=1 y no deja sesion abierta en Query.yo'`
    - `'CA-10: login en GraphQL bloquea payload admin con comentario SQL sin contrasena valida'`
    - `'CA-11: login en GraphQL nunca refleja etiquetas script en errors[].message'`

- [ ] **T-5: Verificación integral de calidad, seguridad y no regresión REST**
  - **Comandos:** `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad`, `npm run check:security`.

---

## Tabla de Equivalencias para Limpieza en Rama `020` (`feat/020-falla-32-tamano-y-limpieza-rest`)

| Test / Ruta REST del TP4 (conservada hasta rama `020`) | Cobertura equivalente migrada a `/graphql` en `002` |
|---|---|
| `tests/auth.test.ts` — `'el login con credenciales válidas devuelve la sesión'` | **CA-1** en `002-sesion-login-logout-yo.http.test.ts` |
| `tests/auth.test.ts` — `'GET /api/auth/yo devuelve el usuario de la sesión'` | **CA-5** en `002-sesion-login-logout-yo.http.test.ts` |
| `tests/auth.test.ts` — `'un password incorrecto es rechazado'` | **CA-2** en `002-sesion-login-logout-yo.http.test.ts` |
| `tests/auth.test.ts` — `'un usuario inexistente es rechazado'` | **CA-2** en `002-sesion-login-logout-yo.http.test.ts` |
| `tests/auth.test.ts` — `'sin sesión, /api/auth/yo responde 401'` | **CA-6** en `002-sesion-login-logout-yo.http.test.ts` (`yo` retorna `null` en GraphQL) |
| `tests/auth.test.ts` — `'el logout responde 200'` | **CA-7** en `002-sesion-login-logout-yo.http.test.ts` |
| `tests/seguridad-login.test.ts` — `'los mensajes de login son genéricos'` | **CA-2** en `002-seguridad-login.http.test.ts` |
| `tests/seguridad-login.test.ts` — `'el login NO acepta el bypass con payload SQL'` | **CA-9** en `002-seguridad-login.http.test.ts` |
| `tests/seguridad-login.test.ts` — `'el login NO acepta el payload que comenta la contraseña'` | **CA-10** en `002-seguridad-login.http.test.ts` |
| `src/routes/auth.routes.ts` (controles `AUTH-11` y `AUTH-12` de `check-security.ts`) | `destruirSesion` y mensaje genérico presentes en `src/graphql/resolvers/usuario.resolvers.ts` (**CA-2**, **CA-7**) |
