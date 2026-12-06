# Plan Técnico 002 — Sesión y Autenticación GraphQL (`Mutation.login`, `Mutation.logout`, `Query.yo`)

## 1. Decisiones de Arquitectura

### 1.1 Resolver delgado en `src/graphql/resolvers/usuario.resolvers.ts`
- Se crea `src/graphql/resolvers/usuario.resolvers.ts` tipado estrictamente con `Resolvers<ContextoGraphQL>` (generado en `src/graphql/generated/types.ts`, cero `any`).
- Concentra la totalidad de las operaciones de sesión y perfil propio del usuario:
  1. `Query.yo`: traslada la resolución que vivía provisoriamente en `resolvers/index.ts`, delegando en la función pura `aUsuarioGraphQL(context.usuario)` si existe sesión activa o retornando `null`.
  2. `Mutation.login`:
     - Valida `{ usuario, contrasena }` con `validarConZod(esquemaLogin, args)`.
     - Delega la verificación de credenciales en `autenticar(usuario, contrasena)` de `src/services/usuarios.service.ts` (consulta parametrizada `$1` + `bcrypt.compare`).
     - Si `autenticar` retorna `null`, lanza `errorNoAutenticado(MENSAJE_CREDENCIALES_INVALIDAS)` (`extensions.code: "UNAUTHENTICATED"`, mensaje `"Usuario o contraseña incorrectos."`).
     - Si `context.req && context.res` están presentes (petición HTTP real), invoca `crearSesion(context.req, context.res, { id, username, rol, nombre })` de `src/middleware/sesion.ts`, que destruye cualquier sesión previa en la petición (anti-fijación) y emite la cookie `sid`.
     - Retorna `aUsuarioGraphQL(usuarioAutenticado)`.
  3. `Mutation.logout`:
     - Si `context.req` está presente, invoca `destruirSesion(context.req)` para borrar la sesión del almacén en memoria del servidor (`sesiones`).
     - Si `context.res` está presente, limpia la cookie `sid` con los mismos atributos de seguridad (`path: '/'`, `httpOnly: true`, `secure: process.env.NODE_ENV === 'production'`, `sameSite: 'lax'`).
     - Retorna `true`.

### 1.2 Esquema Zod `esquemaLogin` y Constantes Exportadas
- Constantes exportadas desde `usuario.resolvers.ts`:
  - `LONGITUD_MAX_USUARIO_LOGIN = 100`
  - `LONGITUD_MAX_CONTRASENA_LOGIN = 200`
  - `MENSAJE_CAMPOS_REQUERIDOS_LOGIN = 'Debés ingresar usuario y contraseña.'`
  - `MENSAJE_USUARIO_LARGO_LOGIN = 'El usuario no puede superar los 100 caracteres.'`
  - `MENSAJE_CONTRASENA_LARGA_LOGIN = 'La contraseña no puede superar los 200 caracteres.'`
  - `MENSAJE_CREDENCIALES_INVALIDAS = 'Usuario o contraseña incorrectos.'`
- Diseño del esquema:
  - `usuario`: `z.string(...).trim().min(1, MENSAJE_CAMPOS_REQUERIDOS_LOGIN).max(LONGITUD_MAX_USUARIO_LOGIN, MENSAJE_USUARIO_LARGO_LOGIN)`.
  - `contrasena`: `z.string(...).min(1, MENSAJE_CAMPOS_REQUERIDOS_LOGIN).max(LONGITUD_MAX_CONTRASENA_LOGIN, MENSAJE_CONTRASENA_LARGA_LOGIN)` (**sin `.trim()`**, preservando contraseñas que contengan espacios).

