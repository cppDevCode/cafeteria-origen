# Tareas 018 — Falla #30: Autorización por Campo (`Mesa.pedidos`) y Compatibilidad `limit` (`013` + `015`)

**Rama de trabajo:** `feat/018-falla-30-auth-campo` (rama base: `develop`).

Cada tarea indica los archivos involucrados y el nombre exacto de cada test (`'CA-N: ...'`) en `tests/graphql/018-falla-30-auth-campo.*.test.ts` que verifica los criterios `CA-1` a `CA-6`. Los tres archivos entran automáticamente en `npm run test:seguridad` mediante el patrón `tests/graphql/**/*falla-*.test.ts` de `vitest.seguridad.config.ts`.

> **Entorno de base de datos y limpieza en tests (`pg-mem`):** Los tests de Vitest corren sobre `pg-mem` (`src/db.ts`, con `NODE_ENV=test` y sin `USE_REAL_DB`). Por la limitación de `pg-mem` con arreglos parametrizados, la limpieza en `afterEach` debe borrar por `id` de a una fila en un bucle (`DELETE FROM pedido_items WHERE pedido_id = $1`, `DELETE FROM pedidos WHERE id = $1`) y **nunca** usar `= ANY($1::int[])`.

---

## Lista de Tareas

- [ ] **T-1: Extender `listarPedidos` y `FiltroPedidosGraphQL` con `limit` parametrizado en `src/services/pedidos.service.ts`**
  - **Archivos:** `src/services/pedidos.service.ts`.
  - **Detalle:** Importar `MIN_LIMITE_LISTADO`, `MAX_LIMITE_LISTADO` y `MENSAJE_LIMITE_LISTADO` desde `../graphql/seguridad`; agregar `readonly limit?: number | null` a `FiltroPedidosGraphQL`; validar defensivamente `esEnteroEnRango(filtro.limit, MIN_LIMITE_LISTADO, MAX_LIMITE_LISTADO)` cuando `limit` viene informado (lanzando `ErrorValidacion(MENSAJE_LIMITE_LISTADO)` si falla); anexar ``sql += ` LIMIT $${params.length}`;`` con el valor en `params` (cumpliendo `SQLI-01` de `scripts/check-security.ts` y sin `= ANY`). Si `limit` es `undefined` o `null`, no agregar cláusula `LIMIT` para preservar la compatibilidad con los tests unitarios de la `015`.
  - **Tests que la cubren (`tests/graphql/018-falla-30-auth-campo.unit.test.ts`):**
    - `'CA-5: listarPedidos aplica LIMIT parametrizado en orden FIFO cuando limit viene informado y omite LIMIT cuando se omite o es null'`
    - `'CA-5: listarPedidos rechaza limit fuera de 1..100 o decimal con ErrorValidacion sin consultar la base'`

- [ ] **T-2: Actualizar `esquemaFiltroPedidos` y `Query.pedidos` en `src/graphql/resolvers/pedido.resolvers.ts` (compatibilidad `013` + `015`)**
  - **Archivos:** `src/graphql/resolvers/pedido.resolvers.ts` *(sin modificar `tests/graphql/015-cola-de-la-barra-api.*.test.ts`)*.
  - **Detalle:** Importar `esquemaLimiteListado` y `LIMITE_LISTADO_DEFECTO` desde `../seguridad`; exportar `ROLES_VER_COLA`; agregar `limit: esquemaLimiteListado` a `esquemaFiltroPedidos` sin `.default()` y manteniendo `.strict(MENSAJE_INPUT_INVALIDO)`; pasar `limit: filtro.limit ?? LIMITE_LISTADO_DEFECTO` a `listarPedidos` dentro de `Query.pedidos`, manteniendo `exigirRol(context, ROLES_VER_COLA)` como primer chequeo.
  - **Tests que la cubren:**
    - `tests/graphql/018-falla-30-auth-campo.unit.test.ts`:
      - `'CA-5: esquemaFiltroPedidos acepta limit opcional en 1..100 sin inyectar defecto y rechaza valores fuera de rango o campos extra'`
    - `tests/graphql/018-falla-30-auth-campo.resolver.test.ts`:
      - `'CA-5: Query.pedidos aplica limit valido, usa tope por defecto 50, rechaza limit invalido con BAD_USER_INPUT y prioriza exigirRol sobre Zod'`

