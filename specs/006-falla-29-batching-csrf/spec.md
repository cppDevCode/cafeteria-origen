# Especificación 006 — Falla #29: Bloqueo de Batching HTTP y Prevención CSRF en GraphQL (Falla #8 TP4)

## 1. Contexto y Objetivo

Esta especificación aborda la **Falla #29 — Batching HTTP sin límite** y la adaptación a GraphQL de la **Falla #8 del TP4 — Cross-Site Request Forgery (CSRF)** en **Ola 3** sobre el endpoint `/graphql`.

En GraphQL sobre HTTP convergen dos vectores de riesgo de transporte que deben bloquearse antes de construir el contexto o ejecutar resolvers:

1. **Batching HTTP sin límite (Falla #29):** un cliente envía un arreglo JSON (`[{ query: "..." }, ...]`, por ejemplo de 10 o 500 operaciones) en un único `POST /graphql`. Si el servidor permite batching sin tope, un atacante puede amplificar lecturas costosas, multiplicar intentos de `Mutation.login` o provocar denegación de servicio en un solo request HTTP.
2. **CSRF simple cross-site (Falla #8 TP4):** cuando la sesión viaja en cookie `sid` (`HttpOnly`, `SameSite=lax`), un sitio malicioso externo puede intentar forjar peticiones simples sin *preflight* CORS (`POST /graphql` con `Content-Type: text/plain`, `application/x-www-form-urlencoded`, `multipart/form-data` o sin `Content-Type`, o bien `GET /graphql?query=...` sin cabeceras personalizadas no simples como `Apollo-Require-Preflight` o `X-Apollo-Operation-Name`). Además, en `@apollo/server/express4`, si una petición `POST` con `Content-Type: text/plain` o `application/x-www-form-urlencoded` llega directamente a `expressMiddleware` tras `express.json()`, `req.body` permanece `undefined` y `expressMiddleware` responde **HTTP 500** exponiendo un mensaje técnico en inglés antes de llegar a `preventCsrf`.

Sus objetivos son:

1. Deshabilitar explícitamente el batching HTTP en `ApolloServer` (`allowBatchedHttpRequests: false`) y agregar el middleware `rechazarBatchingHttp` (`src/graphql/seguridad.ts` + `src/app.ts`) para rechazar cualquier arreglo JSON en `POST /graphql` antes de crear contexto o ejecutar resolvers, devolviendo HTTP `400`, `extensions.code: "BAD_USER_INPUT"` y `message: "El envío de operaciones en lote (batching HTTP) está deshabilitado."`.
2. Mantener `csrfPrevention: true` en `ApolloServer` y anteponer `protegerCsrfGraphQL` a `express.json()` en `/graphql` para bloquear cualquier `POST /graphql` con `Content-Type` simple o ausente sin cabeceras `Apollo-Require-Preflight` / `X-Apollo-Operation-Name`, respondiendo HTTP `400`, `extensions.code: "BAD_REQUEST"` y `message: "Operación bloqueada por protección anti-CSRF. Utilizá Content-Type: application/json o una cabecera de preflight permitida."` — evitando además que `expressMiddleware` responda HTTP `500` cuando un `POST` no-JSON incluye cabecera de preflight (responde HTTP `400`, `BAD_REQUEST` con `"Las peticiones POST a /graphql requieren Content-Type: application/json."`).
3. Normalizar en `formatearErrorGraphQL` los mensajes nativos en inglés de Apollo Server 4 para batching (`"Operation batching disabled."`) y CSRF (`"This operation has been blocked as a potential Cross-Site Request Forgery (CSRF)"`) al castellano sin `stacktrace`, cubriendo también `GET /graphql?query=...` sin cabecera de preflight y llamadas directas a `executeHTTPGraphQLRequest`.
4. Conservar intactos el comportamiento de `GET /graphql` con `Accept: text/html` (Apollo Sandbox en desarrollo y bloqueado en producción por la spec `004`), el rechazo de mutaciones por `GET` (`405` de la spec `001`), las cookies `sid` (`HttpOnly`, `SameSite=lax`) y los 37/37 controles críticos de `npm run check:security`.

---

## 2. Referencia al Contrato SDL (`src/graphql/schema.graphql`)

Esta unidad no agrega ni modifica tipos, campos ni operaciones en `src/graphql/schema.graphql`. Protege el transporte HTTP de todas las operaciones `Query` y `Mutation` del esquema; en particular, las pruebas ejercitan las siguientes operaciones ya existentes:

```graphql
type Query {
  resenas: [Resena!]!
  yo: Usuario
}

type Mutation {
  login(usuario: String!, contrasena: String!): Usuario!
  logout: Boolean!
  crearResena(texto: String!, puntaje: Int!): Resena!
}
```

---

## 3. Criterios de Aceptación (Dado / Cuando / Entonces)

- **CA-1 (Rechazo de batching HTTP con arreglos de 2, 10, 500 o 0 operaciones — Falla #29):**  
  **Dado** un servidor levantado con `/graphql`,  
  **Cuando** un cliente envía `POST /graphql` con `Content-Type: application/json` y un body que es un arreglo JSON (`[{ query: "..." }, ...]` con 2, 10, 500 o 0 elementos),  
  **Entonces** el servidor rechaza la petición antes de construir el contexto o ejecutar resolvers, respondiendo HTTP `400`, `extensions.code: "BAD_USER_INPUT"` y `message: "El envío de operaciones en lote (batching HTTP) está deshabilitado."`, sin alterar sesiones ni contadores de rate limit, y sin filtrar mensajes en inglés ni `stacktrace`.

- **CA-2 (Bloqueo CSRF ante `POST /graphql` con `Content-Type` simple sin preflight — Falla #8 TP4):**  
  **Dado** un usuario autenticado con cookie `sid` válida,  
  **Cuando** recibe un `POST /graphql` con una mutación (`logout` o `crearResena`) enviada con `Content-Type: text/plain`, `application/x-www-form-urlencoded`, `multipart/form-data` o sin cabecera `Content-Type`, y sin cabeceras no simples (`Apollo-Require-Preflight` o `X-Apollo-Operation-Name`),  
  **Entonces** el servidor bloquea la operación antes de ejecutar el resolver, respondiendo HTTP `400`, `extensions.code: "BAD_REQUEST"` y `message: "Operación bloqueada por protección anti-CSRF. Utilizá Content-Type: application/json o una cabecera de preflight permitida."`, conserva intactos la sesión y el estado en base de datos, y jamás responde HTTP `500`.

- **CA-3 (Bloqueo CSRF en `GET /graphql?query=...` sin cabecera de preflight — Apollo `csrfPrevention: true`):**  
  **Dado** el endpoint `/graphql` con `csrfPrevention: true`,  
  **Cuando** un cliente realiza `GET /graphql?query={yo{id}}` sin `Content-Type: application/json` ni cabeceras `Apollo-Require-Preflight` o `X-Apollo-Operation-Name` (y sin negociar `Accept: text/html` de Sandbox),  
  **Entonces** Apollo Server rechaza la petición devolviendo HTTP `400`, `extensions.code: "BAD_REQUEST"` y `message: "Operación bloqueada por protección anti-CSRF. Utilizá Content-Type: application/json o una cabecera de preflight permitida."`, sin filtrar el mensaje en inglés del motor.

- **CA-4 (Defensa en profundidad directa sobre `ApolloServer` vía `executeHTTPGraphQLRequest`):**  
  **Dada** una instancia creada con `crearServidorApollo()`,  
  **Cuando** se invoca directamente `executeHTTPGraphQLRequest` con un cuerpo `Array` (`allowBatchedHttpRequests: false`) o con `Content-Type: text/plain` / `GET` sin preflight (`csrfPrevention: true`),  
  **Entonces** el servidor rechaza ambas peticiones antes de invocar resolvers y `formatearErrorGraphQL` devuelve `BAD_USER_INPUT` / `BAD_REQUEST` en castellano sin `stacktrace`.

- **CA-5 (Operaciones legítimas permitidas y `POST` no-JSON con preflight rechazado limpiamente con 400):**  
  **Dado** el servidor `/graphql`,  
  **Cuando** se envía un `POST /graphql` con `Content-Type: application/json` (o `application/json; charset=utf-8`) y una operación JSON individual, o un `GET /graphql?query=...` acompañado de `Apollo-Require-Preflight: true`, entonces responde HTTP `200` con `{ data }`; y **cuando** se envía un `POST /graphql` con `Content-Type: text/plain` acompañado de `Apollo-Require-Preflight: true`, entonces responde HTTP `400` con `extensions.code: "BAD_REQUEST"` y `message: "Las peticiones POST a /graphql requieren Content-Type: application/json."`, sin responder HTTP `500`.

- **CA-6 (Cobertura en `npm run test:seguridad` y coexistencia con `check:security`):**  
  **Dada** la configuración del proyecto en Ola 3,  
  **Cuando** se ejecutan `npm test`, `npm run test:seguridad` y `npm run check:security`,  
  **Entonces** las tres suites `tests/graphql/006-falla-29-batching-csrf.{unit,resolver,http}.test.ts` se ejecutan automáticamente vía `vitest.seguridad.config.ts`, todos los tests pasan en verde y se conservan los 37/37 controles críticos de `check:security` junto con la coexistencia REST hasta la rama `020`.

---

## 4. Casos de Error Esperados

| Escenario | HTTP Status | `extensions.code` | Mensaje en castellano |
|---|---|---|---|
| `POST /graphql` con body arreglo JSON (batching de 0, 2, 10 o 500 operaciones) | `400` | `BAD_USER_INPUT` | `"El envío de operaciones en lote (batching HTTP) está deshabilitado."` |
| `POST /graphql` o `GET /graphql?query=...` con `Content-Type` simple/ausente y sin cabecera de preflight anti-CSRF | `400` | `BAD_REQUEST` | `"Operación bloqueada por protección anti-CSRF. Utilizá Content-Type: application/json o una cabecera de preflight permitida."` |
| `POST /graphql` con cabecera de preflight anti-CSRF pero `Content-Type` distinto de `application/json` | `400` | `BAD_REQUEST` | `"Las peticiones POST a /graphql requieren Content-Type: application/json."` |
| `GET /graphql?query=mutation...` (conservado de Spec 001) | `405` | `BAD_USER_INPUT` | `"Las mutaciones solo se aceptan mediante POST /graphql."` |