### 1.3 Integración en `src/graphql/resolvers/index.ts` y Coordinación Git
- `src/graphql/resolvers/index.ts` importa `usuarioResolvers` y `mapearRolAGraphQL` desde `./usuario.resolvers` (re-exportando `mapearRolAGraphQL` para mantener compatibilidad con cualquier otro módulo que lo utilice) y ensambla `Query: { ...usuarioResolvers.Query }` y `Mutation: { ...usuarioResolvers.Mutation }`.
- **Nota de coordinación Git (Ola 2):** Otras ramas en paralelo de la Ola 2 (`008`, `010`, `015`, `016`, `017`) también agregan entradas en `src/graphql/resolvers/index.ts`. Antes de fusionar el PR contra `develop`, se realiza `rebase` manteniendo el registro declarativo de cada resolver de dominio.
- No se modifican `src/graphql/schema.graphql`, `src/middleware/sesion.ts`, `src/services/usuarios.service.ts` ni `src/routes/auth.routes.ts`.

---

## 2. Archivos a Crear o Modificar

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `src/graphql/resolvers/usuario.resolvers.ts` | Crear | Exportar constantes, `mapearRolAGraphQL`, `aUsuarioGraphQL`, `esquemaLogin` y `usuarioResolvers` (`Query.yo`, `Mutation.login`, `Mutation.logout`). |
| `src/graphql/resolvers/index.ts` | Modificar | Delegar `Query.yo`, `Mutation.login` y `Mutation.logout` en `usuarioResolvers` y re-exportar `mapearRolAGraphQL`. |
| `tests/graphql/002-sesion-login-logout-yo.unit.test.ts` | Crear | Pruebas unitarias de `esquemaLogin` (bordes, trim en usuario, no-trim en contraseña, no-XSS) y `aUsuarioGraphQL`. |
| `tests/graphql/002-sesion-login-logout-yo.resolver.test.ts` | Crear | Pruebas de resolvers con `server.executeOperation` cubriendo `login`, `logout` y `yo` en contextos anónimo y de los 4 roles. |
| `tests/graphql/002-sesion-login-logout-yo.http.test.ts` | Crear | Integración HTTP sobre `POST /graphql` migrando `tests/auth.test.ts` más banderas de cookie `sid`, regeneración anti-fijación, expiración TTL/vida máxima e invalidación real en logout. |
| `tests/graphql/002-seguridad-login.http.test.ts` | Crear | Migración a `POST /graphql` de `tests/seguridad-login.test.ts` (mensajes genéricos anti-enumeración, SQLi `' OR 1=1 --`, `admin'--` y ausencia de XSS reflejado). |

---

## 3. Controles de Seguridad Verificados

| Riesgo / Falla TP4 | Mitigación en `002` | Control en `scripts/check-security.ts` |
|---|---|---|
| **Falla #1 — Inyección SQL en login** | `usuarios.autenticar` ejecuta `SELECT * FROM usuarios WHERE username = $1`. | `SQLI-01`, `SQLI-02` |
| **Falla #5 — XSS reflejado en errores** | Mensajes estáticos en castellano en `esquemaLogin` y `MENSAJE_CREDENCIALES_INVALIDAS`; nunca interpolan `usuario`. | `XSS-02` |
| **Falla #8 — CSRF en sesión** | Cookie `sid` con `sameSite: 'lax'` + `csrfPrevention: true` de Apollo Server en `POST /graphql`. | `CSRF-02` |
| **Falla #11 — Hashing de contraseñas** | Comparación exclusiva con `bcrypt.compare` (`SALT_ROUNDS = 12`); `password` excluido del tipo SDL `Usuario`. | `AUTH-01`, `AUTH-03` |
| **Fallas #13, #14 y #15 — Cookie, TTL y fijación** | `crearSesion` destruye sesión previa, genera 32 bytes aleatorios con `crypto.randomBytes`, aplica `httpOnly`, `secure` condicional y TTL/vida máxima. | `AUTH-05` a `AUTH-10` |
| **Falla #16 — Logout incompleto** | `Mutation.logout` invoca `destruirSesion(context.req)` además de `res.clearCookie('sid', ...)`. | `AUTH-11` *(listo también en `src/graphql/` para la rama `020`)* |
| **Falla #17 — Enumeración de usuarios** | Mismo código `UNAUTHENTICATED` y mensaje `"Usuario o contraseña incorrectos."` (compatible con el patrón de `AUTH-12`). | `AUTH-12` |