- [ ] **T-3: Implementar `esquemaFiltroPedidosDeMesa` y el *field resolver* `Mesa.pedidos` en `src/graphql/resolvers/mesa.resolvers.ts`**
  - **Archivos:** `src/graphql/resolvers/mesa.resolvers.ts` *(sin modificar `src/graphql/resolvers/index.ts` ni `src/graphql/schema.graphql`)*.
  - **Detalle:** Importar `esquemaEstadoPedido`, `MENSAJE_INPUT_INVALIDO` y `ROLES_VER_COLA` desde `./pedido.resolvers` (dependencia unidireccional sin ciclos), `esquemaLimiteListado` y `LIMITE_LISTADO_DEFECTO` desde `../seguridad`, y `listarPedidos` desde `../../services/pedidos.service`. Exportar `esquemaFiltroPedidosDeMesa` con `{ estado: esquemaEstadoPedido.nullish(), limit: esquemaLimiteListado }` y `.strict(MENSAJE_INPUT_INVALIDO)`. Implementar `Mesa.pedidos` con orden estricto `exigirRol(context, ROLES_VER_COLA)` → `validarConZod(esquemaFiltroPedidosDeMesa, args)` → `listarPedidos({ mesaId: mesa.id, estado: filtro.estado ?? null, limit: filtro.limit ?? LIMITE_LISTADO_DEFECTO })`, traduciendo `ErrorValidacion` a `errorEntradaInvalida`.
  - **Tests que la cubren:**
    - `tests/graphql/018-falla-30-auth-campo.unit.test.ts`:
      - `'CA-3: esquemaFiltroPedidosDeMesa acepta estado y limit opcionales y rechaza limit fuera de 1..100, estado invalido o claves extra sin reflejar la entrada'`
    - `tests/graphql/018-falla-30-auth-campo.resolver.test.ts`:
      - `'CA-1: Mesa.pedidos bloquea anonimo con UNAUTHENTICATED y CLIENTE con FORBIDDEN devolviendo mesa null sin filtrar otros pedidos aun con limit invalido'`
      - `'CA-1: Mutation.crearPedido seleccionando mesa.pedidos bloquea anonimo y CLIENTE devolviendo mesa null sin filtrar otros pedidos'`
      - `'CA-2: Mesa.pedidos resuelve normalmente en orden FIFO para BARISTA, MOZO y ADMIN excluyendo otras mesas y pedidos REST sin consultas de mas'`
      - `'CA-3: Mesa.pedidos filtra por estado y limit, aplica tope 50 por defecto y devuelve mesa null con BAD_USER_INPUT ante limit invalido'`
      - `'CA-4: pedido para retirar en barra devuelve mesa null sin ejecutar Mesa.pedidos y consultar mesa sin pedidos no genera consultas extra'`
      - `'CA-6: limiteDeCosto permite consultas validas sobre Mesa.pedidos y rechaza Mesa.pedidos con limit 100 y subarbol pesado con TOO_MANY_REQUESTS'`

- [ ] **T-4: Verificar flujo HTTP extremo a extremo sobre `POST /graphql` con cookie `sid` real**
  - **Archivos:** `tests/graphql/018-falla-30-auth-campo.http.test.ts`.
  - **Detalle:** Probar sobre `POST /graphql` con sesiones reales (`sid`) para anónimo, `CLIENTE`, `BARISTA`, `MOZO` y `ADMIN` el ataque de la Falla #30 con respuesta parcial (`data.pedido` visible, `mesa: null`, `path: ["pedido", "mesa", "pedidos"]`, cero filtración de pedidos ajenos y sin `stacktrace`), la resolución exitosa para roles autorizados, filtros `estado`/`limit` y `BAD_USER_INPUT`, pedido de barra, compatibilidad `Query.pedidos(limit)` e interacción con `limiteDeCosto(1000)`.
  - **Tests que la cubren (`tests/graphql/018-falla-30-auth-campo.http.test.ts`):**
    - `'CA-1: POST /graphql pedido con mesa.pedidos bloquea anonimo con UNAUTHENTICATED y CLIENTE con FORBIDDEN devolviendo mesa null sin filtrar pedidos ajenos'`
    - `'CA-2: POST /graphql pedido con mesa.pedidos resuelve en orden FIFO con HTTP 200 para BARISTA, MOZO y ADMIN'`
    - `'CA-3: POST /graphql mesa.pedidos aplica estado y limit y devuelve mesa null con BAD_USER_INPUT ante limit fuera de rango o decimal'`
    - `'CA-4: POST /graphql pedido de barra con mesa.pedidos devuelve mesa null sin errores ni ejecucion de Mesa.pedidos'`
    - `'CA-5: POST /graphql Query.pedidos aplica limit valido y rechaza limit fuera de rango con BAD_USER_INPUT tras validar rol'`
    - `'CA-6: POST /graphql rechaza Mesa.pedidos con limit 100 y subarbol pesado con TOO_MANY_REQUESTS sin tocar la base'`

