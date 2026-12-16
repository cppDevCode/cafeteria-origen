# Especificación 007 — Pantalla Cola de la Barra (`barra.html`) y Entorno Test (`resetear` / `sembrar`)

## 1. Contexto y Objetivo

Esta especificación corresponde a la **Rama 1.7 (`feat/007-frontend-cola-barra`)** dentro de la **Ola 4** del equipo (Integrante 1 — Alejandro Lucas Baldres), sobre la base de `develop` (`de2cb5b`), donde ya están integradas las ramas `001`–`006`, `008`–`015`, `016`, `017` y `019`.

Tiene dos objetivos cohesivos e indispensables para la operación diaria de la barra y la ejecución determinística de los recorridos Playwright E2E (`021`):

1. **Pantalla de Cola de la Barra (`src/public/barra.html`, `src/public/js/barra.js` y estilos complementarios en `src/public/css/styles.css`):**
   - Al cargar, consulta `query SesionActualBarra { yo { id usuario rol } }` mediante `consultar()` de `src/public/js/graphql.js` (único módulo del frontend autorizado a invocar `fetch`).
   - Evalúa el estado de sesión y RBAC en la interfaz:
     - Si `yo === null`, muestra el formulario de inicio de sesión (`#vista-login`) que ejecuta `mutation LoginBarra($usuario: String!, $contrasena: String!)`.
     - Si `yo.rol === 'CLIENTE'`, muestra un aviso claro de permisos insuficientes (`#vista-sin-permisos`) sin iniciar el refresco automático ni consultar la cola.
     - Si `yo.rol === 'MOZO'`, muestra la cola en modo solo lectura (sin botones de cambio de estado, coherente con las reglas de `015-cola-de-la-barra-api`).
     - Si `yo.rol === 'BARISTA' || yo.rol === 'ADMIN'`, habilita la vista operativa completa (`#vista-barra`).
   - Obtiene las colas `PENDIENTE` y `EN_PREPARACION` en **una sola consulta GraphQL nombrada** (`query ColaDeLaBarra`) con alias `pendientes: pedidos(estado: PENDIENTE)` y `enPreparacion: pedidos(estado: EN_PREPARACION)`, cumpliendo:
     - Límites AST: `2 <= 5` alias (`limiteDeAlias`), profundidad `4 <= 6` (`limiteDeProfundidad`) y costo estático `630 <= 1000` (`limiteDeCosto`).
     - Selección mínima (*No Overfetching*): pide únicamente `id`, `estado`, `creadoEn`, `mesa { numero }` e `items { cantidad producto { nombre } }` — sin solicitar `gramosCafe`, `variedad`, `tamanio`, `subtotal` ni `total`.
   - Muestra para cada pedido su identificador, destino (`"Mesa N"` si `mesa` existe o `"Barra"` si `mesa` es `null`), lista de ítems con cantidades y acciones permitidas según estado:
     - En `PENDIENTE`: botones **Iniciar preparación** (`EN_PREPARACION`) y **Cancelar** (`CANCELADO`).
     - En `EN_PREPARACION`: botón **Marcar listo** (`LISTO`).
   - Al presionar un botón de avance o cancelación, ejecuta `mutation CambiarEstadoPedido($id: ID!, $estado: EstadoPedido!)`, muestra feedback mediante `textContent`, mantiene visible la sección **Listos recientemente** (`#lista-listos`) con badge `LISTO` cuando un pedido pasa a `LISTO` (requerido para el recorrido E2E de `021`), y refresca la cola.
   - Ante cualquier error (`ErrorGraphQL` aun con HTTP `200`, error HTTP o fallo de red), muestra `errors[0].message` (o mensaje de conexión seguro) en `#barra-feedback` usando `textContent` y **conserva intacta la cola visible**.
   - Activa un refresco automático cada **10 segundos** (`INTERVALO_REFRESCO_MS = 10_000`) evitando solapar peticiones concurrentes, y detiene el temporizador al cerrar sesión (`mutation LogoutBarra`).
   - Cero `fetch` en `barra.js`, cero referencias a `/api/`, cero `innerHTML`/`outerHTML`/`document.write` y cero scripts, estilos o manejadores `on*=` inline en `barra.html` (estricto cumplimiento de CSP y `XSS-01`).

