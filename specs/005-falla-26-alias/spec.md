# Especificación 005 — Falla #26: Abuso de Alias y Protección contra Fuerza Bruta por Intento en Login

## 1. Contexto y Objetivo

Esta especificación aborda la **Falla #26 — Abuso de alias** y la adaptación a GraphQL de la **Falla #12 del TP4 — Fuerza bruta en inicio de sesión (Ola 3)** sobre `POST /graphql`.

En una API REST tradicional, un middleware HTTP como `express-rate-limit` sobre `POST /api/auth/login` alcanza porque cada petición HTTP equivale a un único intento de autenticación. En GraphQL esa premisa se rompe: un atacante puede enviar en un solo `POST /graphql` decenas o cientos de invocaciones usando **alias** (`a1: login(...)`, `a2: login(...)`, ..., `a100: login(...)`) o amplificar consultas pesadas con alias anidados/fragmentos, eludiendo un limitador basado únicamente en cantidad de peticiones HTTP.

Sus objetivos son:

1. Implementar en `src/graphql/seguridad.ts` la regla de validación AST `limiteDeAlias(maxAlias = 5)` que rechaza antes de ejecutar resolvers cualquier operación GraphQL que contenga más de **5 alias** (contabilizando alias directos, anidados y expandidos a través de fragmentos inline o fragmentos nombrados `...Fragmento`), devolviendo `extensions.code: "BAD_USER_INPUT"` y el mensaje en castellano `"La operación supera el máximo permitido de 5 alias."`.
2. Implementar un limitador de intentos fallidos de inicio de sesión **a nivel de ejecución del resolver `Mutation.login`** (y nunca sólo por petición HTTP), contabilizando fallos tanto **por cuenta** (`MAX_INTENTOS_LOGIN_CUENTA = 5` en ventana de `15 minutos`) como **por dirección IP de origen** (`MAX_INTENTOS_LOGIN_IP = 10` en ventana de `15 minutos` para frenar ataques de *password spraying* rotando cuentas).
3. Cuando se alcanza cualquiera de ambos umbrales, rechazar inmediatamente nuevos intentos en `Mutation.login` antes de invocar `bcrypt.compare` / base de datos con `extensions.code: "TOO_MANY_REQUESTS"` y mensaje `"Demasiados intentos de inicio de sesión. Intentá nuevamente más tarde."`.
4. Reiniciar el contador de fallos de la cuenta cuando el usuario inicia sesión con éxito antes de quedar bloqueado, y liberar automáticamente los bloqueos al vencer la ventana temporal (`VENTANA_LOGIN_MS`).
5. Migrar a GraphQL la batería `tests/seguridad-fuerza-bruta.test.ts` conservando coexistencia con `src/routes/auth.routes.ts` hasta su retiro en `feat/020-falla-32-tamano-y-limpieza-rest`.

---

## 2. Referencia al Contrato SDL (`src/graphql/schema.graphql`)

No se agregan ni modifican tipos en `src/graphql/schema.graphql`. La regla AST `limiteDeAlias(5)` protege la totalidad de las operaciones `Query` y `Mutation` del esquema, y el control de fuerza bruta por intento se aplica sobre:

```graphql
type Mutation {
  login(usuario: String!, contrasena: String!): Usuario!
}
```

---

## 3. Criterios de Aceptación (Dado / Cuando / Entonces)

- **CA-1 (Rechazo AST de operaciones con más de 5 alias):**  
  **Dada** una consulta o mutación GraphQL que declara `6` o más alias (por ejemplo `a1: login(...)` hasta `a6: login(...)`, o `u1: yo` hasta `u6: yo`),  
  **Cuando** llega al servidor GraphQL,  
  **Entonces** la regla AST `limiteDeAlias(5)` rechaza el documento en fase de validación sin ejecutar ningún resolver ni consultar la base de datos, respondiendo `extensions.code: "BAD_USER_INPUT"` y `message: "La operación supera el máximo permitido de 5 alias."`.

- **CA-2 (Detección de alias ocultos dentro de fragmentos nombrados e inline):**  
  **Dada** una operación GraphQL que reparte alias dentro de `fragment` nombrados (`...IntentoLote`, incluso reutilizando el mismo fragmento varias veces) o fragmentos inline (`... on Mutation { ... }`) superando en total los `5` alias efectivos de la operación,  
  **Cuando** se valida el AST del documento,  
  **Entonces** `limiteDeAlias(5)` contabiliza los alias expandidos por cada spread y rechaza la operación con `extensions.code: "BAD_USER_INPUT"` y `message: "La operación supera el máximo permitido de 5 alias."`.

