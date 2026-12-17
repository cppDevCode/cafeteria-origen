# Seguridad en GraphQL — Análisis, Correcciones y Reflexión (Fallas #25 a #32)

> Documento complementario de [`VULNERABILIDADES.md`](VULNERABILIDADES.md) (TP4 — Fallas #1 a #24) para las **8 fallas propias de GraphQL (#25 a #32)** en **Cafetería Origen** sobre `POST /graphql`.
>
> Toda observación manual se realizó exclusivamente contra la instalación local (`localhost`). Ninguna prueba automatizada implementa ataques contra sistemas externos.

## Índice de Fallas GraphQL

| # | Falla | Rama / Responsable | Estado |
|---|---|---|---|
| **#25** | Introspección y exploradores interactivos abiertos en producción | `feat/004-falla-25-introspeccion` — Alejandro Lucas Baldres | Documentada en este archivo |
| **#26** | Abuso de alias y fuerza bruta por intento en `Mutation.login` (junto con Falla #12 TP4) | `feat/005-falla-26-alias` — Alejandro Lucas Baldres | Documentada en este archivo |
| **#27** | Consultas profundas / cíclicas sin límite de profundidad | `feat/012-falla-27-profundidad` — Marianela Belardinelli | *(Reservado para `docs/023-cierre-belardinelli`)* |
| **#28** | Consultas costosas sin límite de complejidad ni paginación acotada | `feat/013-falla-28-costo` — Marianela Belardinelli | *(Reservado para `docs/023-cierre-belardinelli`)* |
| **#29** | Batching HTTP sin límite y prevención CSRF en GraphQL (junto con Falla #8 TP4) | `feat/006-falla-29-batching-csrf` — Alejandro Lucas Baldres | Documentada en este archivo |
| **#30** | Autorización por campo ausente en relaciones sensibles (`Mesa.pedidos`) | `feat/018-falla-30-auth-campo` — Julieta Dabús | *(Reservado para `docs/024-cierre-dabus`)* |
| **#31** | Sugerencias automáticas del esquema (`Did you mean ...`) en producción | `feat/019-falla-31-sugerencias` — Julieta Dabús | *(Reservado para `docs/024-cierre-dabus`)* |
| **#32** | Documentos GraphQL sobredimensionados (> 100 KB) y limpieza de rutas REST | `feat/020-falla-32-tamano-y-limpieza-rest` — Julieta Dabús | *(Reservado para `docs/024-cierre-dabus`)* |

---

## Falla #25 — Introspección y Exploradores Interactivos Abiertos en Producción

- **Qué es y qué ataque habilita:**
  En GraphQL, el sistema de introspección (`__schema` y `__type`) junto con las interfaces web interactivas incluidas por defecto en muchos servidores (Apollo Sandbox / Landing Page o GraphQL Playground) exponen de manera automática el contrato completo de la API: todos los tipos, argumentos, campos relacionales y operaciones privilegiadas (`usuarios`, `cambiarRol`, `reportePorOrigen`, `probarConexion`). Cuando `NODE_ENV=production` deja la introspección o el explorador HTML habilitados, cualquier atacante anónimo puede descargar el mapa íntegro de la superficie de ataque en una sola consulta sin adivinar rutas, y además recibir mensajes por defecto en inglés que revelan la tecnología subyacente (`"Apollo Server"`).
- **Cómo se observó manualmente en `localhost`:**
  1. Con el servidor levantado localmente sin desactivar la introspección ni la Landing Page, al enviar mediante `POST /graphql` (`Content-Type: application/json`) la consulta:
     ```graphql
     query {
       __schema {
         queryType { name fields { name } }
         mutationType { name fields { name } }
       }
     }
     ```
     o `query { __type(name: "Mutation") { fields { name } } }`, el servidor devolvía HTTP `200` con el listado completo de queries, mutaciones administrativas y tipos internos del dominio.
  2. Al abrir `http://localhost:8080/graphql` desde el navegador enviando `Accept: text/html`, Apollo Server entregaba la página HTML interactiva de exploración lista para inspeccionar el esquema.
  3. Aun cuando se deshabilitaba `introspection` de manera aislada, el mensaje de error nativo de Apollo Server salía en inglés mencionando `"Apollo Server"` e instrucciones internas de configuración (`pass introspection: true...`).
- **Cómo se corrigió:**
  - En `src/graphql/seguridad.ts` se definió la función pura `esEntornoProduccion(entorno?: string)` (`(entorno ?? process.env.NODE_ENV) === 'production'`) y la constante `MENSAJE_INTROSPECCION_DESHABILITADA = 'La introspección del esquema está deshabilitada en producción.'`.
  - En `src/graphql/servidor.ts`, `crearServidorApollo` configura explícitamente `introspection: !enProduccion` y registra `plugins: enProduccion ? [ApolloServerPluginLandingPageDisabled()] : []` (importado de `@apollo/server/plugin/disabled`). Así se bloquean `__schema` y `__type` (directos o con alias, para cualquier rol incluido `ADMIN`) y se suprime por completo cualquier HTML de Apollo Sandbox o Playground en `GET /graphql`.
  - En `crearMiddlewareGraphQL()` (`src/graphql/servidor.ts`), en lugar de un único singleton compartido entre entornos, se mantienen instancias perezosas aisladas (`promesaMiddlewareProduccion`, `promesaMiddlewareTest`, `promesaMiddlewareDesarrollo`), garantizando que una instancia de test/desarrollo jamás filtre configuración permisiva si el entorno activo es producción.
  - En `formatearErrorGraphQL` (`src/graphql/seguridad.ts`), cuando `formattedError.extensions?.validationErrorCode === 'INTROSPECTION_DISABLED'`, se reemplaza el mensaje en inglés por `MENSAJE_INTROSPECCION_DESHABILITADA` con `extensions: { code: 'GRAPHQL_VALIDATION_FAILED' }`, eliminando `stacktrace` y referencias a Apollo Server, mientras se conserva operativo el metacampo estándar `__typename` requerido por clientes en producción y se mantiene la introspección habilitada en `development` y `test`.
  - Además se creó `vitest.seguridad.config.ts` integrado en `npm run test:seguridad` para ejecutar automáticamente todas las suites `*seguridad*.test.ts` y `*falla-*.test.ts` de `tests/graphql/`.
- **Qué test la cubre:**
  - `tests/graphql/004-falla-25-introspeccion.unit.test.ts`:
    - `it('CA-1: esEntornoProduccion identifica estrictamente production frente a development, test o indefinido')`
    - `it('CA-1: formatearErrorGraphQL traduce INTROSPECTION_DISABLED al castellano sin filtrar Apollo Server ni stacktrace')`
  - `tests/graphql/004-falla-25-introspeccion.resolver.test.ts`:
    - `it('CA-1: executeOperation en production rechaza __schema directo o con alias con GRAPHQL_VALIDATION_FAILED')`
    - `it('CA-2: executeOperation en production rechaza __type con GRAPHQL_VALIDATION_FAILED')`
    - `it('CA-4: executeOperation en production permite consultas de negocio y metacampo __typename')`
    - `it('CA-5: executeOperation en development y test permite introspeccion de __schema y __type')`
  - `tests/graphql/004-falla-25-introspeccion.http.test.ts`:
    - `it('CA-1: POST /graphql en production bloquea __schema incluso para sesion ADMIN y sin filtrar motor en ingles')`
    - `it('CA-2: POST /graphql en production bloquea __type sobre tipos sensibles como Mutation y Usuario')`
    - `it('CA-3: GET /graphql con Accept text/html en production no entrega Apollo Sandbox ni Playground HTML')`
    - `it('CA-4: POST /graphql en production resuelve operaciones normales con __typename')`
    - `it('CA-5: POST /graphql en test y development permite consultar __schema y __type')`
- **Reflexión para un proyecto real en producción:**
  Deshabilitar la introspección y la Landing Page es un piso necesario pero no suficiente como única barrera (*security by obscurity*): si un frontend público consume la API, los nombres de operaciones y tipos viajan en su bundle JS y pueden reconstruirse parcialmente. En un proyecto real en producción se complementa con **Persisted Queries / Safelisting** (el servidor en producción sólo acepta hashes SHA-256 de operaciones preaprobadas en CI/CD y rechaza queries arbitrarias), un **Schema Registry privado** (Apollo GraphOS / Hive) accesible únicamente para el equipo en entornos internos, reglas en **WAF/API Gateway** y alertas de observabilidad APM ante intentos repetidos de `__schema` o `__type`.

---

## Falla #26 — Abuso de Alias y Protección contra Fuerza Bruta por Intento en `Mutation.login` (junto con Falla #12 TP4)

- **Qué es y qué ataque habilita:**
  En una API REST clásica, un limitador HTTP por ruta como `express-rate-limit` sobre `POST /api/auth/login` asume una correspondencia `1 petición HTTP = 1 intento de login`. En GraphQL esa suposición es falsa: un atacante puede enviar una única petición `POST /graphql` con decenas o cientos de **alias** dentro de la misma operación (`a1: login(...)`, `a2: login(...)`, ..., `a100: login(...)`), o esconderlos dentro de fragmentos nombrados reutilizados (`...BloqueLogin`) y fragmentos inline (`... on Mutation`), ejecutando múltiples pruebas de contraseña o de campos costosos en un solo request HTTP y burlando el rate limit por petición. A la inversa, también puede realizar *password spraying* desde la misma IP rotando cuentas distintas o falsificando `X-Forwarded-For` si el servidor confía en esa cabecera sin validación.
- **Cómo se observó manualmente en `localhost`:**
  1. Antes de aplicar la regla AST de límite de alias y el contador por intento en el resolver, una única petición `POST /graphql` enviada manualmente contra `localhost` con 6 o más alias sobre `yo` o `login` (`a1: ...` a `a6: ...`, o repartidos en `fragment ... on Mutation`) superaba la fase de validación y ejecutaba todos los campos en el mismo ciclo HTTP.
  2. Si el límite de tasa sólo se hubiera aplicado a nivel middleware HTTP, un atacante habría podido multiplicar intentos en un solo `POST` hasta el máximo permitido o agotar CPU mediante `bcrypt.compare` repetido.
- **Cómo se corrigió:**
  - **Regla AST `limiteDeAlias(MAX_ALIAS_POR_OPERACION)` (`src/graphql/seguridad.ts`):** fijada en `MAX_ALIAS_POR_OPERACION = 5` y registrada en `validationRules` de `crearServidorApollo` (`src/graphql/servidor.ts`). La función recursiva `contarAliasEnSeleccion` inspecciona selecciones directas, campos anidados, fragmentos inline (`Kind.INLINE_FRAGMENT`) y fragmentos nombrados (`Kind.FRAGMENT_SPREAD`), contabilizando incluso spreads repetidos del mismo fragmento y usando un `ReadonlySet<string>` inmutable por rama para evitar bucles infinitos ante fragmentos cíclicos. Cuando la operación supera 5 alias, rechaza el documento en validación antes de ejecutar resolvers o tocar PostgreSQL con `MENSAJE_LIMITE_ALIAS` (`"La operación supera el máximo permitido de 5 alias."`) y un puente `extensions: { code: 'BAD_USER_INPUT', codigoSeguridad: 'BAD_USER_INPUT' }` que `formatearErrorGraphQL` restituye limpiamente porque Apollo Server 4 pisa `extensions.code` a `GRAPHQL_VALIDATION_FAILED` en `validationRules`.
  - **Rate limit por intento dentro del resolver `Mutation.login` (`src/graphql/rate-limit.ts` y `src/graphql/resolvers/usuario.resolvers.ts`):**
    - `verificarRateLimitLogin(usuario, ip)` se ejecuta **por cada invocación del resolver** (inclusive entre alias permitidos dentro de una misma operación) y **antes** de consultar PostgreSQL o ejecutar `bcrypt.compare`.
    - Aplica dos umbrales independientes con ventana deslizante fija de `15 minutos` (`VENTANA_LOGIN_MS = 15 * 60 * 1000`): **`5` intentos fallidos por cuenta** (`MAX_INTENTOS_LOGIN_CUENTA = 5`, normalizada con `trim().toLowerCase()`) y **`10` intentos fallidos por IP** (`MAX_INTENTOS_LOGIN_IP = 10`) para frenar *password spraying*.
    - `obtenerIpCliente(req)` lee únicamente `req.ip` o `req.socket?.remoteAddress`, ignorando cabeceras `X-Forwarded-For` crudas falsificables por el atacante.
    - Al superar cualquiera de los dos topes, lanza `errorDemasiadasPeticiones(MENSAJE_DEMASIADOS_INTENTOS_LOGIN)` (`extensions.code: "TOO_MANY_REQUESTS"`). Un login exitoso previo al bloqueo ejecuta `limpiarFallosCuentaLogin(usuario)`.
- **Qué test la cubre:**
  - `tests/graphql/005-falla-26-alias.unit.test.ts`:
    - `it('CA-1: limiteDeAlias rechaza documentos con mas de 5 alias directos y CA-3 acepta hasta 5 alias')`
    - `it('CA-2: limiteDeAlias contabiliza alias dentro de fragmentos nombrados e inline evitando evasion')`
    - `it('CA-4: rateLimit bloquea la cuenta al sexto intento fallido con TOO_MANY_REQUESTS sin afectar otras cuentas')`
    - `it('CA-6: rateLimit bloquea la IP tras 10 intentos fallidos rotando cuentas distintas')`
    - `it('CA-7: rateLimit reinicia fallos tras login exitoso previo al bloqueo y libera al vencer la ventana de 15 minutos')`
  - `tests/graphql/005-falla-26-alias.resolver.test.ts`:
    - `it('CA-1: executeOperation rechaza mutacion con 6 alias login con BAD_USER_INPUT sin invocar autenticacion')`
    - `it('CA-2: executeOperation rechaza 6 alias repartidos en fragmentos con BAD_USER_INPUT')`
    - `it('CA-3: executeOperation permite consulta con exactamente 5 alias')`
    - `it('CA-4: executeOperation bloquea el sexto intento de login sobre una cuenta con TOO_MANY_REQUESTS incluso con clave correcta')`
    - `it('CA-5: executeOperation contabiliza cada alias login ejecutado dentro de una misma operacion')`
  - `tests/graphql/005-falla-26-alias.http.test.ts`:
    - `it('CA-1: POST /graphql rechaza ataque con multiples alias login por encima de 5 con BAD_USER_INPUT')`
    - `it('CA-4: POST /graphql bloquea intentos repetidos de login sobre una cuenta con TOO_MANY_REQUESTS mientras otra cuenta en otra IP sigue operativa')`
    - `it('CA-5: POST /graphql cuenta intentos fallidos enviados con alias dentro de peticiones combinadas')`
    - `it('CA-6: POST /graphql bloquea password spraying desde la misma IP tras 10 intentos aunque cambie de usuario e ignora X-Forwarded-For falso')`
- **Reflexión para un proyecto real en producción:**
  Los mapas en memoria (`intentosPorCuenta`, `intentosPorIp`) funcionan en un único proceso Node.js, pero en producción con múltiples réplicas o contenedores detrás de un balanceador de carga un atacante podría distribuir sus intentos entre distintas instancias. En un entorno real se movería el estado de rate limiting a **Redis** mediante operaciones atómicas (`INCR` + `PEXPIRE` o scripts Lua de *sliding window*), se configuraría `app.set('trust proxy', ...)` acotado exclusivamente al CIDR/hop del reverse proxy confiable para leer la IP real sin spoofing, se integraría detección de *credential stuffing* en SIEM, y para cuentas administrativas se exigiría **MFA / WebAuthn** además de un límite más estricto o bloqueo exponencial (*exponential backoff*).

---

## Falla #29 — Batching HTTP sin Límite y Prevención CSRF en GraphQL (junto con Falla #8 TP4)

- **Qué es y qué ataque habilita:**
  1. **Batching HTTP sin límite (Falla #29):** El protocolo GraphQL sobre HTTP suele aceptar arreglos JSON (`[{ "query": "..." }, ...]`) para ejecutar múltiples operaciones en una sola petición `POST /graphql`. Si el servidor permite batching sin restricciones, un atacante puede empaquetar 500 o miles de operaciones en un único request HTTP, multiplicando consultas costosas o intentos de login por encima de los límites por petición, consumiendo hilos/conexiones y eludiendo controles de borde.
  2. **CSRF sobre `/graphql` (Falla #8 TP4):** Si el endpoint acepta peticiones `POST` con `Content-Type` simples (`text/plain`, `application/x-www-form-urlencoded`, `multipart/form-data` o sin cabecera) o mutaciones vía `GET`, un sitio malicioso de terceros puede enviar un `<form>` o `fetch` sin preflight CORS aprovechando automáticamente la cookie de sesión `sid` del usuario autenticado. Adicionalmente, en `@apollo/server/express4`, si `express.json()` ignora cuerpos no JSON y deja `req.body === undefined`, Apollo responde HTTP `500` con un error interno en inglés antes de llegar a su propio mecanismo `csrfPrevention`.
- **Cómo se observó manualmente en `localhost`:**
  1. Al enviar a `POST /graphql` un arreglo JSON con múltiples operaciones (`[{ "query": "{ yo { id } }" }, { "query": "{ yo { usuario } }" }]`) sin bloqueo de batching, el servidor aceptaba el lote completo en una sola llamada HTTP.
  2. Al enviar `POST /graphql` con `Content-Type: text/plain` (cuerpo de texto plano sin cabecera de preflight) estando autenticado con cookie `sid`, `express.json()` omitía el parseo y `expressMiddleware` devolvía HTTP `500` con mensaje interno en inglés en lugar de un rechazo controlado `400` anti-CSRF en castellano.
  3. Al intentar ejecutar una mutación por `GET /graphql?query=mutation{logout}` o consultar por `GET` sin `Apollo-Require-Preflight`, debía bloquearse antes de alterar estado.
- **Cómo se corrigió:**
  - **Deshabilitación explícita de batching (`allowBatchedHttpRequests: false` + `rechazarBatchingHttp`):**
    - En `src/graphql/servidor.ts`, `crearServidorApollo` fija `allowBatchedHttpRequests: false`.
    - En `src/graphql/seguridad.ts`, `rechazarBatchingHttp` (montado en `src/app.ts` inmediatamente después de `express.json` y `manejarErrorTamanoGraphQL`) intercepta cualquier `POST` cuyo `req.body` sea `Array.isArray(req.body)` (0, 2, 10, 500 o más operaciones) y responde HTTP `400` con `extensions: { code: 'BAD_USER_INPUT' }` y `MENSAJE_BATCHING_DESHABILITADO` (`"El envío de operaciones en lote (batching HTTP) está deshabilitado."`), sin construir el contexto ni ejecutar resolvers.
  - **Defensa anti-CSRF en capas (`rechazarMutacionesPorGet` + `protegerCsrfGraphQL` + `csrfPrevention: true`):**
    - `src/app.ts` ordena el pipeline `/graphql` en secuencia estricta: `rechazarMutacionesPorGet` (`GET` con `mutation` en AST → HTTP `405`, `BAD_USER_INPUT`) → `protegerCsrfGraphQL` → `express.json({ limit: LIMITE_BODY_GRAPHQL })` → `manejarErrorTamanoGraphQL` → `rechazarBatchingHttp` → `crearMiddlewareGraphQL()`.
    - `protegerCsrfGraphQL` (`src/graphql/seguridad.ts`), ejecutado **antes** de `express.json()`, usa helpers puros (`extraerEsenciaMime`, `esContentTypeSimpleSinPreflight`, `tieneCabeceraPreflightCsrf`, `esContentTypeJson`): bloquea todo `POST` con `Content-Type` simple o ausente (`text/plain`, `application/x-www-form-urlencoded`, `multipart/form-data`, o sin header) que no incluya `Apollo-Require-Preflight` o `X-Apollo-Operation-Name`, respondiendo HTTP `400` con `BAD_REQUEST` y `MENSAJE_CSRF_BLOQUEADO`; y si llega un `POST` no-JSON incluso con cabecera preflight, lo rechaza limpiamente con HTTP `400` (`MENSAJE_CONTENIDO_JSON_REQUERIDO`), eliminando cualquier HTTP `500`.
    - `ApolloServer` mantiene `csrfPrevention: true` (protegiendo además peticiones `GET /graphql?query=...` sin preflight) y la cookie `sid` conserva `HttpOnly: true`, `SameSite: 'lax'` y `Secure` en producción (`src/middleware/sesion.ts`).
    - `formatearErrorGraphQL` traduce además los mensajes nativos de Apollo (`'Operation batching disabled.'`, `'No operations found in request.'` → `BAD_USER_INPUT`, y `'Cross-Site Request Forgery (CSRF)'` → `BAD_REQUEST`) en castellano sin `stacktrace`.
- **Qué test la cubre:**
  - `tests/graphql/006-falla-29-batching-csrf.unit.test.ts`:
    - `it('CA-1: rechazarBatchingHttp bloquea cuerpos Array con HTTP 400 BAD_USER_INPUT y deja pasar objetos JSON')`
    - `it('CA-2: protegerCsrfGraphQL bloquea POST con Content-Type simple o ausente sin cabecera de preflight con HTTP 400 BAD_REQUEST')`
    - `it('CA-5: protegerCsrfGraphQL exige application/json en POST incluso con cabecera de preflight y permite GET')`
    - `it('CA-3: formatearErrorGraphQL traduce errores nativos de batching y CSRF al castellano sin stacktrace')`
  - `tests/graphql/006-falla-29-batching-csrf.resolver.test.ts`:
    - `it('CA-4: executeHTTPGraphQLRequest rechaza arreglos de operaciones (batching) con BAD_USER_INPUT sin ejecutar resolvers')`
    - `it('CA-4: executeHTTPGraphQLRequest bloquea POST text/plain y GET sin preflight mediante csrfPrevention con BAD_REQUEST')`
    - `it('CA-5: executeHTTPGraphQLRequest ejecuta operaciones individuales con application/json o GET con Apollo-Require-Preflight')`
  - `tests/graphql/006-falla-29-batching-csrf.http.test.ts`:
    - `it('CA-1: POST /graphql rechaza lotes JSON de 2, 10, 500 o 0 operaciones con HTTP 400 BAD_USER_INPUT sin ejecutar resolvers')`
    - `it('CA-2: POST /graphql rechaza mutaciones con sesion sid activa cuando llegan con text/plain, form-urlencoded, multipart o sin Content-Type sin responder HTTP 500')`
    - `it('CA-3: GET /graphql con query sin cabecera de preflight es bloqueado por csrfPrevention con HTTP 400 BAD_REQUEST')`
    - `it('CA-5: POST /graphql con application/json y GET con Apollo-Require-Preflight responden 200; POST text/plain con preflight responde 400 sin HTTP 500')`
- **Reflexión para un proyecto real en producción:**
  En producción detrás de un API Gateway o WAF, conviene rechazar payloads JSON cuya raíz sea un arreglo (`[`) directamente en el borde antes de que lleguen al runtime de Node.js, y si alguna vez un cliente legítimo (como Apollo Client con `BatchHttpLink`) necesitara batching, debería acotarse a un máximo estricto (por ejemplo `<= 5` operaciones) con un presupuesto de costo y rate limit **sumado** sobre todo el lote y no por operación aislada. Para CSRF, en arquitecturas con dominio único o subdominios confiables debe combinarse `csrfPrevention: true` con una política **CORS** explícita sin orígenes comodín (`*`), cookies `SameSite=Lax` o `Strict` con `Secure` sobre HTTPS obligatorio y rechazo de cualquier método HTTP distinto de `POST` para mutaciones o APIs que sólo operan con JSON.

---

<!-- Marcador reservado para Ola 5 — Marianela Belardinelli (docs/023-cierre-belardinelli): Fallas #27 y #28 -->

<!-- Marcador reservado para Ola 5 — Julieta Dabús (docs/024-cierre-dabus): Fallas #30, #31 y #32 -->
