# Plan Técnico 005 — Falla #26: Abuso de Alias y Protección contra Fuerza Bruta por Intento en Login

## 1. Decisiones de Arquitectura

### 1.1 Regla AST `limiteDeAlias(maxAlias = 5)` y Preservación de `extensions.code` (`src/graphql/seguridad.ts`)
- Se exportan desde `src/graphql/seguridad.ts`:
  - `MAX_ALIAS_POR_OPERACION = 5`
  - `MENSAJE_LIMITE_ALIAS = 'La operación supera el máximo permitido de 5 alias.'`
  - `limiteDeAlias(maxAlias = MAX_ALIAS_POR_OPERACION): ValidationRule`
- **Conteo completo resistente a evasión con fragmentos:**
  - En cada `OperationDefinition`, una función recursiva `contarAliasEnSeleccion(selectionSet, context, fragmentosEnCurso)` recorre:
    - `Kind.FIELD`: suma `1` si `nodo.alias` está definido y desciende a `nodo.selectionSet` si existe.
    - `Kind.INLINE_FRAGMENT`: desciende a `nodo.selectionSet`.
    - `Kind.FRAGMENT_SPREAD`: obtiene el `FragmentDefinitionNode` mediante `context.getFragment(nombre)` y, si no está en el conjunto `fragmentosEnCurso` de la pila actual (guardia contra fragmentos cíclicos malformados), suma los alias del fragmento por cada vez que se expande.
  - Si el total de alias de la operación supera `maxAlias`, reporta un `GraphQLError(MENSAJE_LIMITE_ALIAS, { nodes: [operacion], extensions: { code: 'BAD_USER_INPUT', codigoSeguridad: 'BAD_USER_INPUT' } })`.
