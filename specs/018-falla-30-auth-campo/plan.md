# Plan Técnico 018 — Falla #30: Autorización por Campo (`Mesa.pedidos`) y Compatibilidad `limit` (`013` + `015`)

## 1. Decisiones de Arquitectura

### 1.1 Alcance de archivos y coordinación Git entre ramas
- **Rama de trabajo:** `feat/018-falla-30-auth-campo` (rama base: `develop`).
- **Archivos de aplicación a modificar (exactamente 3):**
  1. `src/services/pedidos.service.ts`
  2. `src/graphql/resolvers/pedido.resolvers.ts`
  3. `src/graphql/resolvers/mesa.resolvers.ts`
- **Archivos sin cambios:**
  - `src/graphql/schema.graphql`: **sin cambios** (`Mesa.pedidos(estado: EstadoPedido, limit: Int): [Pedido!]!` y `Query.pedidos(mesaId: Int, estado: EstadoPedido, limit: Int): [Pedido!]!` ya existen desde la `013`).
  - `src/graphql/generated/types.ts`: **sin cambios** (ya sincronizado con `schema.graphql`; se verifica con `npm run codegen` y `npm run typecheck`).
  - `src/graphql/resolvers/index.ts`: **sin cambios** (`Mesa: mesaResolvers.Mesa` ya está registrado en la línea 16).
  - `src/graphql/errores.ts` y `src/graphql/seguridad.ts`: **sin cambios** (se reutilizan `exigirRol`, `validarConZod`, `errorEntradaInvalida`, `esquemaLimiteListado`, `MIN_LIMITE_LISTADO`, `MAX_LIMITE_LISTADO`, `LIMITE_LISTADO_DEFECTO` y `MENSAJE_LIMITE_LISTADO`).
  - `vitest.seguridad.config.ts`: **sin cambios** (ya incluye `tests/graphql/**/*falla-*.test.ts`).
  - `tests/graphql/015-cola-de-la-barra-api.*.test.ts`, `tests/graphql/012-falla-27-profundidad.*.test.ts`, `tests/graphql/013-falla-28-costo.*.test.ts` y `tests/seguridad.test.ts`: **sin cambios** (`AGENTS.md` §4.3).
- **Análisis de dependencias (sin importación circular):**
  - Verificado en `develop`: `src/graphql/resolvers/pedido.resolvers.ts` importa únicamente de `zod`, `../../services/*`, `../../tipos`, `../../validacion`, `../contexto`, `../errores`, `../generated/types` (y en esta rama agregará `../seguridad`). **No importa nada de `mesa.resolvers.ts` ni de `index.ts`.**
  - Por lo tanto, `src/graphql/resolvers/mesa.resolvers.ts` puede importar `esquemaEstadoPedido` y `MENSAJE_INPUT_INVALIDO` directamente desde `./pedido.resolvers` siguiendo el mismo patrón unidireccional usado en la `017` (`admin.resolvers.ts` → `./usuario.resolvers`), formando un grafo estrictamente acíclico:
    `resolvers/index.ts` → `mesa.resolvers.ts` → `pedido.resolvers.ts` → `services/pedidos.service.ts`.

### 1.2 Extensión de `listarPedidos` con `limit` parametrizado en `src/services/pedidos.service.ts`
- Se importan las constantes de paginación desde `../graphql/seguridad` (mismo patrón que `src/services/comentarios.service.ts`, `src/services/usuarios.service.ts` y `src/services/catalogo.service.ts` en la `013`):
  ```ts
  import {
    MAX_LIMITE_LISTADO,
    MENSAJE_LIMITE_LISTADO,
    MIN_LIMITE_LISTADO,
  } from '../graphql/seguridad';
  ```
- Se amplía `FiltroPedidosGraphQL`:
  ```ts
  export interface FiltroPedidosGraphQL {
    readonly mesaId?: number | null;
    readonly estado?: EstadoPedido | null;
    readonly limit?: number | null;
  }
  ```
- **Validación defensiva en `listarPedidos`:**
  - Antes de ejecutar SQL, si `filtro.limit !== undefined && filtro.limit !== null`, verifica `esEnteroEnRango(filtro.limit, MIN_LIMITE_LISTADO, MAX_LIMITE_LISTADO)`. Si falla, lanza `new ErrorValidacion(MENSAJE_LIMITE_LISTADO)`.
  - Si `filtro.limit` es `undefined` o `null`, **no** agrega `LIMIT` (siguiendo el mismo criterio que `listarResenas(limit?)` y `usuariosService.listar(limit?)`, y preservando intactos los tests unitarios existentes de la `015`).