- [ ] **T-5: Verificación integral de calidad, compatibilidad `013`/`015` y batería de seguridad**
  - **Comandos:** `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad`, `npm run check:security`.
  - **Criterio:** Cero `any`, cero cambios en `schema.graphql`, `generated/types.ts`, `errores.ts`, `seguridad.ts`, `resolvers/index.ts`, `vitest.seguridad.config.ts` ni tests existentes (incluyendo `012`, `013` y `015`); todos los tests nuevos (`018-falla-30-auth-campo.*.test.ts`) ejecutados dentro de `npm test` y `npm run test:seguridad` en verde; controles críticos de `check:security` (`SQLI-01`, `SQLI-02`, etc.) aprobados.

---

## Tabla de Equivalencias con `tests/seguridad.test.ts` (TP4) y Compatibilidad `013` + `015`

Los 24 tests de `tests/seguridad.test.ts` (batería OWASP del TP4) están inventariados íntegramente en `specs/019-falla-31-sugerencias/tasks.md` y asignados a sus respectivas ramas (`001`, `002`, `006`, `008`, `010`, `015`, `016`, `017`, `019` y `020`).

| Origen / Concepto | Equivalente en la batería del TP4 (`tests/seguridad.test.ts`) | Cobertura en `018-falla-30-auth-campo` |
|---|---|---|
| **Falla #30 — Autorización por campo (`Mesa.pedidos`)** | **Ningún test de `tests/seguridad.test.ts` ni de la batería de seguridad del TP4 corresponde a la Falla #30.** Es una vulnerabilidad propia de GraphQL (pivote por campos relacionales desde consultas públicas) sin equivalente en la API REST plana del TP4. | Tests nuevos en `tests/graphql/018-falla-30-auth-campo.{unit,resolver,http}.test.ts` (**CA-1** a **CA-4** y **CA-6**), incluidos automáticamente en `npm run test:seguridad` por el patrón `tests/graphql/**/*falla-*.test.ts`. |
| **Compatibilidad `013` + `015` (`limit` en `Query.pedidos` y `listarPedidos`)** | **No corresponde a un test del TP4** (cierra la integración de la Falla #28 — `specs/013-falla-28-costo/` — sobre `Query.pedidos` de `specs/015-cola-de-la-barra-api/`). | **CA-5** en `tests/graphql/018-falla-30-auth-campo.unit.test.ts` (`'CA-5: listarPedidos aplica LIMIT parametrizado en orden FIFO cuando limit viene informado y omite LIMIT cuando se omite o es null'`, `'CA-5: listarPedidos rechaza limit fuera de 1..100 o decimal con ErrorValidacion sin consultar la base'`, `'CA-5: esquemaFiltroPedidos acepta limit opcional en 1..100 sin inyectar defecto y rechaza valores fuera de rango o campos extra'`), `.resolver.test.ts` (`'CA-5: Query.pedidos aplica limit valido, usa tope por defecto 50, rechaza limit invalido con BAD_USER_INPUT y prioriza exigirRol sobre Zod'`) y `.http.test.ts` (`'CA-5: POST /graphql Query.pedidos aplica limit valido y rechaza limit fuera de rango con BAD_USER_INPUT tras validar rol'`). |