- **Puente `codigoSeguridad` en `formatearErrorGraphQL`:**
  - Apollo Server 4 sobreescribe `extensions.code` con `'GRAPHQL_VALIDATION_FAILED'` en todos los errores emitidos desde `validationRules`, pero conserva las demás propiedades de `extensions`.
  - `formatearErrorGraphQL` lee `formattedError.extensions?.codigoSeguridad` cuando es un código válido de `CODIGOS_CONTROLADOS` y lo restituye en `extensions: { code }`. Este mecanismo queda además listo para las reglas AST de profundidad (Falla #27) y costo (Falla #28) del equipo.
- `crearServidorApollo` (`src/graphql/servidor.ts`) registra `validationRules: [limiteDeAlias(MAX_ALIAS_POR_OPERACION)]`.

### 1.2 Limitador por Intento de `Mutation.login` (`src/graphql/rate-limit.ts` + `usuario.resolvers.ts`)
- Se crea un módulo cohesivo `src/graphql/rate-limit.ts` (re-exportado también desde `src/graphql/seguridad.ts`) cuyo identificador contiene explícitamente `RateLimit` para mantener cubierto el control estático `AUTH-04` (`patron: /express-rate-limit|rateLimit|rate_limit/i` en `scripts/check-security.ts`) incluso cuando `src/routes/auth.routes.ts` se elimine en la rama `020`.
- Constantes exportadas:
  - `MAX_INTENTOS_LOGIN_CUENTA = 5`
  - `MAX_INTENTOS_LOGIN_IP = 10`
  - `VENTANA_LOGIN_MS = 15 * 60 * 1000`
  - `MENSAJE_DEMASIADOS_INTENTOS_LOGIN = 'Demasiados intentos de inicio de sesión. Intentá nuevamente más tarde.'`
- Estructuras en memoria y pureza temporal:
  - Dos mapas `intentosPorCuenta` (clave normalizada `usuario.trim().toLowerCase()`) e `intentosPorIp` (clave IP obtenida de `req.ip || req.socket?.remoteAddress`, **sin** leer directamente `X-Forwarded-For` crudo para impedir *spoofing* de cabecera).
  - Cada registro guarda `{ cantidad: number; venceEnMs: number }`. Si `ahoraMs >= registro.venceEnMs`, el registro caduca y se elimina automáticamente.
  - Funciones exportadas (aceptan `ahoraMs = Date.now()` opcional para pruebas determinísticas sin esperas reales):
    1. `obtenerIpCliente(req?: Request): string | null`
    2. `verificarRateLimitLogin(usuario: string, ip: string | null, ahoraMs?: number): void` — si la cuenta alcanzó `>= MAX_INTENTOS_LOGIN_CUENTA` o la IP alcanzó `>= MAX_INTENTOS_LOGIN_IP` dentro de su ventana activa, lanza `errorDemasiadasPeticiones(MENSAJE_DEMASIADOS_INTENTOS_LOGIN)` (`TOO_MANY_REQUESTS`).
    3. `registrarFalloRateLimitLogin(usuario: string, ip: string | null, ahoraMs?: number): void` — incrementa el contador vigente (o inicia uno nuevo con `venceEnMs = ahoraMs + VENTANA_LOGIN_MS`) para la cuenta y, si `ip` no es `null`, también para la IP.
    4. `limpiarFallosCuentaLogin(usuario: string): void` — borra el contador de fallos de la cuenta tras un login exitoso.
    5. `reiniciarRateLimitLogin(): void` — limpia ambos mapas para aislamiento entre tests.
- **Flujo en `Mutation.login` (`src/graphql/resolvers/usuario.resolvers.ts`):**
  1. `const { usuario, contrasena } = validarConZod(esquemaLogin, args);`
  2. `const ip = obtenerIpCliente(context.req);`
  3. `verificarRateLimitLogin(usuario, ip);` *(corta antes de tocar DB o `bcrypt.compare` si está bloqueado)*.
  4. `const autenticado = await usuariosService.autenticar(usuario, contrasena);`
  5. Si `!autenticado`: `registrarFalloRateLimitLogin(usuario, ip);` y lanza `errorNoAutenticado(MENSAJE_CREDENCIALES_INVALIDAS)`.
  6. Si autenticó: `limpiarFallosCuentaLogin(usuario);`, emite sesión `crearSesion` y devuelve `aUsuarioGraphQL(autenticado)`.

### 1.3 Coexistencia con suites existentes
- Con `MAX_INTENTOS_LOGIN_CUENTA = 5` y `MAX_INTENTOS_LOGIN_IP = 10`, las suites previas `002-sesion-login-logout-yo` (2 fallos por suite) y `002-seguridad-login` (5 fallos sobre 5 usuarios distintos desde `127.0.0.1`) permanecen muy por debajo de ambos umbrales sin requerir ninguna modificación sobre archivos de `tests/` existentes.
- `tests/seguridad-fuerza-bruta.test.ts` se conserva intacto para la ruta REST transitoria hasta la rama `020`, mientras que las nuevas suites `tests/graphql/005-falla-26-alias.*.test.ts` se ejecutan automáticamente en `npm test` y en `npm run test:seguridad` gracias a `vitest.seguridad.config.ts`.

---

## 2. Archivos a Crear o Modificar

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `src/graphql/rate-limit.ts` | Crear | Estado y funciones de rate limiting de login por cuenta (`5`) y por IP (`10`) con ventana deslizante/fija de `15 min`. |
| `src/graphql/seguridad.ts` | Modificar | Implementar regla AST `limiteDeAlias(5)`, puente `codigoSeguridad` en `formatearErrorGraphQL` y re-exportar helpers de `rate-limit.ts`. |
| `src/graphql/servidor.ts` | Modificar | Registrar `validationRules: [limiteDeAlias(MAX_ALIAS_POR_OPERACION)]` en `ApolloServer`. |
| `src/graphql/resolvers/usuario.resolvers.ts` | Modificar | Integrar `verificarRateLimitLogin`, `registrarFalloRateLimitLogin` y `limpiarFallosCuentaLogin` en `Mutation.login`. |
| `tests/graphql/005-falla-26-alias.unit.test.ts` | Crear | Tests unitarios puros de `limiteDeAlias` sobre AST y de las ventanas/umbrales por cuenta e IP de `rate-limit.ts`. |
| `tests/graphql/005-falla-26-alias.resolver.test.ts` | Crear | Tests con `executeOperation` verificando rechazo de `> 5` alias (directos y en fragmentos) y bloqueo `TOO_MANY_REQUESTS` por intento en `Mutation.login`. |
| `tests/graphql/005-falla-26-alias.http.test.ts` | Crear | Integración HTTP migrando `tests/seguridad-fuerza-bruta.test.ts` a `POST /graphql` más pruebas de alias combinados en un solo `POST` y *password spraying* por IP. |

---

## 3. Controles de Seguridad Verificados

| Riesgo / Falla | Mitigación en `005` | Verificación |
|---|---|---|
| **Falla #26 — Abuso de alias en GraphQL** | `limiteDeAlias(5)` en validación AST previa a ejecución, incluyendo expansión de fragmentos inline y nombrados. | `CA-1`, `CA-2`, `CA-3` en `npm test` y `npm run test:seguridad`. |
| **Falla #12 TP4 + #26 — Evasión de fuerza bruta en `login`** | Conteo por cada ejecución del resolver `Mutation.login` (tope `5` por cuenta y `10` por IP), cortando antes de `bcrypt.compare`. | `CA-4`, `CA-5`, `CA-6`, `CA-7` + control estático `AUTH-04` en `npm run check:security`. |
| **Spoofing de IP vía `X-Forwarded-For`** | `obtenerIpCliente` usa `req.ip` / socket de Express sin confiar en cabeceras `X-Forwarded-For` no validadas por un proxy de confianza. | `005-falla-26-alias.unit.test.ts` y `005-falla-26-alias.http.test.ts`. |
