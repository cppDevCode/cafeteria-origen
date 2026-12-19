# Especificación 001 — Único Endpoint GraphQL, Contrato SDL Base y Manejo Seguro de Errores

## 1. Contexto y Objetivo

Esta especificación inaugura la migración de **Cafetería Origen** desde REST hacia **GraphQL** (**Funcionalidad 1 — Ola 1**). Establece los cimientos técnicos sobre los cuales trabajará todo el equipo:

1. Montaje de **Apollo Server 4** (`@apollo/server`) sobre el servidor Express existente en un único endpoint `POST /graphql`.
2. Prohibición estricta de ejecutar mutaciones mediante peticiones `GET`.
3. Definición del contrato SDL base en `src/graphql/schema.graphql` como **única fuente de verdad** y generación automática de tipos estrictos sin `any` mediante GraphQL Code Generator (`npm run codegen`).
4. Construcción del contexto por petición (`ContextoGraphQL`) reutilizando la sesión por cookie `sid` del TP4 (`src/middleware/sesion.ts`).
5. Estandarización del contrato de errores en castellano con `extensions.code` y ocultamiento total de stack traces y detalles internos en `formatError` (conservando las correcciones de las Fallas #21 y #22 del TP4).
6. Configuración de **Vitest** con base de datos aislada en memoria para correr `npm test` sin requerir Docker, conservando intacto `GET /api/salud` para el healthcheck de contenedores.

---

## 2. Contrato SDL (`src/graphql/schema.graphql`)

Se establece el esquema SDL de referencia completo para permitir la generación de tipos de extremo a extremo desde la primera ola:

```graphql
enum TipoProducto {
  EXPRESO
  FILTRADO
  PASTELERIA
}

enum EstadoPedido {
  PENDIENTE
  EN_PREPARACION
  LISTO
  ENTREGADO
  CANCELADO
}

enum Rol {
  ADMIN
  BARISTA
  MOZO
  CLIENTE
}

type Variedad {
  nombre: String!
  descripcion: String!
}

type Producto {
  id: ID!
  tipo: TipoProducto!
  nombre: String!
  tamanio: String
  gramosCafe: Int
  variedad: Variedad
  precio: Int!
}

type ItemPedido {
  producto: Producto!
  cantidad: Int!
  subtotal: Int!
}

type Mesa {
  id: ID!
  numero: Int!
  pedidos(estado: EstadoPedido): [Pedido!]!
}

type Pedido {
  id: ID!
  mesa: Mesa
  estado: EstadoPedido!
  items: [ItemPedido!]!
  total: Int!
  creadoEn: String!
}

type Resena {
  id: ID!
  autor: String!
  texto: String!
  puntaje: Int!
  creadaEn: String!
}

type Usuario {
  id: ID!
  usuario: String!
  rol: Rol!
}

type ReporteOrigen {
  origen: String!
  unidades: Int!
  facturado: Int!
}

input FiltroProductos {
  tipo: TipoProducto
  origen: String
  texto: String
  precioMax: Int
}

input ItemPedidoInput {
  productoId: ID!
  cantidad: Int!
}

input NuevoPedidoInput {
  mesaId: Int
  items: [ItemPedidoInput!]!
}

type Query {
  productos(filtro: FiltroProductos): [Producto!]!
  producto(id: ID!): Producto
  pedido(id: ID!): Pedido
  pedidos(mesaId: Int, estado: EstadoPedido): [Pedido!]!
  resenas: [Resena!]!
  reportePorOrigen(desde: String, hasta: String): [ReporteOrigen!]!
  usuarios: [Usuario!]!
  yo: Usuario
}

type Mutation {
  login(usuario: String!, contrasena: String!): Usuario!
  logout: Boolean!
  crearPedido(input: NuevoPedidoInput!): Pedido!
  cambiarEstadoPedido(id: ID!, estado: EstadoPedido!): Pedido!
  crearResena(texto: String!, puntaje: Int!): Resena!
  cambiarRol(usuarioId: ID!, rol: Rol!): Usuario!
  probarConexion(host: String!): Boolean!
}
```

---

## 3. Criterios de Aceptación (Dado / Cuando / Entonces)

- **CA-1 (Consultas sobre `POST /graphql`):**  
  **Dado** el servidor Express con Apollo Server 4 montado en `/graphql`,  
  **Cuando** un cliente envía una petición `POST /graphql` con cabecera `Content-Type: application/json` y una operación de consulta válida (por ejemplo `query ObtenerTipoRaiz { __typename }` o `query ConsultarYoInicial { yo { id } }`),  
  **Entonces** el servidor responde con código HTTP `200`, cuerpo JSON válido con la propiedad `data` y sin arreglo `errors`.

- **CA-2 (Prohibición de mutaciones por `GET`):**  
  **Dado** cualquier documento GraphQL que contenga una operación `mutation` (por ejemplo `mutation IntentarLogoutPorGet { logout }`),  
  **Cuando** un cliente intenta ejecutarla mediante `GET /graphql?query=...`,  
  **Entonces** el servidor rechaza la operación con estado HTTP `405` (o `400`) y código `BAD_USER_INPUT` / `METHOD_NOT_ALLOWED`, sin llegar a invocar jamás el resolver de la mutación.

- **CA-3 (Contexto de sesión desde cookie `sid`):**  
  **Dada** una sesión activa creada mediante `crearSesion` de `src/middleware/sesion.ts`,  
  **Cuando** llega una petición `POST /graphql` portando la cookie `sid` válida,  
  **Entonces** `crearContexto(req, res)` inyecta en `context.usuario` los datos del usuario autenticado (`id`, `username`, `rol`, `nombre`); y si la petición no trae cookie o la sesión expiró, `context.usuario` es `null`.

- **CA-4 (Preservación de errores esperados con `extensions.code`):**  
  **Dado** un error controlado de dominio, validación (`ZodError`), autenticación o autorización (`BAD_USER_INPUT`, `NOT_FOUND`, `UNAUTHENTICATED`, `FORBIDDEN`, `TOO_MANY_REQUESTS`),  
  **Cuando** un resolver o helper de autorización lo lanza durante una operación GraphQL,  
  **Entonces** la respuesta incluye el error en `errors` conservando exactamente su `extensions.code` original y su `message` legible en castellano, sin degradarse nunca a `INTERNAL_SERVER_ERROR`.

- **CA-5 (Ocultamiento de stack traces y SQL en errores inesperados — Fallas #21 y #22):**  
  **Dado** un fallo inesperado no controlado (por ejemplo un `Error` nativo o excepción de base de datos con detalle SQL y `stack`),  
  **Cuando** `formatError` procesa el error antes de responder al cliente,  
  **Entonces** devuelve `extensions.code: "INTERNAL_SERVER_ERROR"` con el mensaje genérico `"Ocurrió un error interno."` y elimina cualquier rastro de `stacktrace`, sentencia SQL o rutas internas del servidor.

- **CA-6 (Conservación de `GET /api/salud`):**  
  **Dada** la aplicación con el endpoint `/graphql` montado,  
  **Cuando** se realiza una petición `GET /api/salud`,  
  **Entonces** responde HTTP `200` con `{ ok: true, servicio: "cafeteria-origen", hora: ... }` para mantener operativo el healthcheck de Docker.

---

## 4. Contrato de Errores Esperados

| Escenario | `extensions.code` | Mensaje al cliente (castellano) |
|---|---|---|
| Mutación enviada mediante método HTTP `GET` | `BAD_USER_INPUT` | `"Las mutaciones solo se aceptan mediante POST /graphql."` |
| Fallo de validación `zod` o entrada fuera de rango | `BAD_USER_INPUT` | Mensaje específico del campo inválido en castellano (sin reflejar el valor crudo del usuario). |
| Recurso requerido inexistente en mutación | `NOT_FOUND` | `"El recurso solicitado no existe."` (o mensaje específico del agregado). |
| Operación requiere sesión activa y `context.usuario` es `null` | `UNAUTHENTICATED` | `"Necesitás iniciar sesión para realizar esta operación."` |
| Usuario autenticado sin el rol requerido | `FORBIDDEN` | `"No tenés permisos para realizar esta operación."` |
| Superación de límite de intentos o presupuesto | `TOO_MANY_REQUESTS` | `"Demasiadas solicitudes. Intentá nuevamente más tarde."` |
| Excepción no prevista / error de infraestructura o SQL | `INTERNAL_SERVER_ERROR` | `"Ocurrió un error interno."` *(jamás incluye stack ni SQL)* |
