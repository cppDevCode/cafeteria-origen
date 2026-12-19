# ☕ Cafetería Origen — API GraphQL y Aplicación Web Segura

Aplicación web y API **GraphQL** (`POST /graphql`) para la gestión de pedidos, cola de barra, reseñas y administración de una cafetería de especialidad (**Programación IV · TUP · UTN FRBB**).

El sistema conserva intactas las **24 correcciones de seguridad** heredadas del TP4, incorpora mitigaciones específicas contra las **fallas propias de GraphQL (#25 a #32)** y se desarrolló íntegramente bajo metodología **SDD (Spec-Driven Development con Spec-Kit) → TDD (Test-Driven Development)** con reglas estrictas en [`AGENTS.md`](AGENTS.md).

---

## 1. Arquitectura General

- **Endpoint único GraphQL (`POST /graphql`):** construido con **Apollo Server 4** (`@apollo/server`), **`graphql` 16**, **TypeScript 5** en modo estricto (`"strict": true`, cero `any`) y esquema SDL en [`src/graphql/schema.graphql`](src/graphql/schema.graphql) como única fuente de verdad (`npm run codegen`).
- **Dominio y persistencia:** los resolvers delegan la lógica de negocio en `src/services/` y consultas SQL 100% parametrizadas (`$1, $2...`) sobre **PostgreSQL 16**, con `DataLoader` fresco por petición (`src/graphql/loaders.ts`) para evitar consultas N+1 y validación de entradas mediante `zod`.
- **Reglas de negocio del catálogo (`src/catalogo.ts`):**
  - El precio de todo producto sale exclusivamente de `calcularPrecio()`: `gramos × precioPorGramo + precioBase`.
  - Precios por gramo: Brasil `$140` · Colombia `$180` · Etiopía `$240`.
  - Precios base: `espresso` `$2500` · `filtrado` `$3200` · `muffin` `$2500` · `torta` `$4200`.
  - Catálogo inicial de **20 productos** (9 espressos + 9 filtrados + 2 pastelerías) y **10 mesas** (`1..10`).
- **Excepciones REST permanentes (`src/app.ts` y `src/routes/admin.routes.ts`):**
  - `GET /api/salud` — Healthcheck del contenedor Docker.
  - `GET /api/csrf-token` — Emisión de token CSRF para formularios/subidas multipart o JSON del panel administrativo.
  - `POST /api/admin/imagenes` — Subida segura de imágenes del panel (requiere rol `admin`, CSRF, validación de extensión, firma binaria/MIME, tamaño máximo y `path.basename`).
  - Todas las antiguas rutas REST de negocio (`/api/productos`, `/api/pedidos`, `/api/auth/*`, `/api/reportes/*`, `/api/comentarios/*`, `/api/_diagnostico`) fueron eliminadas.
- **Frontend modular (`src/public/`):**
  - Vistas estáticas servidas con Content Security Policy (`helmet`): portada/menú y pedidos (`index.html` + `js/app.js`), cola de preparación para barista (`barra.html` + `js/barra.js`) y panel administrativo (`admin.html` + `js/admin.js`).
  - [`src/public/js/graphql.js`](src/public/js/graphql.js) es el **único** módulo autorizado del cliente que invoca `fetch`, exponiendo `consultar(operacion, variables)` y `subirImagenAdmin(...)`. Ninguna vista interpola entradas en queries GraphQL ni usa `innerHTML`/`outerHTML`/`document.write`.

---

## 2. Puesta en Marcha

### 2.1 Requisitos previos

- **Node.js `>= 20`** y `npm`.
- **Docker Engine + Docker Compose v2** (opcional para tests unitarios/integración gracias a `pg-mem`, obligatorio para levantar la base PostgreSQL real en contenedores).

### 2.2 Variables de entorno

Copiar `.env.example` a `.env` y completar las credenciales antes de iniciar con Docker o PostgreSQL real:

```bash
cp .env.example .env
```

Variables principales (sin secretos hardcodeados en el código fuente):

- `POSTGRES_PASSWORD`: contraseña del superusuario `postgres` en el contenedor `db`.
- `DB_APP_PASSWORD`: contraseña del usuario de aplicación de mínimos privilegios `origen_app`.
- `SESSION_SECRET`: secreto de sesión para cookies `sid`.
- `ADMIN_PASSWORD`: contraseña inicial del usuario `admin`.
- `APP_PORT` *(opcional)*: puerto publicado en el host por Docker Compose (por defecto `8080`).

### 2.3 Levantar con Docker Compose (entorno endurecido)

```bash
docker compose up -d --build
```

El despliegue en [`docker-compose.yml`](docker-compose.yml) y [`Dockerfile`](Dockerfile) aplica endurecimiento defensivo:

- El contenedor `app` corre con usuario sin privilegios (`USER node`, nunca `root`).
- El contenedor `db` (PostgreSQL 16 con autenticación `scram-sha-256`) vive en red interna (`red_origen`) **sin puerto publicado al host**.
- La aplicación se conecta a PostgreSQL usando el rol restringido **`origen_app`**, nunca con el superusuario `postgres`.

Comandos útiles de Docker:

```bash
docker compose ps              # Estado de los servicios y healthchecks
docker compose logs -f app     # Logs de la aplicación
docker compose restart app     # Reiniciar tras editar código montado
docker compose down            # Detener contenedores
docker compose down -v         # Detener y limpiar el volumen de PostgreSQL
```

### 2.4 Levantar en local para desarrollo (sin Docker en `app`)

```bash
npm install
npm run codegen
npm run typecheck
npm run dev        # Modo watch con tsx (o npm start)
```

> Si ejecutás `npm run dev` fuera de Docker contra PostgreSQL real, configurá `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `SESSION_SECRET` y `ADMIN_PASSWORD` en tu `.env`.

### 2.5 URLs y usuarios iniciales

| Recurso | URL local (Docker) |
|---|---|
| Sitio público (menú, pedidos y reseñas) | `http://localhost:8080` |
| Cola de la barra (`BARISTA` / `ADMIN` / `MOZO`) | `http://localhost:8080/barra.html` |
| Panel de administración (`ADMIN`) | `http://localhost:8080/admin.html` |
| Endpoint único GraphQL | `http://localhost:8080/graphql` (`POST`) |
| Healthcheck Docker | `http://localhost:8080/api/salud` (`GET`) |

Usuarios sembrados en [`src/inicializar.ts`](src/inicializar.ts) con contraseñas hasheadas mediante `bcryptjs` (factor de costo `12`):

| Usuario | Contraseña por defecto / variable | Rol |
|---|---|---|
| `admin` | `process.env.ADMIN_PASSWORD` (fallback desarrollo: `Admin_Origen2024!`) | `admin` |
| `valentina` | `origen2024` | `admin` |
| `barista` | `process.env.BARISTA_PASSWORD` (fallback: `cafe123`) | `barista` |
| `mozo` | `mozo123` | `mozo` |
| `cliente` | `process.env.CLIENTE_PASSWORD` (fallback: `Cliente_Origen2024!`) | `cliente` |

---

## 3. Estructura del Repositorio

```text
cafeteria-origen/
├── AGENTS.md                        # Reglas de arquitectura, Clean Code, SDD/TDD y seguridad
├── SEGURIDAD-GRAPHQL.md             # Análisis, mitigaciones y tests de fallas #25 a #32
├── USO-DE-IA.md                     # Registro crítico de intervenciones con agentes IA
├── VULNERABILIDADES.md              # Catálogo histórico de fallas #1 a #24 (TP4)
├── codegen.ts                       # Configuración GraphQL Codegen (schema.graphql → types.ts)
├── docker-compose.yml               # Orquestación app + PostgreSQL 16 en red privada
├── Dockerfile                       # Imagen Node 22 Alpine sin usuario root
├── playwright.config.ts             # Configuración Playwright E2E (puerto 3100, NODE_ENV=test)
├── vitest.config.ts                 # Suite funcional completa (tests/graphql/**/*.test.ts)
├── vitest.seguridad.config.ts       # Suite de seguridad GraphQL (*seguridad* y *falla-*)
├── docker/initdb/                   # Esquema SQL + creación del usuario origen_app
├── docs/
│   ├── Planificacion.md             # Plan de división de trabajo, olas y SDD/TDD
│   └── sesiones/                    # Sesiones exportadas de trabajo con IA
├── specs/
│   ├── 001-endpoint-unico-graphql/  # ... hasta 021-frontend-admin-y-e2e/
│   └── NNN-nombre/{spec,plan,tasks}.md
├── src/
│   ├── app.ts                       # Express, Helmet CSP, pipeline /graphql y excepciones REST
│   ├── server.ts                    # Inicialización de datos y servidor HTTP
│   ├── db.ts                        # Pool pg + adaptador pg-mem automático en NODE_ENV=test
│   ├── catalogo.ts                  # Regla calcularPrecio() y catálogo base
│   ├── inicializar.ts               # Carga idempotente de usuarios, catálogo y mesas
│   ├── middleware/                  # sesion.ts, auth.ts, csrf.ts, errores.ts
│   ├── services/                    # Lógica de negocio y SQL parametrizado ($1, $2...)
│   ├── routes/admin.routes.ts       # Única ruta REST de escritura (POST /api/admin/imagenes)
│   ├── public/                      # index.html, barra.html, admin.html, css/, js/graphql.js
│   └── graphql/
│       ├── schema.graphql           # Contrato SDL (única fuente de verdad)
│       ├── generated/types.ts       # Tipos TypeScript generados por npm run codegen
│       ├── contexto.ts              # Sesión (req/res) + instancia fresca de DataLoaders
│       ├── loaders.ts               # Fábrica de 4 DataLoaders por petición
│       ├── rate-limit.ts            # Protección fuerza bruta por cuenta (5) e IP (10) en 15m
│       ├── seguridad.ts             # Reglas AST (alias, profundidad, costo), CSRF, batching y formatError
│       ├── servidor.ts              # ApolloServer 4 por entorno + schema test condicional
│       └── resolvers/               # Resolvers delgados por agregado + test.resolvers.ts
├── tests/
│   ├── setup-vitest.ts              # Variables seguras efímeras para entorno de test
│   └── graphql/                     # Pirámide unit / resolver / http / auditoría
├── e2e/
│   └── flujo-pedidos-barra.spec.ts  # Recorrido Playwright completo (cliente + barista)
└── scripts/
    └── check-security.ts            # Auditoría estática de controles críticos
```

---

## 4. Pirámide de Tests y Controles de Calidad

Todos los comandos están declarados en [`package.json`](package.json):

| Comando | Qué verifica | Requisitos de entorno |
|---|---|---|
| `npm run codegen` | Regenera [`src/graphql/generated/types.ts`](src/graphql/generated/types.ts) desde [`src/graphql/schema.graphql`](src/graphql/schema.graphql). | Ninguno |
| `npm run typecheck` | Ejecuta `tsc --noEmit` con `"strict": true` y verifica ausencia total de `any`. | Ninguno |
| `npm test` | Ejecuta la pirámide completa en **Vitest** (`unit`, `resolver` con `executeOperation` e integración `http` con `supertest` sobre `POST /graphql`). | **Sin Docker** (`src/db.ts` usa `pg-mem` en `NODE_ENV=test`; usá `USE_REAL_DB=true` para correr contra PostgreSQL real) |
| `npm run test:seguridad` | Ejecuta [`vitest.seguridad.config.ts`](vitest.seguridad.config.ts) (`*seguridad*.test.ts` y `*falla-*.test.ts`): controles OWASP del TP4 migrados a GraphQL + Fallas #25 a #32. | **Sin Docker** (`pg-mem`) |
| `npm run check:security` | Ejecuta [`scripts/check-security.ts`](scripts/check-security.ts): auditoría estática de controles críticos (`SQLI`, `XSS`, `CSRF`, `VAL`, `AUTH`, `CMD`, `CFG`). | Ninguno |
| `npm run test:e2e` | Ejecuta **Playwright** ([`e2e/flujo-pedidos-barra.spec.ts`](e2e/flujo-pedidos-barra.spec.ts)) levantando servidor real en `NODE_ENV=test` y sembrando datos vía mutaciones `resetear` y `sembrar`. | Navegador Chromium de Playwright instalado |

Secuencia recomendada de verificación local:

```bash
npm run codegen
npm run typecheck
npm test
npm run test:seguridad
npm run check:security
npm run test:e2e
```

---

## 5. Flujo de Trabajo SDD + TDD con Spec-Kit y Agentes IA

El proyecto aplica **Spec-Driven Development (SDD)** seguido de **Test-Driven Development (TDD)** según las reglas de [`AGENTS.md`](AGENTS.md) y [`docs/Planificacion.md`](docs/Planificacion.md):

1. **Especificación (`specs/NNN-nombre/`):** ninguna funcionalidad ni mitigación de falla (`001` a `021`) se implementa sin redactar y revisar antes:
   - `spec.md`: resumen funcional, fragmento exacto del contrato SDL, criterios de aceptación `CA-1..CA-N` en formato **Dado / Cuando / Entonces** y tabla de errores (`extensions.code` en castellano).
   - `plan.md`: diseño técnico (resolvers delgados, funciones en `src/services/`, `DataLoader`, esquemas `zod` y mitigaciones).
   - `tasks.md`: lista de tareas atómicas vinculadas explícitamente a cada test.
2. **Ciclo de commits trazable por rama:**
   - `spec: <unidad>` — alta de `specs/NNN-nombre/`, seguida de revisión humana aprobada en el Pull Request antes de escribir tests o código.
   - `test: <unidad> (rojo)` — tests automatizados (`unit`, `resolver`, `http` / `e2e`) referenciando cada `CA-N`, verificados en rojo genuino.
   - `feat: <unidad> (verde)` — implementación mínima y limpia que pone toda la pirámide en verde sin debilitar ni modificar tests existentes (`AGENTS.md` §4.3).
   - Trailer obligatorio `Co-Authored-By` en todo commit asistido por IA y merge lineal mediante **Rebase and merge**.

### Mapa de documentación del repositorio

- [`AGENTS.md`](AGENTS.md) — Constitución técnica, arquitectura GraphQL, contrato de errores y reglas de seguridad.
- [`SEGURIDAD-GRAPHQL.md`](SEGURIDAD-GRAPHQL.md) — Análisis, observación en `localhost`, correcciones, tests y reflexión de fallas #25 a #32.
- [`USO-DE-IA.md`](USO-DE-IA.md) — Registro crítico de intervenciones reales con agentes IA.
- [`REST-VS-GRAPHQL.md`](REST-VS-GRAPHQL.md) — Comparativa técnica entre REST y GraphQL (caché HTTP, códigos de estado, subida de archivos y mediciones).
- [`docs/sesiones/`](docs/sesiones/) — Sesiones exportadas de especificación, TDD y seguridad.
- [`VULNERABILIDADES.md`](VULNERABILIDADES.md) — Inventario de referencia de las 24 fallas base del TP4.

---

## Esquema SDL final

El contrato completo de la API vive en [`src/graphql/schema.graphql`](src/graphql/schema.graphql) como **única fuente de verdad** (`npm run codegen` sincroniza los tipos TypeScript en [`src/graphql/generated/types.ts`](src/graphql/generated/types.ts)):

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
  pedidos(estado: EstadoPedido, limit: Int): [Pedido!]!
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
  productos(filtro: FiltroProductos, limit: Int): [Producto!]!
  producto(id: ID!): Producto
  pedido(id: ID!): Pedido
  pedidos(mesaId: Int, estado: EstadoPedido, limit: Int): [Pedido!]!
  resenas(limit: Int): [Resena!]!
  reportePorOrigen(desde: String, hasta: String): [ReporteOrigen!]!
  usuarios(limit: Int): [Usuario!]!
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

> **Extensión condicional exclusiva de pruebas (`NODE_ENV === 'test'`):** cuando el servidor se inicia en entorno de test (`src/graphql/servidor.ts` y `src/graphql/resolvers/test.resolvers.ts`), el esquema extiende `Mutation` con `resetear: Boolean!` y `sembrar: Boolean!` para las pruebas E2E de Playwright. Estas mutaciones **nunca** se registran en `development` ni en `production`.

---

## Ejemplos de operaciones GraphQL

Todas las operaciones del contrato de producción ([`src/graphql/schema.graphql`](src/graphql/schema.graphql)) se envían mediante `POST /graphql` con `Content-Type: application/json` (y cookie `sid` cuando requieren sesión).

### Queries

#### 1. `productos` — Listar productos del menú con filtros opcionales
- **Rol requerido:** Pública (sin sesión).
- **Origen en el frontend:** [`src/public/js/app.js`](src/public/js/app.js) (`QUERY_LISTAR_PRODUCTOS_MENU`).

```graphql
query ListarProductosMenu($filtro: FiltroProductos) {
  productos(filtro: $filtro) {
    id
    tipo
    nombre
    tamanio
    precio
    variedad {
      nombre
      descripcion
    }
  }
}
```

```json
{
  "filtro": {
    "tipo": "EXPRESO",
    "origen": "Colombia"
  }
}
```

#### 2. `producto` — Obtener el detalle de un producto por ID
- **Rol requerido:** Pública (sin sesión).
- **Origen:** según [`src/graphql/schema.graphql`](src/graphql/schema.graphql) *(no utilizada directamente por el frontend actual)*.

```graphql
query ObtenerProducto($id: ID!) {
  producto(id: $id) {
    id
    tipo
    nombre
    tamanio
    gramosCafe
    precio
    variedad {
      nombre
      descripcion
    }
  }
}
```

```json
{
  "id": "5"
}
```

#### 3. `pedido` — Consultar un pedido por ID ("Seguí tu pedido")
- **Rol requerido:** Pública (sin sesión). *(Seleccionar el campo anidado `mesa { pedidos { ... } }` exige rol `BARISTA`, `MOZO` o `ADMIN` — Falla #30).*
- **Origen en el frontend:** [`src/public/js/app.js`](src/public/js/app.js) (`QUERY_CONSULTAR_PEDIDO`).

```graphql
query ConsultarPedido($id: ID!) {
  pedido(id: $id) {
    id
    estado
    total
    creadoEn
    mesa {
      numero
    }
    items {
      cantidad
      subtotal
      producto {
        nombre
      }
    }
  }
}
```

```json
{
  "id": "1"
}
```

#### 4. `pedidos` — Listar pedidos de la cola de la barra
- **Rol requerido:** `BARISTA`, `MOZO` o `ADMIN`.
- **Origen en el frontend:** [`src/public/js/barra.js`](src/public/js/barra.js) (`QUERY_COLA_DE_LA_BARRA`).

```graphql
query ColaDeLaBarra {
  pendientes: pedidos(estado: PENDIENTE) {
    id
    estado
    creadoEn
    mesa {
      numero
    }
    items {
      cantidad
      producto {
        nombre
      }
    }
  }
  enPreparacion: pedidos(estado: EN_PREPARACION) {
    id
    estado
    creadoEn
    mesa {
      numero
    }
    items {
      cantidad
      producto {
        nombre
      }
    }
  }
}
```

```json
{}
```

#### 5. `resenas` — Listar reseñas publicadas
- **Rol requerido:** Pública (sin sesión).
- **Origen en el frontend:** [`src/public/js/app.js`](src/public/js/app.js) (`QUERY_LISTAR_RESENAS`).

```graphql
query ListarResenas {
  resenas {
    id
    autor
    texto
    puntaje
    creadaEn
  }
}
```

```json
{}
```

#### 6. `reportePorOrigen` — Reporte de ventas agrupado por origen
- **Rol requerido:** `ADMIN`.
- **Origen en el frontend:** [`src/public/js/admin.js`](src/public/js/admin.js) (`QUERY_REPORTE_POR_ORIGEN_ADMIN`).

```graphql
query ReportePorOrigenAdmin($desde: String, $hasta: String) {
  reportePorOrigen(desde: $desde, hasta: $hasta) {
    origen
    unidades
    facturado
  }
}
```

```json
{
  "desde": "2026-12-01",
  "hasta": "2026-12-31"
}
```

#### 7. `usuarios` — Listar usuarios registrados
- **Rol requerido:** `ADMIN`.
- **Origen en el frontend:** [`src/public/js/admin.js`](src/public/js/admin.js) (`QUERY_USUARIOS_ADMIN`).

```graphql
query ListarUsuariosAdmin {
  usuarios {
    id
    usuario
    rol
  }
}
```

```json
{}
```

#### 8. `yo` — Consultar el usuario de la sesión activa
- **Rol requerido:** Pública (sin sesión devuelve `null`; con sesión devuelve el usuario autenticado).
- **Origen en el frontend:** [`src/public/js/admin.js`](src/public/js/admin.js) (`QUERY_SESION_ACTUAL_ADMIN`; equivalente a `SesionActualBarra` en [`src/public/js/barra.js`](src/public/js/barra.js)).

```graphql
query SesionActualAdmin {
  yo {
    id
    usuario
    rol
  }
}
```

```json
{}
```

### Mutaciones

#### 1. `login` — Iniciar sesión y emitir cookie `sid`
- **Rol requerido:** Pública (sin sesión).
- **Origen en el frontend:** [`src/public/js/admin.js`](src/public/js/admin.js) (`MUTATION_LOGIN_ADMIN`; equivalente a `LoginBarra` en [`src/public/js/barra.js`](src/public/js/barra.js)).

```graphql
mutation LoginAdmin($usuario: String!, $contrasena: String!) {
  login(usuario: $usuario, contrasena: $contrasena) {
    id
    usuario
    rol
  }
}
```

```json
{
  "usuario": "admin",
  "contrasena": "********"
}
```

#### 2. `logout` — Cerrar sesión e invalidar la sesión en el servidor
- **Rol requerido:** Pública (invalida la sesión activa si existe y limpia la cookie `sid`).
- **Origen en el frontend:** [`src/public/js/admin.js`](src/public/js/admin.js) (`MUTATION_LOGOUT_ADMIN`; equivalente a `LogoutBarra` en [`src/public/js/barra.js`](src/public/js/barra.js)).

```graphql
mutation LogoutAdmin {
  logout
}
```

```json
{}
```

#### 3. `crearPedido` — Crear un pedido nuevo
- **Rol requerido:** Pública (sin sesión).
- **Origen en el frontend:** [`src/public/js/app.js`](src/public/js/app.js) (`MUTATION_CREAR_PEDIDO`).

```graphql
mutation CrearPedido($input: NuevoPedidoInput!) {
  crearPedido(input: $input) {
    id
    estado
    total
    creadoEn
    mesa {
      id
      numero
    }
  }
}
```

```json
{
  "input": {
    "mesaId": 4,
    "items": [
      { "productoId": "5", "cantidad": 2 },
      { "productoId": "19", "cantidad": 1 }
    ]
  }
}
```

Respuesta de ejemplo:

```json
{
  "data": {
    "crearPedido": {
      "id": "1",
      "estado": "PENDIENTE",
      "total": 17220,
      "creadoEn": "2026-12-19T15:30:00.000Z",
      "mesa": {
        "id": "4",
        "numero": 4
      }
    }
  }
}
```

#### 4. `cambiarEstadoPedido` — Avanzar o cancelar el estado de un pedido
- **Rol requerido:** `BARISTA` o `ADMIN`.
- **Origen en el frontend:** [`src/public/js/barra.js`](src/public/js/barra.js) (`MUTATION_CAMBIAR_ESTADO_PEDIDO`).

```graphql
mutation CambiarEstadoPedido($id: ID!, $estado: EstadoPedido!) {
  cambiarEstadoPedido(id: $id, estado: $estado) {
    id
    estado
  }
}
```

```json
{
  "id": "1",
  "estado": "EN_PREPARACION"
}
```

#### 5. `crearResena` — Publicar una reseña
- **Rol requerido:** Cualquier usuario autenticado (`CLIENTE`, `MOZO`, `BARISTA` o `ADMIN`).
- **Origen en el frontend:** [`src/public/js/app.js`](src/public/js/app.js) (`MUTATION_CREAR_RESENA`).

```graphql
mutation CrearResena($texto: String!, $puntaje: Int!) {
  crearResena(texto: $texto, puntaje: $puntaje) {
    id
    autor
    texto
    puntaje
    creadaEn
  }
}
```

```json
{
  "texto": "Excelente espresso de Colombia y muy buena atención.",
  "puntaje": 5
}
```

#### 6. `cambiarRol` — Modificar el rol de otro usuario
- **Rol requerido:** `ADMIN` *(un administrador no puede modificar su propio rol — Falla #19)*.
- **Origen en el frontend:** [`src/public/js/admin.js`](src/public/js/admin.js) (`MUTATION_CAMBIAR_ROL_ADMIN`).

```graphql
mutation CambiarRolAdmin($usuarioId: ID!, $rol: Rol!) {
  cambiarRol(usuarioId: $usuarioId, rol: $rol) {
    id
    usuario
    rol
  }
}
```

```json
{
  "usuarioId": "4",
  "rol": "BARISTA"
}
```

#### 7. `probarConexion` — Comprobar conectividad contra un host de la lista blanca
- **Rol requerido:** `ADMIN`.
- **Origen en el frontend:** [`src/public/js/admin.js`](src/public/js/admin.js) (`MUTATION_PROBAR_CONEXION_ADMIN`).

```graphql
mutation ProbarConexionAdmin($host: String!) {
  probarConexion(host: $host)
}
```

```json
{
  "host": "127.0.0.1"
}
```

---

## Video demostrativo

<!-- Sección reservada para Ola 5 — Julieta Dabús (docs/024-cierre-dabus) -->