- **Construcción SQL compatible con `pg-mem` y con la regla `SQLI-01` de `scripts/check-security.ts`:**
  - La regla crítica `SQLI-01` (`scripts/check-security.ts`, línea 121) prohíbe `${...}` dentro de template strings que contengan palabras clave SQL (incluido `LIMIT`), salvo `.join(` y `$${...}`.
  - Por ello, la cláusula `LIMIT` **no** debe interpolarse como una variable `${clausulaLimit}` dentro del `SELECT`; debe componerse anexando un marcador posicional con `$${params.length}` (igual que `src/services/catalogo.service.ts`, línea 63):
    ```ts
    let sql =
      condiciones.length > 0
        ? `SELECT * FROM pedidos WHERE ${condiciones.join(' AND ')} ORDER BY creado_en ASC, id ASC`
        : 'SELECT * FROM pedidos ORDER BY creado_en ASC, id ASC';

    if (filtro.limit !== undefined && filtro.limit !== null) {
      params.push(filtro.limit);
      sql += ` LIMIT $${params.length}`;
    }

    const { rows } = await db.query<Pedido>(sql, params);
    return rows;
    ```
  - Ejemplo de SQL generado con `mesaId = 4`, `estado = PENDIENTE` y `limit = 50`:
    ```sql
    SELECT * FROM pedidos WHERE mesa_id = $1 AND LOWER(estado) IN ($2, $3) ORDER BY creado_en ASC, id ASC LIMIT $4
    ```
    con `params = [4, 'pendiente', 'abierto', 50]`.

### 1.3 Compatibilidad `013` + `015` en `src/graphql/resolvers/pedido.resolvers.ts`
- Importar `esquemaLimiteListado` y `LIMITE_LISTADO_DEFECTO` desde `../seguridad`.
- Exportar `ROLES_VER_COLA = ['barista', 'mozo', 'admin'] as const` (o compartirlo con `mesa.resolvers.ts` para evitar duplicar la lista blanca de roles de cola/mesa).
- Actualizar `esquemaFiltroPedidos` agregando `limit: esquemaLimiteListado` **sin `.default()`** y conservando `.strict(MENSAJE_INPUT_INVALIDO)`:
  ```ts
  export const esquemaFiltroPedidos = z
    .object(
      {
        mesaId: esquemaIdMesa.nullish(),
        estado: esquemaEstadoPedido.nullish(),
        limit: esquemaLimiteListado,
      },
      { invalid_type_error: MENSAJE_INPUT_INVALIDO }
    )
    .strict(MENSAJE_INPUT_INVALIDO);
  ```
  Al mantener `esquemaLimiteListado` (`.nullish()` sin `.default()`), `validarConZod(esquemaFiltroPedidos, {})` sigue devolviendo `{}` y `validarConZod(esquemaFiltroPedidos, { mesaId: null, estado: null })` sigue devolviendo `{ mesaId: null, estado: null }`, preservando 100% los tests existentes de la `015`.
- Actualizar `Query.pedidos` para pasar `limit: filtro.limit ?? LIMITE_LISTADO_DEFECTO` a `listarPedidos`:
  ```ts
  pedidos: async (_parent, args, context) => {
    exigirRol(context, ROLES_VER_COLA);
    const filtro = validarConZod(esquemaFiltroPedidos, args);
    try {
      return await listarPedidos({
        mesaId: filtro.mesaId ?? null,
        estado: filtro.estado ?? null,
        limit: filtro.limit ?? LIMITE_LISTADO_DEFECTO,
      });
    } catch (err: unknown) {
      if (err instanceof ErrorValidacion) {
        throw errorEntradaInvalida(err.message);
      }
      throw err;
    }
  },
  ```

### 1.4 Field resolver `Mesa.pedidos` y esquema Zod en `src/graphql/resolvers/mesa.resolvers.ts`
- Importar:
  - `z` desde `'zod'`
  - `listarPedidos` desde `'../../services/pedidos.service'`
  - `type { Mesa }` desde `'../../tipos'`
  - `ErrorValidacion` desde `'../../validacion'`
  - `type { ContextoGraphQL }` desde `'../contexto'`
  - `errorEntradaInvalida`, `exigirRol`, `validarConZod` desde `'../errores'`
  - `type { Resolvers }` desde `'../generated/types'`
  - `esquemaLimiteListado`, `LIMITE_LISTADO_DEFECTO` desde `'../seguridad'`
  - `esquemaEstadoPedido`, `MENSAJE_INPUT_INVALIDO`, `ROLES_VER_COLA` desde `'./pedido.resolvers'`