2. **Mutaciones exclusivas de entorno de test (`resetear` y `sembrar`):**
   - Extiende el esquema únicamente en memoria para `NODE_ENV === 'test'` mediante `TYPE_DEFS_TEST` y `src/graphql/resolvers/test.resolvers.ts` registrados en `src/graphql/servidor.ts` (con instancia perezosa aislada `promesaMiddlewareTest` en `crearMiddlewareGraphQL()` y guard `esEntornoTest()` en `src/graphql/seguridad.ts` + verificación defensiva dentro de cada resolver).
   - **No modifica `src/graphql/schema.graphql`:** en `NODE_ENV === 'development'` y `NODE_ENV === 'production'`, `resetear` y `sembrar` **no existen en el esquema** ni aparecen en introspección.
   - Delega la persistencia en `src/services/test-entorno.service.ts` (resolvers delgados sin SQL directo):
     - `resetearEntornoTest()`: limpia `sesiones.clear()` (`src/middleware/sesion.ts`), reinicia el contador de fuerza bruta (`reiniciarRateLimitLogin()`), en `pg-mem` restaura el snapshot limpio (`restaurarBaseMemoria()` en `src/db.ts`), y en PostgreSQL real elimina filas en orden seguro de claves foráneas (`pedido_items` → `pedidos` → `comentarios` → `mesas` → `productos` → `usuarios`) usando únicamente permisos `DELETE` compatibles con `origen_app` (Falla #24, sin `TRUNCATE` ni `ALTER SEQUENCE`).
     - `sembrarEntornoTest()`: siembra de forma idempotente y determinística `10` mesas con `id = numero` (`1..10`, manteniendo sincronía con `<select id="pedido-mesa">` de `index.html` tanto en `pg-mem` como en PostgreSQL real con `origen_app`), los `5` usuarios de `USUARIOS_INICIALES` (hasheados con `bcryptjs` costo 12 y restaurando `rol`/`nombre`/`password`) y los `20` productos de `CATALOGO` (`18` cafés y `2` productos de pastelería, con `activo = TRUE`), dejando `pedidos` y `comentarios` limpios para E2E determinísticos.

### Dependencias y alcance con otras ramas

| Componente / Dependencia | Estado / Rama responsable |
|---|---|
| Apollo Server 4, `contexto.ts`, `seguridad.ts`, `pg-mem` | Ya integrada en `develop` (`001`) |
| `login`, `logout`, `yo` y gestión de cookie `sid` (`sesion.ts`) | Ya integrada en `develop` (`002`) |
| `DataLoader` sin N+1 (`Pedido.mesa`, `Pedido.items`, `ItemPedido.producto`) | Ya integrada en `develop` (`003`) |
| Bloqueo de introspección/Sandbox en producción (Falla #25) | Ya integrada en `develop` (`004`) |
| Límite de `5` alias (Falla #26) y `rate-limit.ts` | Ya integrada en `develop` (`005`) |
| `allowBatchedHttpRequests: false` + `csrfPrevention: true` (Falla #29 / #8) | Ya integrada en `develop` (`006`) |
| `limiteDeProfundidad(6)` y `limiteDeCosto(1000)` | Ya integrada en `develop` (`012`, `013`) |
| Cliente único `src/public/js/graphql.js` (`consultar`, `ErrorGraphQL`) y enlace `/barra.html` | Ya integrada en `develop` (`014`) |
| `Query.pedidos` y `Mutation.cambiarEstadoPedido` + máquina de estados | Ya integrada en `develop` (`015`) |
| `Mesa.pedidos` + Falla #30 *(no requerida por `007`)* | Rama paralela `018` *(Julieta)* |
| Pantalla `barra.html`/`barra.js` + `resetear`/`sembrar` (`NODE_ENV=test`) | `feat/007-frontend-cola-barra` *(esta rama)* |
| Limpieza REST + límite `100kb` (Falla #32) | Siguiente en Ola 4 (`020`, Julieta) |
| Migración `admin.js` + Playwright E2E completo consumiendo `resetear`/`sembrar` y `barra.html` | Cierre de Ola 4 (`021`, Julieta) |

---

## 2. Contrato SDL y Operaciones GraphQL

### 2.1 Extensión SDL exclusiva de `NODE_ENV === 'test'`

`src/graphql/schema.graphql` **no se modifica**. Cuando `NODE_ENV === 'test'`, `src/graphql/servidor.ts` anexa al esquema en memoria la extensión `TYPE_DEFS_TEST` definida en `src/graphql/resolvers/test.resolvers.ts`:

```graphql
extend type Mutation {
  resetear: Boolean!
  sembrar: Boolean!
}
```

### 2.2 Operaciones GraphQL nombradas de `src/public/js/barra.js`

```graphql
query SesionActualBarra {
  yo {
    id
    usuario
    rol
  }
}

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

mutation CambiarEstadoPedido($id: ID!, $estado: EstadoPedido!) {
  cambiarEstadoPedido(id: $id, estado: $estado) {
    id
    estado
  }
}

mutation LoginBarra($usuario: String!, $contrasena: String!) {
  login(usuario: $usuario, contrasena: $contrasena) {
    id
    usuario
    rol
  }
}

mutation LogoutBarra {
  logout
}
```

---

## 3. Criterios de Aceptación (Dado / Cuando / Entonces)

- **CA-1 (Carga única de la cola en `barra.html` mediante `ColaDeLaBarra` y cliente único `graphql.js`):**  
  **Dada** la pantalla `src/public/barra.html` (`src/public/js/barra.js`) abierta con una sesión activa de rol `BARISTA` o `ADMIN`,  
  **Cuando** carga la vista operativa o se refresca la cola,  
  **Entonces** invoca `consultar()` de `src/public/js/graphql.js` con **una sola consulta nombrada** (`query ColaDeLaBarra`) que solicita `pendientes: pedidos(estado: PENDIENTE)` y `enPreparacion: pedidos(estado: EN_PREPARACION)` con `id`, `estado`, `creadoEn`, `mesa { numero }` e `items { cantidad producto { nombre } }` (selección mínima sin `gramosCafe`, `variedad`, `tamanio`, `subtotal` ni `total`, y respetando los límites AST: 2 alias, profundidad 4 y costo 630), muestra `"Mesa N"` cuando `mesa` existe o `"Barra"` cuando `mesa` es `null`, y renderiza todo texto dinámico exclusivamente mediante `textContent` y nodos DOM.

- **CA-2 (Avance de estado con `CambiarEstadoPedido`, resiliencia ante errores y refresco cada 10 s):**  
  **Dado** un pedido visible en la cola de `barra.html` (en `PENDIENTE` o `EN_PREPARACION`),  
  **Cuando** la barista o administradora acciona el botón de transición correspondiente (`Iniciar preparación` → `EN_PREPARACION`, `Cancelar` → `CANCELADO`, o `Marcar listo` → `LISTO`),  
  **Entonces** `barra.js` ejecuta `mutation CambiarEstadoPedido($id: ID!, $estado: EstadoPedido!)` vía `consultar()` con variables tipadas, registra el pedido en la sección **Listos recientemente** (`#lista-listos`) cuando alcanza `LISTO`, muestra la confirmación mediante `textContent` y refresca la cola; si la mutación o consulta devuelve error (incluso HTTP `200` con `body.errors` o fallo de red), muestra `errors[0].message` (o mensaje de conexión seguro) en `#barra-feedback` vía `textContent` y conserva intacta la cola visible; además, mientras la sesión autorizada permanezca activa, programa un refresco automático cada `10 000 ms` (`INTERVALO_REFRESCO_MS = 10_000`) sin solapar llamadas en curso y detiene el temporizador al cerrar sesión.

- **CA-3 (Mutaciones `resetear` y `sembrar` determinísticas solo en `NODE_ENV=test` y ausentes en `development`/`production`):**  
  **Dado** el servidor GraphQL ejecutándose con `NODE_ENV=test`,  
  **Cuando** se invocan `mutation { resetear }` y `mutation { sembrar }`,  
  **Entonces**:
  1. `resetear` devuelve `true`, limpia sesiones activas, reinicia los contadores de `rate-limit.ts` y vacía las tablas del dominio de forma compatible con `pg-mem` y con privilegios mínimos de `origen_app` (sin `TRUNCATE` ni `ALTER SEQUENCE`);
  2. `sembrar` devuelve `true` de forma idempotente dejando exactamente `5` usuarios de `USUARIOS_INICIALES` (con contraseñas hasheadas y roles restaurados), `20` productos activos de `CATALOGO` (`18` cafés y `2` pastelerías) y `10` mesas con `id = numero` (`1..10`), sin pedidos ni comentarios previos;
  **Y cuando** `NODE_ENV` es `'production'` o `'development'`, **Entonces** `resetear` y `sembrar` **no existen en el esquema GraphQL**, no aparecen en `__type(name: "Mutation")` y cualquier intento de invocarlas es rechazado en validación con `GRAPHQL_VALIDATION_FAILED` (en producción con mensaje genérico sin `"Did you mean"`).

- **CA-4 (Control de acceso por rol en `barra.html`, entrega estática bajo CSP y auditoría XSS/transporte):**  
  **Dado** el módulo `src/public/js/barra.js` y la página `src/public/barra.html`,  
  **Cuando** se evalúan según sesión/rol y se sirven por Express (`GET /barra.html`, `GET /js/barra.js`),  
  **Entonces**:
  1. si `yo === null`, muestra `#vista-login` sin consultar `ColaDeLaBarra` ni iniciar polling, y autentica vía `mutation LoginBarra`;
  2. si `yo.rol === 'CLIENTE'`, muestra `#vista-sin-permisos` sin consultar `ColaDeLaBarra` ni iniciar polling;
  3. si `yo.rol === 'MOZO'`, permite visualizar la cola sin renderizar botones de cambio de estado;
  4. Express sirve `/barra.html` y `/js/barra.js` con HTTP `200`, `barra.html` carga `<script type="module" src="/js/barra.js"></script>` sin scripts, estilos ni atributos `on*=` inline, y la auditoría estática confirma cero `fetch`, cero `/api/`, cero `innerHTML`/`outerHTML`/`document.write` en `barra.js`.

- **CA-5 (Compatibilidad integral con tipado estricto, suites existentes y controles de seguridad):**  
  **Dada** la base completa del repositorio tras la implementación de la rama `007`,  
  **Cuando** se ejecutan `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad` y `npm run check:security`,  
  **Entonces** todos finalizan en verde con cero ocurrencias de `any` y `37/37` controles críticos aprobados en `check:security`.

---

## 4. Casos de Error Esperados

| Escenario | Comportamiento / `extensions.code` | Mensaje / Salida esperada |
|---|---|---|
| Invocación de `resetear` o `sembrar` en `NODE_ENV=development` | `GRAPHQL_VALIDATION_FAILED` | Rechazada antes de ejecutar resolvers porque las mutaciones no forman parte del esquema. |
| Invocación de `resetear` o `sembrar` en `NODE_ENV=production` | `GRAPHQL_VALIDATION_FAILED` | `"La consulta GraphQL no es válida."` (sin `"Did you mean"` ni revelación de campos). |
| Llamada directa al resolver `testResolvers.Mutation.resetear` / `sembrar` fuera de `NODE_ENV=test` | `FORBIDDEN` | `"Las mutaciones de prueba solo están habilitadas en entorno de test."` |
| `ColaDeLaBarra` sin sesión activa o con rol `CLIENTE` | `UNAUTHENTICATED` / `FORBIDDEN` | `"Necesitás iniciar sesión para realizar esta operación."` / `"No tenés permisos para realizar esta operación."` |
| `CambiarEstadoPedido` con transición inválida, `id` inexistente o rol `MOZO`/`CLIENTE` | `BAD_USER_INPUT` / `NOT_FOUND` / `FORBIDDEN` | `ErrorGraphQL` capturado por `barra.js`; muestra `errors[0].message` con `textContent` en `#barra-feedback` sin borrar la cola. |
| Error de red o servidor inaccesible en `barra.js` | `TypeError` / `ErrorGraphQL` | Muestra `"Error de conexión con el servidor."` (o `err.message`) en `#barra-feedback` con `textContent` y conserva la cola previa. |
| Credenciales incorrectas en `LoginBarra` | `UNAUTHENTICATED` | `"Usuario o contraseña incorrectos."` mostrado con `textContent` en `#login-feedback`. |

---

## 5. Trazabilidad con el Plan del Equipo

| Requisito de `docs/Planificacion.md` (Rama 1.7) y `021` E2E | Criterio en esta spec |
|---|---|
| `CA-1` (plan): `barra.html` con sesión `BARISTA`/`ADMIN` pide en una sola consulta nombrada (`ColaDeLaBarra`) `PENDIENTE` y `EN_PREPARACION` con ítems, cantidades y mesa (o `"Barra"` si `null`) usando `consultar()` y `textContent` | `CA-1`, `CA-4` |
| `CA-2` (plan): botón avanzar estado ejecuta `mutation CambiarEstadoPedido`, refresca vista y actualiza cola automáticamente cada 10 segundos | `CA-2` |
| `CA-3` (plan): en `NODE_ENV=test`, `resetear` y `sembrar` reinician/cargan datos determinísticos para E2E; en `NODE_ENV=production` (y `development`) no existen en el esquema | `CA-3` |
| Preparación para `021` E2E (`CA-3` de Rama 3.7): visibilidad de pedido avanzado hasta `LISTO` en `barra.html` y mesas `1..10` sembradas con `id = numero` | `CA-2`, `CA-3` |
| Calidad, tipado estricto y seguridad (`AGENTS.md` §3, §6 y §7) | `CA-4`, `CA-5` |