- **CA-3 (Operaciones legítimas con hasta 5 alias permitidas):**  
  **Dada** una operación GraphQL válida que utiliza entre `0` y `5` alias (por ejemplo `a1: yo ... a5: yo`),  
  **Cuando** se ejecuta sobre `POST /graphql`,  
  **Entonces** supera la validación AST sin errores y resuelve normalmente todos los campos solicitados.

- **CA-4 (Bloqueo por fuerza bruta sobre una cuenta tras 5 intentos fallidos — Falla #12 TP4):**  
  **Dado** un usuario registrado (o un nombre de cuenta objetivo),  
  **Cuando** acumula `5` intentos fallidos de `Mutation.login` dentro de la ventana de `15 minutos` (devolviendo cada uno `UNAUTHENTICATED`),  
  **Entonces** a partir del `6º` intento sobre esa misma cuenta (incluso si envía la contraseña correcta mientras dura el bloqueo o si proviene de otra IP) el resolver lo rechaza inmediatamente sin consultar PostgreSQL ni ejecutar `bcrypt.compare`, devolviendo `extensions.code: "TOO_MANY_REQUESTS"` y `message: "Demasiados intentos de inicio de sesión. Intentá nuevamente más tarde."`.

- **CA-5 (Contabilización por cada invocación del resolver `login` dentro de una misma petición con alias):**  
  **Dada** una petición `POST /graphql` que combina múltiples invocaciones con alias a `Mutation.login` dentro del tope permitido de `<= 5` alias (por ejemplo autenticando en `a1` una cuenta auxiliar válida del atacante y probando en `a2` una clave fallida contra `"admin"` dentro del mismo `POST`, repetido en peticiones sucesivas),  
  **Cuando** la cuenta `"admin"` acumula `5` ejecuciones fallidas del resolver,  
  **Entonces** cada alias ejecutado fue contabilizado individualmente por el resolver y el siguiente intento contra `"admin"` es bloqueado con `extensions.code: "TOO_MANY_REQUESTS"`.

- **CA-6 (Bloqueo por IP ante *password spraying* sobre múltiples cuentas):**  
  **Dada** una misma dirección IP cliente que realiza intentos fallidos de `Mutation.login` rotando nombres de usuario distintos para no alcanzar el límite individual de `5` por cuenta,  
  **Cuando** dicha IP acumula `10` intentos fallidos dentro de la ventana de `15 minutos`,  
  **Entonces** el `11º` intento desde esa IP es rechazado con `extensions.code: "TOO_MANY_REQUESTS"` y `message: "Demasiados intentos de inicio de sesión. Intentá nuevamente más tarde."`, mientras que un usuario legítimo en otra cuenta desde una IP no bloqueada puede iniciar sesión normalmente.

- **CA-7 (Reinicio de fallos de cuenta tras login exitoso previo al bloqueo y expiración de ventana):**  
  **Dada** una cuenta con menos de `5` intentos fallidos (por ejemplo `3` errores de tipeo),  
  **Cuando** el usuario ingresa su contraseña válida en el `4º` intento,  
  **Entonces** el login tiene éxito y reinicia a `0` el contador de fallos de esa cuenta; asimismo, si una cuenta o IP quedó bloqueada y transcurre completa la ventana `VENTANA_LOGIN_MS` (`15 minutos`), el bloqueo expira y permite autenticar nuevamente.

---

## 4. Contrato de Errores Esperados

| Escenario | `extensions.code` | Mensaje al cliente (castellano) |
|---|---|---|
| Operación GraphQL con más de `5` alias (directos o vía fragmentos) | `BAD_USER_INPUT` | `"La operación supera el máximo permitido de 5 alias."` |
| Cuenta con `>= 5` logins fallidos o IP con `>= 10` logins fallidos en 15 min | `TOO_MANY_REQUESTS` | `"Demasiados intentos de inicio de sesión. Intentá nuevamente más tarde."` |
| Intento fallido de login antes de alcanzar el umbral (`1..5`) | `UNAUTHENTICATED` | `"Usuario o contraseña incorrectos."` |