- Esquema Zod dedicado `esquemaFiltroPedidosDeMesa` (refleja exclusivamente los 2 argumentos del SDL `Mesa.pedidos(estado, limit)`):
  ```ts
  export const esquemaFiltroPedidosDeMesa = z
    .object(
      {
        estado: esquemaEstadoPedido.nullish(),
        limit: esquemaLimiteListado,
      },
      { invalid_type_error: MENSAJE_INPUT_INVALIDO }
    )
    .strict(MENSAJE_INPUT_INVALIDO);
  ```
- Field resolver delgado en `mesaResolvers.Mesa.pedidos` respetando el orden estricto `exigirRol` → `validarConZod` → `listarPedidos`:
  ```ts
  export const mesaResolvers: Resolvers<ContextoGraphQL> = {
    Mesa: {
      id: idDeMesa,
      numero: numeroDeMesa,
      pedidos: async (mesa, args, context) => {
        exigirRol(context, ROLES_VER_COLA);
        const filtro = validarConZod(esquemaFiltroPedidosDeMesa, args);
        try {
          return await listarPedidos({
            mesaId: mesa.id,
            estado: filtro.estado ?? null,
            limit: filtro.limit ?? LIMITE_LISTADO_DEFECTO,
          });
        } catch (err: unknown) {
          if (err instanceof ErrorValidacion) {
            throw errorEntradaInvalida(err.message);
          }
          throw err;
        }
      },
    },
  };
  ```
- **Tipado estricto (`Resolvers<ContextoGraphQL>`, cero `any`):**
  - El `parent` (`mesa`) queda tipado como `Mesa` por el mapper configurado en `codegen.ts` (`Mesa: '../tipos#Mesa'`), `args` como `MesaPedidosArgs` (`{ estado?, limit? }`), `context` como `ContextoGraphQL` y el retorno como `Promise<Pedido[]>`.

### 1.5 Estrategia de pruebas y aislamiento en `pg-mem`
- Los tests Vitest corren sobre `pg-mem` (`src/db.ts`, con `NODE_ENV=test` y sin `USE_REAL_DB`), y entran automáticamente a `npm test` y `npm run test:seguridad` por el nombre `tests/graphql/018-falla-30-auth-campo.*.test.ts`.
- **Limpieza en `afterEach`:** borrar los registros creados de a una fila en un bucle parametrizado (`DELETE FROM pedido_items WHERE pedido_id = $1`, `DELETE FROM pedidos WHERE id = $1`), sin usar nunca `= ANY($1::int[])`.
- **Verificación de cero filtración:** en los tests de `CA-1` (resolver y HTTP), sembrar un pedido ajeno en la misma mesa con un monto distintivo (por ejemplo `total` distinto del pedido consultado) y verificar explícitamente:
  - `data.pedido.id` y `data.pedido.total` siguen visibles;
  - `data.pedido.mesa === null`;
  - `errors[0].extensions` es `{ code: 'UNAUTHENTICATED' }` o `{ code: 'FORBIDDEN' }`, `errors[0].path` es `['pedido', 'mesa', 'pedidos']` (o `['crearPedido', 'mesa', 'pedidos']`) y `errors[0].message` coincide exactamente con `errorNoAutenticado()` / `errorProhibido()`;
  - `JSON.stringify(respuesta)` no contiene el `id` ni el `total` del pedido ajeno (ni `stacktrace`).
- **Verificación del tope por defecto `50` (`CA-3` / `CA-5`):** para validar que omitir `limit` aplica `LIMITE_LISTADO_DEFECTO = 50` sin depender de datos residuales, se pueden insertar `52` pedidos ligeros directos en la misma mesa (limpiándolos en `afterEach`) y comprobar que la consulta sin `limit` devuelve exactamente `50` (los 50 más antiguos en orden FIFO).

---

