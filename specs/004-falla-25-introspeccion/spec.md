# Especificación 004 — Falla #25: Introspección y Exploradores Interactivos Deshabilitados en Producción

## 1. Contexto y Objetivo

Esta especificación aborda la **Falla #25 — Introspección abierta en producción (Ola 3)** de **Cafetería Origen** sobre el endpoint único `/graphql`.

En GraphQL, las consultas de introspección (`__schema` y `__type`) y las páginas interactivas de exploración (Apollo Sandbox / Landing Page o GraphQL Playground) permiten a cualquier visitante descargar el contrato completo del servidor: tipos internos, argumentos de entrada y operaciones administrativas privilegiadas (`usuarios`, `cambiarRol`, `reportePorOrigen`, `probarConexion`). Dejarlas abiertas cuando `NODE_ENV === "production"` facilita el reconocimiento completo de la superficie de ataque.

Sus objetivos son:

1. Configurar explícitamente `introspection: !esEntornoProduccion(entorno)` (`process.env.NODE_ENV !== 'production'`) al instanciar `ApolloServer` en `src/graphql/servidor.ts`, rechazando cualquier consulta que incluya `__schema` o `__type` en producción (incluso con alias o anidamiento, y sin importar el rol del usuario).
2. Deshabilitar explícitamente Apollo Sandbox / Landing Page en producción registrando `ApolloServerPluginLandingPageDisabled()` de `@apollo/server/plugin/disabled`, de modo que `GET /graphql` con `Accept: text/html` jamás entregue una interfaz HTML interactiva.
3. Normalizar en `formatearErrorGraphQL` (`src/graphql/seguridad.ts`) el mensaje de rechazo por introspección deshabilitada (`INTROSPECTION_DISABLED`) al castellano (`"La introspección del esquema está deshabilitada en producción."`) con `extensions.code: "GRAPHQL_VALIDATION_FAILED"`, evitando exponer en inglés el nombre del motor (`"Apollo Server"`) o instrucciones internas de configuración.
4. Conservar operativo el metacampo `__typename` en producción (requerido por clientes GraphQL estándar sin exponer el catálogo del esquema) y mantener habilitados tanto la introspección como el entorno de desarrollo cuando `NODE_ENV` sea `"development"` o `"test"`.
5. Integrar en `npm run test:seguridad` la ejecución automática de los tests de seguridad GraphQL (`tests/graphql/*seguridad*.test.ts` y `tests/graphql/*falla-*.test.ts`) junto con la batería heredada del TP4.

---

## 2. Referencia al Contrato SDL (`src/graphql/schema.graphql`)

Esta unidad endurece la capa de validación y exposición del servidor GraphQL sin agregar ni alterar tipos de negocio en `src/graphql/schema.graphql`. Afecta exclusivamente a los metacampos reservados de introspección de la especificación GraphQL:

```graphql
# Bloqueados cuando NODE_ENV === "production":
#   Query.__schema: __Schema!
#   Query.__type(name: String!): __Type
#
# Permitido en todos los entornos:
#   <CualquierObjeto>.__typename: String!
```

---

## 3. Criterios de Aceptación (Dado / Cuando / Entonces)

- **CA-1 (Rechazo de `__schema` en producción con mensaje en castellano y sin filtrar motor):**  
  **Dado** el servidor GraphQL ejecutándose en entorno de producción (`NODE_ENV === "production"`),  
  **Cuando** un cliente (anónimo o autenticado con cualquier rol, incluido `ADMIN`) envía a `POST /graphql` una consulta que solicita `__schema` de forma directa o mediante alias (por ejemplo `query { esquema: __schema { types { name } mutationType { fields { name } } } }`),  
  **Entonces** el servidor rechaza la consulta en fase de validación sin devolver ningún dato del esquema, respondiendo `extensions.code: "GRAPHQL_VALIDATION_FAILED"` y `message: "La introspección del esquema está deshabilitada en producción."`, sin incluir `"Apollo Server"`, instrucciones en inglés ni `stacktrace`.

- **CA-2 (Rechazo de `__type` en producción):**  
  **Dado** el servidor GraphQL ejecutándose con `NODE_ENV === "production"`,  
  **Cuando** un cliente envía a `POST /graphql` una consulta sobre `__type` (por ejemplo `query { __type(name: "Mutation") { fields { name } } }` o con alias `tipo: __type(name: "Usuario") { name }`),  
  **Entonces** el servidor rechaza la operación con `extensions.code: "GRAPHQL_VALIDATION_FAILED"` y `message: "La introspección del esquema está deshabilitada en producción."`, sin revelar nombres de campos ni tipos internos.

- **CA-3 (Deshabilitación total de Apollo Sandbox / Playground HTML en producción):**  
  **Dado** el servidor ejecutándose con `NODE_ENV === "production"`,  
  **Cuando** un navegador o cliente realiza una petición `GET /graphql` con cabecera `Accept: text/html` (tanto sin cabeceras adicionales como enviando `Apollo-Require-Preflight: true`),  
  **Entonces** la respuesta **no** tiene `Content-Type: text/html` y el cuerpo **no** contiene `<!DOCTYPE html>`, `<html`, `Apollo Sandbox` ni `GraphQL Playground`.

- **CA-4 (Consultas de negocio y `__typename` operativas en producción):**  
  **Dado** el servidor ejecutándose con `NODE_ENV === "production"`,  
  **Cuando** un cliente envía una operación legítima sobre `POST /graphql` incluyendo `__typename` (por ejemplo `query EstadoSesion { __typename yo { __typename id usuario rol } }`),  
  **Entonces** el servidor responde HTTP `200` con `data` válida y sin errores.

- **CA-5 (Introspección habilitada en `development` y `test`):**  
  **Dado** el servidor ejecutándose con `NODE_ENV === "development"` o `NODE_ENV === "test"`,  
  **Cuando** una herramienta local envía a `POST /graphql` una consulta de introspección sobre `__schema { queryType { name } mutationType { name } }` y `__type(name: "Usuario") { name }`,  
  **Entonces** responde HTTP `200` sin errores devolviendo los metadatos del esquema.

- **CA-6 (Cobertura activa dentro de `npm run test:seguridad`):**  
  **Dada** la configuración de scripts del proyecto,  
  **Cuando** se ejecuta `npm run test:seguridad`,  
  **Entonces** se ejecuta la batería OWASP del TP4 junto con las suites Vitest de seguridad GraphQL (`tests/graphql/*seguridad*.test.ts` y `tests/graphql/*falla-*.test.ts`), verificando en verde los criterios de la Falla #25.

---

## 4. Contrato de Errores Esperados

| Escenario | `extensions.code` | Mensaje al cliente (castellano) |
|---|---|---|
| Consulta con `__schema` o `__type` cuando `NODE_ENV === "production"` | `GRAPHQL_VALIDATION_FAILED` | `"La introspección del esquema está deshabilitada en producción."` |
| `GET /graphql` con `Accept: text/html` en `NODE_ENV === "production"` | `BAD_REQUEST` | Respuesta JSON sin interfaz HTML ni `stacktrace` |
| Consulta con `__schema` o `__type` en `development` / `test` | *(Sin error — HTTP 200)* | Devuelve `data.__schema` / `data.__type` |
| Consulta legítima con `__typename` en `production` | *(Sin error — HTTP 200)* | Devuelve `data` normalmente |
