# Plan de División Equitativa y Guía Paso a Paso con SDD + TDD — TP Final Cafetería Origen

**Proyecto:** TP Final · Cafetería Origen: de REST a GraphQL (Programación IV · TUP · UTN FRBB)  
**Repositorio base:** `cafeteria-origen` (partiendo del cierre del TP4 en rama `develop` con las 24 fallas corregidas)  
**Herramienta SDD unificada del equipo:** **Spec-Kit** (`specs/NNN-nombre/` con `spec.md`, `plan.md` y `tasks.md`)  
**Meta de calificación:** **10/10** (Rúbrica base completa + Rúbrica de Agentes IA con SDD y TDD trazable)

---

## 1. Preparación Inicial sobre este Repositorio (Antes del Commit #1)

Antes de abrir la primera rama funcional, los 3 integrantes deben verificar estos tres puntos sobre el estado actual del repositorio:

### 1.1 Verificación en verde del TP4 y creación de rama principal
1. Correr sobre la base actual del TP4:
   ```bash
   npm run typecheck
   npm test
   npm run test:seguridad
   npm run check:security
   ```
2. Asegurar que `main` esté sincronizada exactamente con el commit final del TP4 (`88d52e5` de `develop`), de modo que todas las Pull Requests del TP Final se abran contra `main` (tal como exige la consigna en la sección *Entrega*).

### 1.2 Unificación de identidad Git por integrante (Crítico para el conteo en GitHub)
En el historial del TP4 (`git shortlog -sne`) cada integrante registró commits con dos correos distintos (correo personal + `noreply` de GitHub). Para que GitHub Insights y la cátedra contabilicen **exactamente la misma cantidad de commits bajo un único autor por persona**, cada integrante debe ejecutar en su clon local antes de empezar:

```bash
# Integrante 1 — Alejandro Lucas Baldres
git config user.name "Alejandro Lucas Baldres"
git config user.email "alejandro.baldres@gmail.com"

# Integrante 2 — Marianela Belardinelli
git config user.name "Marianela Belardinelli"
git config user.email "belardinelli.marianela@gmail.com"

# Integrante 3 — Julieta Dabús
git config user.name "Julieta Dabús"
git config user.email "julietadabus@hotmail.com"
```

### 1.3 Estrategia de Merge en GitHub para no alterar la paridad de commits
Si se usa *"Create a merge commit"* en GitHub, quien presiona el botón suma `+1` commit extra de merge a su cuenta, rompiendo la igualdad matemática entre integrantes.
- **Regla del repositorio:** Configurar en GitHub *Settings → Pull Requests* únicamente **"Allow rebase merging"** (deshabilitando *Merge commits* y *Squash merging*).
- **Beneficio doble:**
  1. Se conserva intacta la secuencia lineal de TDD en `main` (`spec` → `test (rojo)` → `feat (verde)`).
  2. Ningún merge agrega commits artificiales: **cada integrante queda con exactamente 24 commits**.

---

## 2. División Equitativa de Trabajo y Paridad Exacta de Commits