## 2. Archivos a Crear o Modificar

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `src/services/pedidos.service.ts` | Modificar | Agregar `readonly limit?: number \| null` a `FiltroPedidosGraphQL`; importar `MIN_LIMITE_LISTADO`, `MAX_LIMITE_LISTADO`, `MENSAJE_LIMITE_LISTADO` desde `../graphql/seguridad`; validar `limit` defensivamente y anexar `sql += \` LIMIT $${params.length}\`` parametrizado cuando viene informado. |
| `src/graphql/resolvers/pedido.resolvers.ts` | Modificar | Exportar `ROLES_VER_COLA`; agregar `limit: esquemaLimiteListado` a `esquemaFiltroPedidos` (sin `.default()`, manteniendo `.strict()`); pasar `limit: filtro.limit ?? LIMITE_LISTADO_DEFECTO` en `Query.pedidos`. |
| `src/graphql/resolvers/mesa.resolvers.ts` | Modificar | Exportar `esquemaFiltroPedidosDeMesa` (reutilizando `esquemaEstadoPedido`, `MENSAJE_INPUT_INVALIDO` de `./pedido.resolvers` y `esquemaLimiteListado` de `../seguridad`) e implementar `Mesa.pedidos` con `exigirRol(context, ROLES_VER_COLA)` → `validarConZod` → `listarPedidos`. |
| `tests/graphql/018-falla-30-auth-campo.unit.test.ts` | Crear *(fase roja)* | Tests unitarios de `esquemaFiltroPedidosDeMesa`, `esquemaFiltroPedidos` con `limit` y `listarPedidos` con `limit` parametrizado (incluyendo `SQLI-01` sin `ANY`, rango `1..100` y ausencia de `LIMIT` cuando se omite). |
| `tests/graphql/018-falla-30-auth-campo.resolver.test.ts` | Crear *(fase roja)* | Tests de resolvers con `executeOperation` cubriendo `CA-1` a `CA-6`: bloqueo en `Query.pedido` y `Mutation.crearPedido`, respuesta parcial `mesa: null`, cero filtración, orden `exigirRol` → `Zod`, los 3 roles autorizados, filtros `estado`/`limit`, pedido de barra, conteo de consultas SQL, `Query.pedidos(limit)` e interacción con `limiteDeCosto(1000)`. |
| `tests/graphql/018-falla-30-auth-campo.http.test.ts` | Crear *(fase roja)* | Tests de integración HTTP contra `POST /graphql` con cookie `sid` real para anónimo y los 4 roles (`CLIENTE`, `BARISTA`, `MOZO`, `ADMIN`), verificando `CA-1`, `CA-2`, `CA-3`, `CA-4`, `CA-5` y `CA-6`. |

---

## 3. Riesgos de Seguridad y Controles

| Riesgo | Control aplicado | Verificación |
|---|---|---|
| **Filtración de pedidos ajenos vía pivote relacional (`Falla #30`) desde `Query.pedido` o `Mutation.crearPedido`** | `exigirRol(context, ['barista', 'mozo', 'admin'])` al inicio del *field resolver* `Mesa.pedidos`, antes de Zod y antes de consultar `pedidos`; propagación de nulabilidad a `Pedido.mesa: null`. | `CA-1` (resolver y HTTP, anónimo y `CLIENTE`, verificación de `path`, `mesa: null` y ausencia de datos ajenos en el JSON). |
| **Fuga de validación o información de entradas antes de autorizar** | Orden estricto `exigirRol` → `validarConZod` → `listarPedidos` tanto en `Mesa.pedidos` como en `Query.pedidos`. | `CA-1`, `CA-5` (anónimo y `CLIENTE` con `limit: 500`, `0`, `-1` reciben `UNAUTHENTICATED`/`FORBIDDEN` con 0 queries a `pedidos`). |
| **Abuso de paginación / listados sin cota (`Falla #28` + compatibilidad `013`/`015`)** | `esquemaLimiteListado` (`1..100`, defecto `50`) aplicado en `Mesa.pedidos`, `Query.pedidos` y validado defensivamente en `listarPedidos`; regla AST `limiteDeCosto(1000)` activa. | `CA-3`, `CA-5`, `CA-6`. |
| **Inyección SQL o falso positivo en `check:security` (`SQLI-01`, `SQLI-02`)** | `LIMIT $${params.length}` parametrizado con el valor únicamente en `params`, sin interpolar variables de texto SQL ni usar `= ANY(...)`. | `CA-5` (espía de `db.query`), `npm run check:security`. |
| **Reflejo de entradas / exposición de stacktrace en errores** | Mensajes estáticos en castellano de `errores.ts` y `seguridad.ts` (`errorNoAutenticado`, `errorProhibido`, `MENSAJE_LIMITE_LISTADO`, `MENSAJE_VARIABLES_INVALIDAS`, `MENSAJE_LIMITE_COSTO`), saneados por `formatearErrorGraphQL`. | `CA-1`, `CA-3`, `CA-5`, `CA-6`. |
| **Regresión en suites existentes (`010`, `011`, `012`, `013`, `015`)** | `esquemaFiltroPedidos` incorpora `limit` sin `.default()`; `listarPedidos` omite `LIMIT` cuando `limit` es `undefined`/`null`; `0` cambios en `schema.graphql`, `index.ts` ni tests previos. | `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad`, `npm run check:security`. |