La carga total del TP Final comprende **10 funcionalidades de API GraphQL** + **8 fallas nuevas de seguridad (#25 a #32)** + **3 bloques de Frontend/E2E** = **21 unidades SDD**, más **3 bloques de cierre documental y evidencia de IA** = **24 Pull Requests en total**.

Esto permite una simetría matemática perfecta entre los 3 integrantes, dando continuidad natural a los dominios que cada uno trabajó en el TP4:

| Métrica de Equidad | Integrante 1: Alejandro Baldres | Integrante 2: Marianela Belardinelli | Integrante 3: Julieta Dabús | Total Equipo |
|---|:---:|:---:|:---:|:---:|
| **Funcionalidades GraphQL (1 a 10)** | 3 (`F1`, `F8`, `F10`) | 4 (`F2`, `F3`, `F4`, `F5`) | 3 (`F6`, `F7`, `F9`) | **10** |
| **Fallas nuevas GraphQL (25 a 32)** | 3 (`#25`, `#26`, `#29`) | 2 (`#27`, `#28`) | 3 (`#30`, `#31`, `#32`) | **8** |
| **Unidades Backend (Funcs + Fallas)** | **6** | **6** | **6** | **18** |
| **Unidades Frontend + E2E** | 1 (`barra.html` + test seed) | 1 (`graphql.js` + `app.js`) | 1 (`admin.js` + Playwright E2E) | **3** |
| **Carpetas SDD (`specs/NNN-nombre/`)** | **7** | **7** | **7** | **21** |
| **Ramas / PRs creados** | **8** (7 SDD + 1 Docs) | **8** (7 SDD + 1 Docs) | **8** (7 SDD + 1 Docs) | **24** |
| **PRs revisados (rotación cruzada)** | **8** (revisa a Marianela) | **8** (revisa a Julieta) | **8** (revisa a Alejandro) | **24** |
| **Sesiones IA exportadas (`docs/sesiones/`)** | **1** (Especificación) | **1** (Implementación TDD) | **1** (Seguridad GraphQL) | **3** |
| **Entradas críticas en `USO-DE-IA.md`** | **2** | **2** | **2** | **6** (mín. 5) |
| **TOTAL DE COMMITS EXACTOS** | **24 commits** | **24 commits** | **24 commits** | **72 commits** |

### 2.1 Desglose de la Fórmula de Commits por Integrante
- **7 Ramas SDD × 3 commits obligatorios** (`1. spec:` + `2. test: (rojo)` + `3. feat: (verde)`) = **21 commits**.
- **1 Rama de Documentación y Evidencia IA × 3 commits atómicos** (`SEGURIDAD-GRAPHQL.md` + `USO-DE-IA.md` y sesión exportada + `README.md` / `REST-VS-GRAPHQL.md`) = **3 commits**.
- **Total individual:** `21 + 3 = 24 commits` cada uno (`33.33%` exacto de participación por integrante).

> **¿Qué pasa si durante una rama hace falta un `refactor:` o corregir una `spec:`?**  
> Si un integrante suma 1 commit adicional justificado (por ejemplo `refactor:` en una rama compleja o `spec:` para corregir un criterio antes de ajustar un test), los otros dos integrantes aplican 1 commit equivalente de `refactor:` genuino en su rama más densa (ej. DataLoader, Pedidos o Administración), manteniendo `25 / 25 / 25`.

---

## 3. Olas de Integración (Orden de Merge para Cero Conflictos)

Para evitar bloqueos o pisarse archivos compartidos (`schema.graphql`, `seguridad.ts`, `app.ts`), las 24 ramas se integran en **5 olas secuenciales**:

| Ola | Ramas que se desarrollan e integran a `main` | Responsable | Revisor PR |
|:---:|---|---|---|
| **Ola 1** *(Fundación)* | `feat/001-endpoint-unico-graphql` *(crea Apollo 4, Vitest, Codegen, `AGENTS.md`, `schema.graphql` base, `contexto.ts`, `errores.ts`)* | Alejandro | Julieta |
| **Ola 2** *(Dominio y Resolvers Core — Paralelo)* | `feat/002-sesion-login-logout-yo` (`usuario.resolvers.ts`)<br>`feat/008-catalogo-con-filtros` → `feat/009-precio-del-dominio` (`producto.resolvers.ts`)<br>`feat/010-crear-pedido` → `feat/011-seguir-un-pedido` (`pedido.resolvers.ts`, `mesa.resolvers.ts`)<br>`feat/016-resenas` (`resena.resolvers.ts`) → `feat/017-administracion` (`admin.resolvers.ts`) → `feat/015-cola-de-la-barra-api` | Alejandro<br>Marianela<br>Marianela<br>Julieta | Julieta<br>Alejandro<br>Alejandro<br>Marianela |
| **Ola 3** *(DataLoader y Seguridad #25 a #31 — Paralelo)* | `feat/003-dataloader-sin-n-mas-1` (`loaders.ts`)<br>`feat/004-falla-25-introspeccion` · `feat/005-falla-26-alias` · `feat/006-falla-29-batching-csrf`<br>`feat/012-falla-27-profundidad` · `feat/013-falla-28-costo`<br>`feat/018-falla-30-auth-campo` · `feat/019-falla-31-sugerencias` | Alejandro<br>Alejandro<br>Marianela<br>Julieta | Julieta<br>Julieta<br>Alejandro<br>Marianela |
| **Ola 4** *(Frontend, Limpieza REST y E2E)* | 1º `feat/014-frontend-sitio-publico` *(crea `graphql.js` y migra `app.js`)*<br>2º `feat/007-frontend-cola-barra` *(crea `barra.html`/`barra.js` + `resetear`/`sembrar`)*<br>3º `feat/020-falla-32-tamano-y-limpieza-rest` *(límite 100kb, borra rutas REST viejas, adapta `check:security`)*<br>4º `feat/021-frontend-admin-y-e2e` *(migra `admin.js` + Playwright E2E completo)* | Marianela<br>Alejandro<br>Julieta<br>Julieta | Alejandro<br>Julieta<br>Marianela<br>Marianela |
| **Ola 5** *(Documentación y Cierre)* | `docs/022-cierre-baldres`<br>`docs/023-cierre-belardinelli`<br>`docs/024-cierre-dabus` | Alejandro<br>Marianela<br>Julieta | Julieta<br>Alejandro<br>Marianela |

---

## 4. Metodología SDD + TDD: El Ciclo Exacto en Cada Rama

Cada una de las 21 ramas SDD sigue **exactamente los mismos 6 pasos operativos**:

### Paso 1 — Crear la rama desde `main` actualizado
```bash
git checkout main && git pull origin main
git checkout -b feat/NNN-nombre-funcionalidad
```

### Paso 2 — Fase SDD: Especificar con Spec-Kit y hacer el Commit #1 (`spec:`)
Pedir al agente IA (que ya lee automáticamente `AGENTS.md`) que ayude a redactar los 3 archivos dentro de `specs/NNN-nombre-funcionalidad/`:

1. **`specs/NNN-nombre/spec.md`**:
   - Resumen funcional y reglas de dominio.
   - Fragmento exacto de SDL en `src/graphql/schema.graphql`.
   - Criterios de aceptación numerados en formato **Dado / Cuando / Entonces**:
     - `CA-1: Dado ... Cuando ... Entonces ...`
     - `CA-2: Dado ... Cuando ... Entonces ...`
   - Tabla de casos de error con su `extensions.code` (`BAD_USER_INPUT`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `TOO_MANY_REQUESTS`) y mensaje esperado en castellano.
2. **`specs/NNN-nombre/plan.md`**:
   - Diseño técnico: archivos de resolvers a tocar, qué función de `src/services/` se invoca, qué `DataLoader` interviene, esquema `zod` exacto y riesgos/controles de seguridad.
3. **`specs/NNN-nombre/tasks.md`**:
   - Checklist de tareas chicas, indicando para cada una el archivo y nombre del test que la verifica.

Hacer el commit de especificación y subir la rama abriendo el Pull Request en GitHub:
```bash
git add specs/NNN-nombre-funcionalidad/
git commit -m "spec: especificar NNN-nombre-funcionalidad" -m "Co-Authored-By: <Agente> <noreply@agent>"
git push -u origin feat/NNN-nombre-funcionalidad
```

### Paso 3 — Revisión Humana de la Especificación en el PR (Obligatorio antes del código)
- El integrante revisor asignado entra al Pull Request en GitHub, audita `spec.md`, `plan.md` y `tasks.md` verificando que no falten bordes de validación ni controles de rol, y deja una revisión/comentario explícito:  
  > *"Especificación revisada y aprobada. Criterios CA verificables y controles de seguridad completos. Adelante con TDD."*
- **Importante:** Queda registrado el *timestamp* del comentario en el PR **antes** del commit de tests y código, cumpliendo al 100% la rúbrica de SDD (30 puntos).

### Paso 4 — Fase TDD Roja: Generar Tests que Fallan y hacer el Commit #2 (`test: ... (rojo)`)
Pedir al agente:
> *"Basándote únicamente en `specs/NNN-nombre/spec.md` y `AGENTS.md`, escribí los tests automatizados para cada criterio `CA-1`, `CA-2`... nombrando cada `it()` con el prefijo `'CA-X: ...'`. No implementes todavía el código de producción."*

Verificar localmente que los tests **compilan pero fallan** por falta de implementación (rojo genuino):
```bash
npm test   # (o npm run test:seguridad / npm run test:e2e según corresponda) -> DEBE FALLAR EN ROJO
git add tests/
git commit -m "test: NNN-nombre-funcionalidad (rojo)" -m "Co-Authored-By: <Agente> <noreply@agent>"
git push
```

### Paso 5 — Fase TDD Verde: Implementar Código Limpio y hacer el Commit #3 (`feat: ... (verde)`)
Pedir al agente:
> *"Implementá el código mínimo y limpio siguiendo `specs/NNN-nombre/plan.md` y `AGENTS.md` para poner todos los tests en verde. Recordá: prohibido `any`, resolvers delgados delegando en `services/`, consultas SQL parametrizadas y prohibido modificar los tests."*

Ejecutar la batería completa de control de calidad antes de commitear:
```bash
npm run codegen
npm run typecheck
npm test
npm run test:seguridad
npm run check:security
```
Cuando todo esté **en verde**:
```bash
git add src/ package.json codegen.ts # (según archivos de implementación)
git commit -m "feat: NNN-nombre-funcionalidad (verde)" -m "Co-Authored-By: <Agente> <noreply@agent>"
git push
```

### Paso 6 — Aprobación Final del PR y Rebase Merge
- El revisor verifica el historial (`spec` → `test (rojo)` → `feat (verde)`), aprueba el PR (*Approve*) y se integra con **Rebase and merge** en `main`.

---

## 5. Paso a Paso Detallado — Integrante 1: Alejandro Lucas Baldres (24 Commits)

**Rol en el equipo:** Infraestructura Apollo Server 4 + Sesiones/Auth GraphQL + Performance `DataLoader` + Seguridad (#25, #26, #29 y CSRF) + Pantalla `barra.html` y mutaciones de test.  
**Revisor de todos sus PRs:** Julieta Dabús.  
**PRs que Alejandro revisa:** Los 8 PRs de Marianela Belardinelli.

---

### Rama 1.1: `feat/001-endpoint-unico-graphql` (Funcionalidad 1 — Ola 1)
- **Carpeta SDD:** `specs/001-endpoint-unico-graphql/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dado el servidor levantado, cuando se envía una query válida a `POST /graphql` con `Content-Type: application/json`, entonces responde HTTP 200 con `{ data }`.
  - `CA-2`: Dada una mutación GraphQL, cuando se intenta enviar mediante `GET /graphql?query=mutation...`, entonces el servidor la rechaza y nunca ejecuta mutaciones por `GET`.
  - `CA-3`: Dado un error no previsto en un resolver, cuando `formatError` formatea la salida, entonces devuelve `extensions.code: "INTERNAL_SERVER_ERROR"` con mensaje genérico en castellano sin filtrar `stack` ni detalles SQL (Fallas #21–#22 TP4).
  - `CA-4`: Dado el endpoint `GET /api/salud`, cuando Docker consulta el healthcheck, entonces sigue respondiendo `{ ok: true }`.
- **Qué implementa:**
  - Incorporación de `AGENTS.md` en la raíz, fijación de versiones exactas en `package.json` (`@apollo/server`, `graphql`, `@graphql-codegen/*`, `zod`, `dataloader`, `vitest`, `pg-mem`, `@playwright/test`), `codegen.ts` y `vitest.config.ts` (con adaptador DB de test para que `npm test` corra sin Docker).
  - Creación de `src/graphql/schema.graphql` (contrato SDL de referencia completo), `src/graphql/contexto.ts` (leyendo `obtenerSesion(req)`), `src/graphql/seguridad.ts` (`formatError` y clases/helpers de error tipados) y montaje de `expressMiddleware` en `src/app.ts` sobre `/graphql`.
- **Commits (3):**
  1. `spec: 001-endpoint-unico-graphql`
  2. `test: 001-endpoint-unico-graphql (rojo)`
  3. `feat: 001-endpoint-unico-graphql (verde)`

### Rama 1.2: `feat/002-sesion-login-logout-yo` (Funcionalidad 8 — Ola 2)
- **Carpeta SDD:** `specs/002-sesion-login-logout-yo/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dado un usuario registrado, cuando ejecuta `mutation Login` con credenciales válidas, entonces `crearSesion` emite la cookie `sid` (`HttpOnly`, `SameSite=lax`, `Secure` en prod) y devuelve `{ id, usuario, rol }`.
  - `CA-2`: Dado un intento de login con usuario inexistente o contraseña errónea, cuando ejecuta `login`, entonces devuelve exactamente el mismo mensaje genérico con `UNAUTHENTICATED` (Falla #17 TP4).
  - `CA-3`: Dada una sesión activa, cuando consulta `query Yo`, entonces devuelve el usuario actual; si no hay sesión o venció el TTL, devuelve `null`.
  - `CA-4`: Dada una sesión activa, cuando ejecuta `mutation Logout`, entonces destruye la sesión en el almacén del servidor (`destruirSesion`), limpia la cookie `sid` y devuelve `true` (Falla #16 TP4).
- **Qué implementa:**
  - `src/graphql/resolvers/usuario.resolvers.ts` reutilizando `usuarios.service.ts` y `src/middleware/sesion.ts` + validación `zod`.
  - Migración de `tests/auth.test.ts` y `tests/seguridad-login.test.ts` a `/graphql`.
- **Commits (3):**
  4. `spec: 002-sesion-login-logout-yo`
  5. `test: 002-sesion-login-logout-yo (rojo)`
  6. `feat: 002-sesion-login-logout-yo (verde)`

### Rama 1.3: `feat/003-dataloader-sin-n-mas-1` (Funcionalidad 10 — Ola 3)
- **Carpeta SDD:** `specs/003-dataloader-sin-n-mas-1/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dada una base con 20 pedidos con múltiples ítems, productos y mesas, cuando se ejecuta una consulta pidiendo los 20 pedidos con `mesa { numero }` e `items { cantidad subtotal producto { nombre precio } }`, entonces el número total de consultas SQL a la base es constante (`<= 4` queries por lotes con `WHERE id = ANY($1)`) y nunca proporcional a los 20 pedidos.
  - `CA-2`: Dadas dos peticiones GraphQL independientes, cuando cada una resuelve entidades con `DataLoader`, entonces no comparten caché entre peticiones distintas.
- **Qué implementa:**
  - Funciones batch parametrizadas en `catalogo.service.ts` y `pedidos.service.ts` (`obtenerProductosPorIds`, `obtenerMesasPorIds`, `obtenerItemsPorPedidoIds`, `obtenerPedidosPorMesaIds`).
  - `src/graphql/loaders.ts` conectado a `src/graphql/contexto.ts` y cableado en resolvers relacionales.
  - Test de integración espiando `db.query` que cuenta exactamente las sentencias SQL ejecutadas.
- **Commits (3):**
  7. `spec: 003-dataloader-sin-n-mas-1`
  8. `test: 003-dataloader-sin-n-mas-1 (rojo)`
  9. `feat: 003-dataloader-sin-n-mas-1 (verde)`

### Rama 1.4: `feat/004-falla-25-introspeccion` (Falla #25 — Ola 3)
- **Carpeta SDD:** `specs/004-falla-25-introspeccion/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dado `NODE_ENV=production`, cuando un cliente envía una consulta de introspección (`__schema` o `__type`), entonces Apollo Server la rechaza y no expone el esquema.
  - `CA-2`: Dado `NODE_ENV=production`, cuando un navegador solicita `/graphql` esperando Sandbox o Playground, entonces la interfaz interactiva está deshabilitada.
  - `CA-3`: Dado `NODE_ENV=development` o `test`, cuando se ejecuta introspección para desarrollo local, entonces funciona normalmente.
- **Qué implementa:**
  - Configuración condicional `introspection: process.env.NODE_ENV !== 'production'` y `ApolloServerPluginLandingPageDisabled()` en producción.
  - Test automatizado en la suite `npm run test:seguridad`.
  - *(Nota: Exportar esta sesión o la 001 en `docs/sesiones/sesion-especificacion-baldres.md`).*
- **Commits (3):**
  10. `spec: 004-falla-25-introspeccion`
  11. `test: 004-falla-25-introspeccion (rojo)`
  12. `feat: 004-falla-25-introspeccion (verde)`

### Rama 1.5: `feat/005-falla-26-alias` (Falla #26 + Falla #12 TP4 — Ola 3)
- **Carpeta SDD:** `specs/005-falla-26-alias/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dada una operación GraphQL que incluye más de 5 alias (`a1: login(...)`, `a2: login(...)`, ...), cuando el servidor valida el AST antes de ejecutar, entonces la rechaza con `BAD_USER_INPUT`.
  - `CA-2`: Dados múltiples intentos fallidos de `login` (sea en peticiones separadas o combinando hasta el tope permitido de alias en una misma petición), cuando se supera el umbral de intentos por cuenta o IP, entonces el resolver bloquea los siguientes intentos devolviendo `TOO_MANY_REQUESTS`.
- **Qué implementa:**
  - Regla de validación AST `limiteDeAlias(5)` en `src/graphql/seguridad.ts`.
  - Contador de fuerza bruta por intento invocado dentro del resolver `Mutation.login` + migración de `tests/seguridad-fuerza-bruta.test.ts`.
- **Commits (3):**
  13. `spec: 005-falla-26-alias`
  14. `test: 005-falla-26-alias (rojo)`
  15. `feat: 005-falla-26-alias (verde)`

### Rama 1.6: `feat/006-falla-29-batching-csrf` (Falla #29 + Falla #8 TP4 — Ola 3)
- **Carpeta SDD:** `specs/006-falla-29-batching-csrf/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dado un `POST /graphql` cuyo body es un arreglo JSON de múltiples operaciones en lote (ej. 10 o 500 operaciones), cuando llega al servidor, entonces el batching se rechaza (o se limita estrictamente a <= 5 operaciones).
  - `CA-2`: Dada una petición `POST /graphql` con `Content-Type: text/plain` o `application/x-www-form-urlencoded` sin cabecera anti-CSRF (ataque CSRF simple cross-site), cuando llega a Apollo Server con `csrfPrevention: true`, entonces es bloqueada antes de ejecutar cualquier operación.
- **Qué implementa:**
  - `allowBatchedHttpRequests: false` (o middleware validador de lote máx. 5) y `csrfPrevention: true` en Apollo Server + tests en `npm run test:seguridad`.
- **Commits (3):**
  16. `spec: 006-falla-29-batching-csrf`
  17. `test: 006-falla-29-batching-csrf (rojo)`
  18. `feat: 006-falla-29-batching-csrf (verde)`

### Rama 1.7: `feat/007-frontend-cola-barra` (Pantalla `barra.html` + Entorno Test — Ola 4)
- **Carpeta SDD:** `specs/007-frontend-cola-barra/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dada la pantalla `barra.html`, cuando carga con sesión de `BARISTA` o `ADMIN`, entonces pide en **una sola consulta nombrada** (`ColaDeLaBarra`) los pedidos `PENDIENTE` y `EN_PREPARACION` con sus ítems, cantidades y número de mesa (o `"Barra"` si `mesa` es `null`), usando `consultar()` de `public/js/graphql.js` y `textContent`.
  - `CA-2`: Dado un pedido en pantalla, cuando la barista presiona el botón de avanzar estado, entonces ejecuta `mutation CambiarEstadoPedido` y refresca la vista, además de actualizar automáticamente la cola cada 10 segundos.
  - `CA-3`: Dado `NODE_ENV=test`, cuando se ejecutan las mutaciones `resetear` y `sembrar`, entonces reinician y cargan datos determinísticos para E2E; cuando `NODE_ENV=production`, dichas mutaciones no existen en el esquema.
- **Qué implementa:**
  - `src/public/barra.html`, `src/public/js/barra.js` y `src/graphql/resolvers/test.resolvers.ts` (registrado condicionalmente sólo en `NODE_ENV === 'test'`).
- **Commits (3):**
  19. `spec: 007-frontend-cola-barra`
  20. `test: 007-frontend-cola-barra (rojo)`
  21. `feat: 007-frontend-cola-barra (verde)`

### Rama 1.8: `docs/022-cierre-baldres` (Documentación y Evidencias Parte 1 — Ola 5)
- **Commits (3):**
  22. `docs(seguridad): documentar analisis y reflexion de fallas 25, 26 y 29 en SEGURIDAD-GRAPHQL.md`
  23. `docs(ia): registrar 2 entradas criticas en USO-DE-IA.md y exportar sesion de especificacion en docs/sesiones/`
  24. `docs(readme): documentar puesta en marcha, piramide de tests y flujo Spec-Kit en README.md`

---

## 6. Paso a Paso Detallado — Integrante 2: Marianela Belardinelli (24 Commits)

**Rol en el equipo:** Dominio Catálogo y Precios + Creación y Seguimiento de Pedidos/Mesas + Seguridad de Consultas AST (#27 y #28) + Módulo Cliente `graphql.js` y Migración del Sitio Público (`app.js`).  
**Revisor de todos sus PRs:** Alejandro Lucas Baldres.  
**PRs que Marianela revisa:** Los 8 PRs de Julieta Dabús.

---

### Rama 2.1: `feat/008-catalogo-con-filtros` (Funcionalidad 2 — Ola 2)
- **Carpeta SDD:** `specs/008-catalogo-con-filtros/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dado el catálogo cargado, cuando se consulta `productos(filtro)` combinando `tipo`, `origen`, `texto` y `precioMax`, entonces filtra con consultas 100% parametrizadas (`$1, $2...`, Falla #2 TP4) y devuelve únicamente los productos activos que cumplen todos los criterios.
  - `CA-2`: Dado un `id` existente, cuando se consulta `producto(id)`, entonces devuelve el producto; si el `id` no existe, devuelve `null` (sin error `INTERNAL_SERVER_ERROR`).
  - `CA-3`: Dado un intento de inyección SQL en `filtro.texto` o `filtro.origen` (`' OR 1=1 --`), cuando se ejecuta `productos`, entonces se trata como literal inocuo y no altera la consulta.
- **Qué implementa:**
  - `src/graphql/resolvers/producto.resolvers.ts`, extensión limpia de `catalogo.service.ts` para `precioMax`, validación `zod` de `FiltroProductos` y migración de `tests/productos.test.ts`.
- **Commits (3):**
  1. `spec: 008-catalogo-con-filtros`
  2. `test: 008-catalogo-con-filtros (rojo)`
  3. `feat: 008-catalogo-con-filtros (verde)`

### Rama 2.2: `feat/009-precio-del-dominio` (Funcionalidad 3 — Ola 2)
- **Carpeta SDD:** `specs/009-precio-del-dominio/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dado el producto `"Espresso Mediano Colombia"` (`27g × $180 + $2500`), cuando se consulta su campo `precio` en GraphQL, entonces devuelve exactamente `7360` obtenido de `calcularPrecio()`.
  - `CA-2`: Dado un café con origen (`Brasil`, `Colombia`, `Etiopía`), cuando se solicita `variedad { nombre descripcion }`, entonces devuelve el nombre y las notas de cata del dominio; para pastelería devuelve `null`.
- **Qué implementa:**
  - Resolvers de campos `Producto.precio`, `Producto.variedad`, `Producto.tamanio`, `Producto.gramosCafe` y traductores tipados para `enum TipoProducto` (`EXPRESO` ↔ `'espresso'`).
- **Commits (3):**
  4. `spec: 009-precio-del-dominio`
  5. `test: 009-precio-del-dominio (rojo)`
  6. `feat: 009-precio-del-dominio (verde)`

### Rama 2.3: `feat/010-crear-pedido` (Funcionalidad 4 — Ola 2)
- **Carpeta SDD:** `specs/010-crear-pedido/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dado un `NuevoPedidoInput` válido (ej. `mesaId: 4`, 2 expresos medianos de Colombia y 1 muffin), cuando se ejecuta `crearPedido`, entonces crea el pedido en estado `PENDIENTE` y calcula `total: 17220` usando `calcularPrecio()`.
  - `CA-2`: Dado un `NuevoPedidoInput` sin `mesaId` (`null`), cuando se ejecuta `crearPedido`, entonces crea el pedido para retirar en barra (`mesa: null`).
  - `CA-3`: Dada una lista de ítems vacía, mayor a 20 ítems, o con `cantidad` fuera de `1..20` (0, negativa, 21 o decimal), cuando se ejecuta `crearPedido`, entonces falla con `extensions.code: "BAD_USER_INPUT"` y mensaje en castellano (Falla #9 TP4).
  - `CA-4`: Dado un `mesaId` o `productoId` inexistente en la base, cuando se ejecuta `crearPedido`, entonces falla con `BAD_USER_INPUT`.
- **Qué implementa:**
  - Tabla `mesas` en `docker/initdb/01-esquema.sql` + carga inicial de mesas (ej. mesas 1 a 10) en `src/inicializar.ts`, adaptación de `pedidos.service.ts`, validación `zod` en `src/graphql/resolvers/pedido.resolvers.ts` y `mesa.resolvers.ts`.
  - *(Nota: Exportar esta sesión de TDD en `docs/sesiones/sesion-tdd-belardinelli.md`).*
- **Commits (3):**
  7. `spec: 010-crear-pedido`
  8. `test: 010-crear-pedido (rojo)`
  9. `feat: 010-crear-pedido (verde)`

### Rama 2.4: `feat/011-seguir-un-pedido` (Funcionalidad 5 — Ola 2)
- **Carpeta SDD:** `specs/011-seguir-un-pedido/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dado un pedido existente, cuando un cliente **no autenticado** ejecuta `query ConsultarPedido($id: ID!)`, entonces recibe `id`, `estado`, `total`, `creadoEn` (ISO 8601), `mesa` e `items { cantidad subtotal producto { nombre } }`.
  - `CA-2`: Dado un `id` de pedido inexistente, cuando se consulta `pedido(id)`, entonces devuelve `null`.
- **Qué implementa:**
  - Resolver `Query.pedido`, `Pedido.items`, `ItemPedido.subtotal` y migración completa de `tests/pedidos.test.ts` a GraphQL.
- **Commits (3):**
  10. `spec: 011-seguir-un-pedido`
  11. `test: 011-seguir-un-pedido (rojo)`
  12. `feat: 011-seguir-un-pedido (verde)`

### Rama 2.5: `feat/012-falla-27-profundidad` (Falla #27 — Ola 3)
- **Carpeta SDD:** `specs/012-falla-27-profundidad/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dada una consulta anidada legítima de hasta 6 niveles (ej. `pedido { items { producto { variedad { nombre } } } }`), cuando llega a `/graphql`, entonces se ejecuta normalmente.
  - `CA-2`: Dada una consulta cíclica de profundidad >= 7 (`pedido { mesa { pedidos { mesa { pedidos { mesa { id } } } } } }`), cuando llega a `/graphql`, entonces es rechazada en fase de validación AST con `BAD_USER_INPUT` sin tocar la base de datos.
- **Qué implementa:**
  - Regla AST `limiteDeProfundidad(6)` en `src/graphql/seguridad.ts` + test automatizado en `npm run test:seguridad`.
- **Commits (3):**
  13. `spec: 012-falla-27-profundidad`
  14. `test: 012-falla-27-profundidad (rojo)`
  15. `feat: 012-falla-27-profundidad (verde)`

### Rama 2.6: `feat/013-falla-28-costo` (Falla #28 — Ola 3)
- **Carpeta SDD:** `specs/013-falla-28-costo/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dada una consulta que combina múltiples listados pesados y campos relacionales superando el presupuesto máximo de costo por operación, cuando se valida el AST, entonces se rechaza antes de ejecutar con `BAD_USER_INPUT` / `TOO_MANY_REQUESTS`.
  - `CA-2`: Dado un argumento de paginación `limit` en consultas de lista que supera el tope máximo permitido (ej. `limit: 500`), cuando se valida con `zod`, entonces se rechaza con `BAD_USER_INPUT`.
- **Qué implementa:**
  - Regla AST de análisis estático de complejidad/costo en `src/graphql/seguridad.ts` + paginación acotada con `limit` máximo en listados + test en `npm run test:seguridad`.
- **Commits (3):**
  16. `spec: 013-falla-28-costo`
  17. `test: 013-falla-28-costo (rojo)`
  18. `feat: 013-falla-28-costo (verde)`

### Rama 2.7: `feat/014-frontend-sitio-publico` (Cliente `graphql.js` + Migración `app.js` — Ola 4)
- **Carpeta SDD:** `specs/014-frontend-sitio-publico/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dado el módulo `src/public/js/graphql.js`, cuando cualquier pantalla invoca `consultar(operacion, variables)`, entonces envía `POST /graphql` con `Content-Type: application/json`, evalúa tanto errores HTTP como `body.errors` (incluso con HTTP 200), y es el **único archivo del frontend que invoca `fetch`**.
  - `CA-2`: Dada la portada `index.html` (`app.js`), cuando lista el menú, entonces envía `query ListarProductosMenu` con variables tipadas (cero interpolación) y **no solicita `gramosCafe`**.
  - `CA-3`: Dado un carrito armado en el cliente, cuando `mutation CrearPedido` devuelve un error en `errors`, entonces `app.js` muestra `errors[0].message` mediante `textContent` y **conserva intactos los productos del carrito**.
- **Qué implementa:**
  - Creación de `src/public/js/graphql.js` (exponiendo `consultar(operacion, variables)` y helper encapsulado de subida para admin) + migración completa de `src/public/index.html` y `src/public/js/app.js`.
- **Commits (3):**
  19. `spec: 014-frontend-sitio-publico`
  20. `test: 014-frontend-sitio-publico (rojo)`
  21. `feat: 014-frontend-sitio-publico (verde)`

### Rama 2.8: `docs/023-cierre-belardinelli` (Documentación y Evidencias Parte 2 — Ola 5)
- **Commits (3):**
  22. `docs(seguridad): documentar analisis y reflexion de fallas 27 y 28 en SEGURIDAD-GRAPHQL.md`
  23. `docs(ia): registrar 2 entradas criticas en USO-DE-IA.md y exportar sesion TDD en docs/sesiones/`
  24. `docs(comparativa): documentar cache HTTP, codigos de estado en REST-VS-GRAPHQL.md y esquema SDL final en README.md`

---

## 7. Paso a Paso Detallado — Integrante 3: Julieta Dabús (24 Commits)

**Rol en el equipo:** Cola de Barra Backend (Máquina de Estados) + Reseñas + Administración RBAC/Comandos + Seguridad (#30, #31 y #32) + Limpieza REST y `check:security` + Migración `admin.js` y Playwright E2E.  
**Revisor de todos sus PRs:** Marianela Belardinelli.  
**PRs que Julieta revisa:** Los 8 PRs de Alejandro Lucas Baldres.

---

### Rama 3.1: `feat/015-cola-de-la-barra-api` (Funcionalidad 6 — Ola 2)
- **Carpeta SDD:** `specs/015-cola-de-la-barra-api/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dada la consulta `pedidos(mesaId, estado)`, cuando la ejecuta un usuario anónimo devuelve `UNAUTHENTICATED`; cuando es `CLIENTE` devuelve `FORBIDDEN`; cuando es `BARISTA`, `MOZO` o `ADMIN` devuelve la lista filtrada.
  - `CA-2`: Dada la mutación `cambiarEstadoPedido(id, estado)`, cuando la ejecuta `BARISTA` o `ADMIN` respetando el flujo `PENDIENTE → EN_PREPARACION → LISTO → ENTREGADO` o `PENDIENTE → CANCELADO`, entonces actualiza y retorna el pedido; para `MOZO` o `CLIENTE` devuelve `FORBIDDEN`.
  - `CA-3`: Dada una transición ilegal (ej. `LISTO → CANCELADO`, `ENTREGADO → PENDIENTE` o saltar `PENDIENTE → LISTO`), cuando se invoca `cambiarEstadoPedido`, entonces falla con `BAD_USER_INPUT`; si el pedido no existe, falla con `NOT_FOUND`.
- **Qué implementa:**
  - Máquina de estados pura en `pedidos.service.ts` + resolvers `Query.pedidos` y `Mutation.cambiarEstadoPedido` + tests unitarios de transiciones y tests de resolvers con los 4 contextos de rol.
- **Commits (3):**
  1. `spec: 015-cola-de-la-barra-api`
  2. `test: 015-cola-de-la-barra-api (rojo)`
  3. `feat: 015-cola-de-la-barra-api (verde)`

### Rama 3.2: `feat/016-resenas` (Funcionalidad 7 — Ola 2)
- **Carpeta SDD:** `specs/016-resenas/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dado un usuario no logueado, cuando ejecuta `mutation CrearResena`, entonces recibe `UNAUTHENTICATED`.
  - `CA-2`: Dado un usuario logueado que envía `texto` de `1..500` caracteres (incluso con caracteres especiales como `<script>`) y `puntaje` entero de `1..5`, cuando ejecuta `crearResena`, entonces persiste el texto tal cual con el autor de la sesión para escaparlo al renderizar en el cliente (Falla #6 TP4).
  - `CA-3`: Dado un `texto` vacío, de 501 caracteres, o un `puntaje` de `0` o `6`, cuando se valida con `zod`, entonces rechaza con `BAD_USER_INPUT`.
- **Qué implementa:**
  - `src/graphql/resolvers/resena.resolvers.ts` + ajuste de `comentarios.service.ts` a tope de 500 caracteres guardando el texto crudo sin rechazar caracteres válidos de reseña, delegando el escape seguro a `textContent` en la vista.
- **Commits (3):**
  4. `spec: 016-resenas`
  5. `test: 016-resenas (rojo)`
  6. `feat: 016-resenas (verde)`

### Rama 3.3: `feat/017-administracion` (Funcionalidad 9 — Ola 2)
- **Carpeta SDD:** `specs/017-administracion/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dadas las operaciones `usuarios`, `reportePorOrigen(desde, hasta)`, `cambiarRol(usuarioId, rol)` y `probarConexion(host)`, cuando las invoca un anónimo recibe `UNAUTHENTICATED` y cuando las invoca `CLIENTE`, `BARISTA` o `MOZO` recibe `FORBIDDEN` (Falla #18 TP4).
  - `CA-2`: Dado un `ADMIN` autenticado, cuando intenta ejecutar `cambiarRol` pasando su propio `usuarioId`, entonces la mutación lo bloquea con `BAD_USER_INPUT` (Falla #19 TP4).
  - `CA-3`: Dado un `ADMIN`, cuando ejecuta `probarConexion(host)` con un host fuera de la lista blanca o con metacaracteres (`127.0.0.1; whoami`), entonces falla con `BAD_USER_INPUT` y jamás invoca una shell (`spawn` con `shell: false`, Falla #20 TP4).
  - `CA-4`: Dada la subida de imágenes del panel, cuando un `ADMIN` envía un archivo válido a `POST /api/admin/imagenes`, entonces funciona conservando todas las validaciones de extensión, MIME/contenido, tamaño y ruta segura del TP4.
- **Qué implementa:**
  - `src/graphql/resolvers/admin.resolvers.ts`, extracción de `probarConexion` a servicio limpio, función `reportePorOrigen(desde, hasta)` parametrizada en `reportes.service.ts`, ruta `POST /api/admin/imagenes` en `src/routes/admin.routes.ts` y migración de `tests/reportes.test.ts`.
- **Commits (3):**
  7. `spec: 017-administracion`
  8. `test: 017-administracion (rojo)`
  9. `feat: 017-administracion (verde)`

### Rama 3.4: `feat/018-falla-30-auth-campo` (Falla #30 — Ola 3)
- **Carpeta SDD:** `specs/018-falla-30-auth-campo/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dada la consulta pública `pedido(id)` que no requiere sesión, cuando un usuario anónimo o `CLIENTE` anida `pedido(id: "1") { mesa { pedidos { id total } } }`, entonces el field resolver `Mesa.pedidos` bloquea el acceso con `UNAUTHENTICATED` / `FORBIDDEN` sin filtrar otros pedidos de la mesa.
  - `CA-2`: Cuando `BARISTA`, `MOZO` o `ADMIN` ejecuta `pedido(id: "1") { mesa { pedidos { id } } }`, entonces `Mesa.pedidos` resuelve normalmente.
- **Qué implementa:**
  - Verificación de rol explícita en `Mesa.pedidos` (y cualquier otro campo relacional sensible) + test dedicado en `npm run test:seguridad`.
  - *(Nota: Exportar esta sesión de seguridad en `docs/sesiones/sesion-seguridad-dabus.md`).*
- **Commits (3):**
  10. `spec: 018-falla-30-auth-campo`
  11. `test: 018-falla-30-auth-campo (rojo)`
  12. `feat: 018-falla-30-auth-campo (verde)`

### Rama 3.5: `feat/019-falla-31-sugerencias` (Falla #31 + Batería TP4 — Ola 3)
- **Carpeta SDD:** `specs/019-falla-31-sugerencias/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dado `NODE_ENV=production`, cuando un atacante envía un campo mal escrito como `cambiarRool` o `usuarioss` buscando descubrir el esquema oculto, entonces el mensaje de error en `errors[].message` **no contiene** `"Did you mean"` ni revela nombres de campos del esquema.
  - `CA-2`: Dada la batería general del TP4 (`tests/seguridad.test.ts`), cuando se ejecuta migrada contra `/graphql` y `/api/admin/imagenes`, entonces todos los controles OWASP (SQLi, XSS, CSRF, RBAC, Command Injection, Path Traversal, Headers) quedan en verde.
- **Qué implementa:**
  - Sanitización de sugerencias de esquema en `formatError` (`src/graphql/seguridad.ts`) para producción + migración completa de `tests/seguridad.test.ts`.
- **Commits (3):**
  13. `spec: 019-falla-31-sugerencias`
  14. `test: 019-falla-31-sugerencias (rojo)`
  15. `feat: 019-falla-31-sugerencias (verde)`

### Rama 3.6: `feat/020-falla-32-tamano-y-limpieza-rest` (Falla #32 + Eliminación REST + `check:security` — Ola 4)
- **Carpeta SDD:** `specs/020-falla-32-tamano-y-limpieza-rest/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dado un documento JSON enviado a `POST /graphql` cuyo tamaño supera `100 KB`, cuando Express procesa el body, entonces rechaza la petición antes de saturar el parser GraphQL.
  - `CA-2`: Dadas las antiguas rutas REST (`/api/productos`, `/api/pedidos`, `/api/auth/*`, `/api/reportes/*`, `/api/comentarios/*`, `/api/_diagnostico`), cuando se intenta consumirlas, entonces ya no existen; sólo permanecen operativas `POST /graphql`, `GET /api/salud` y `POST /api/admin/imagenes`.
  - `CA-3`: Dado el script `npm run check:security`, cuando audita la nueva arquitectura en `src/graphql/`, `src/services/` y `src/routes/admin.routes.ts`, entonces aprueba el 100% de los controles críticos.
- **Qué implementa:**
  - `express.json({ limit: '100kb' })` en `/graphql`, borrado de `auth.routes.ts`, `productos.routes.ts`, `pedidos.routes.ts`, `reportes.routes.ts`, `comentarios.routes.ts` y `debug.routes.ts`, limpieza de `admin.routes.ts` (dejando únicamente `POST /imagenes`), actualización justificada de rutas inspeccionadas en `scripts/check-security.ts` y test de Falla #32 en `npm run test:seguridad`.
- **Commits (3):**
  16. `spec: 020-falla-32-tamano-y-limpieza-rest`
  17. `test: 020-falla-32-tamano-y-limpieza-rest (rojo)`
  18. `feat: 020-falla-32-tamano-y-limpieza-rest (verde)`

### Rama 3.7: `feat/021-frontend-admin-y-e2e` (Migración `admin.js` + Playwright E2E — Ola 4)
- **Carpeta SDD:** `specs/021-frontend-admin-y-e2e/`
- **Qué especifica (`spec.md`):**
  - `CA-1`: Dado `admin.html` (`admin.js`), cuando el administrador inicia sesión, gestiona roles de usuarios, consulta reportes por origen o prueba conexión, entonces todo viaja por `consultar(operacion, variables)` de `public/js/graphql.js` pidiendo únicamente los campos necesarios y renderizando errores con `textContent` (y sube imágenes vía el helper del mismo cliente hacia `POST /api/admin/imagenes`).
  - `CA-2` *(E2E Recorrido 1)*: Con la API real reseteada y sembrada (`resetear` + `sembrar`), cuando un cliente entra a `index.html`, agrega productos al carrito y confirma el pedido para una mesa, entonces ve la confirmación y su estado `PENDIENTE`.
  - `CA-3` *(E2E Recorrido 2)*: A continuación, cuando la barista inicia sesión, abre `barra.html`, visualiza el pedido en la cola y avanza su estado hasta `LISTO`, entonces el cambio impacta en la API real y queda visible como `LISTO`.
- **Qué implementa:**
  - Migración completa de `src/public/admin.html` y `src/public/js/admin.js` + `playwright.config.ts` y `e2e/flujo-pedidos-barra.spec.ts` ejecutables con `npm run test:e2e`.
- **Commits (3):**
  19. `spec: 021-frontend-admin-y-e2e`
  20. `test: 021-frontend-admin-y-e2e (rojo)`
  21. `feat: 021-frontend-admin-y-e2e (verde)`

### Rama 3.8: `docs/024-cierre-dabus` (Documentación y Evidencias Parte 3 — Ola 5)
- **Commits (3):**
  22. `docs(seguridad): documentar analisis y reflexion de fallas 30, 31 y 32 en SEGURIDAD-GRAPHQL.md`
  23. `docs(ia): registrar 2 entradas criticas en USO-DE-IA.md y exportar sesion de seguridad en docs/sesiones/`
  24. `docs(entrega): completar subida de archivos y medicion DevTools en REST-VS-GRAPHQL.md, ejemplos de operaciones y link de video en README.md`

---

## 8. Plantillas Rápidas para Entregables Obligatorios

### 8.1 Plantilla de `specs/NNN-nombre/spec.md`
```markdown
# Especificación NNN — <Título de la Funcionalidad o Falla>

## 1. Resumen
Descripción concisa del problema que resuelve en Cafetería Origen.

## 2. Contrato SDL (`src/graphql/schema.graphql`)
\`\`\`graphql
# Fragmento exacto que se agrega o modifica
\`\`\`

## 3. Criterios de Aceptación
- **CA-1:** **Dado** ..., **Cuando** ..., **Entonces** ...
- **CA-2:** **Dado** ..., **Cuando** ..., **Entonces** ...

## 4. Casos de Error Esperados
| Escenario | `extensions.code` | Mensaje en castellano |
|---|---|---|
| ... | `BAD_USER_INPUT` | `"..."` |
```

### 8.2 Plantilla de cada entrada en `SEGURIDAD-GRAPHQL.md` (Fallas 25 a 32)
```markdown
## Falla #XX — <Nombre de la Falla>
- **Qué es y qué ataque habilita:** ...
- **Cómo se observó manualmente en `localhost`:** Petición enviada y síntoma observado antes o sin el control.
- **Cómo se corrigió:** Archivo, regla AST / configuración aplicada y por qué mitiga la raíz.
- **Qué test la cubre:** Ruta del archivo de test y nombre exacto del `it('CA-...')`.
- **Reflexión para un proyecto real en producción:** Qué cambiaría a escala (ej. Redis distribuido para rate limit, persisted queries / safelisting, WAF/CDN, observabilidad APM).
```

### 8.3 Plantilla de cada entrada en `USO-DE-IA.md` (6 entradas: 2 por integrante)
```markdown
## Entrada #N — <Funcionalidad o Falla #XX> (Autor/a: <Nombre>)
1. **Qué se le pidió al agente:** Resumen del prompt y etapa (Spec / Test / Implementación).
2. **Qué devolvió inicialmente:** Fragmento o decisión propuesta por el agente.
3. **Qué estaba mal, incompleto o era inseguro:** Ej. olvidó validar rol en el field resolver `Mesa.pedidos`, usó rate limit por request en vez de por alias, recalculó precio fuera de `calcularPrecio()`, etc.
4. **Cómo se detectó:** Revisión de PR humana / fallo en `npm run test:seguridad` / `npm run typecheck`.
5. **Cómo se corrigió:** Ajuste realizado en la spec o en el código y aprendizaje obtenido.
```

---

## 9. Checklist Final Antes de Entregar en el Sheet de la Cátedra

- [ ] `git shortlog -sn main` muestra **24 commits de Alejandro, 24 de Marianela y 24 de Julieta** (todos con trailers `Co-Authored-By` donde intervino el agente).
- [ ] Las 24 Pull Requests en GitHub muestran revisión cruzada aprobada y comentario de aprobación de la especificación previo a los commits de código.
- [ ] `npm run codegen` y `npm run typecheck` finalizan sin errores y hay **cero ocurrencias de `any`**.
- [ ] `npm test` corre unitarios, resolvers e integración en Vitest **sin necesitar Docker levantado** y pasa en verde.
- [ ] `npm run test:seguridad`, `npm run check:security` y `npm run test:e2e` pasan 100% en verde.
- [ ] `docker compose up -d --build` levanta todo el sistema con usuario de DB no privilegiado (`origen_app`) y contenedor sin `root`.
- [ ] Existen y están completos: `AGENTS.md`, `specs/001-...` a `specs/021-...`, `docs/sesiones/` (3 sesiones exportadas), `USO-DE-IA.md` (6 entradas, >= 2 sobre fallas 25–32), `SEGURIDAD-GRAPHQL.md` (fallas 25 a 32), `REST-VS-GRAPHQL.md` (con capturas/métricas de DevTools antes vs. después) y `README.md` (con el link al video de 3 a 5 minutos).
