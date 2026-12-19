# Plan Técnico 015 — Cola de la barra, API (`Query.pedidos` y `Mutation.cambiarEstadoPedido`)

## 1. Decisiones de Arquitectura

### 1.1 Alcance de archivos y coordinación Git entre ramas
- **Rama de trabajo:** `feat/015-cola-de-la-barra-api` (rama base: `develop`).
- **Archivos de aplicación a modificar:** únicamente `src/services/pedidos.service.ts` y `src/graphql/resolvers/pedido.resolvers.ts`.
- **Sin cambios en el resto de módulos:**
  - `src/graphql/schema.graphql`: **sin cambios** (`Query.pedidos` y `Mutation.cambiarEstadoPedido` ya existen).
  - `src/graphql/resolvers/index.ts`: **sin cambios** (`...pedidoResolvers.Query` y `...pedidoResolvers.Mutation` ya están registrados en `resolversBase`).
  - `src/graphql/resolvers/mesa.resolvers.ts`: **sin cambios** (`Mesa.pedidos` corresponde a `018`).
  - `src/tipos.ts`, `src/graphql/errores.ts`, `src/graphql/seguridad.ts`, `src/routes/pedidos.routes.ts`, `tests/pedidos.test.ts`, `tests/seguridad.test.ts` y `tests/graphql/010-crear-pedido.*.test.ts`: **sin cambios**.
- **Coordinación Git:** si la rama `013` (Falla #28) modifica la firma de `Query.pedidos` o si `003` (`DataLoader`) edita `pedido.resolvers.ts`, la rama que se integre segunda contra `develop` resuelve los cambios en el `rebase` antes del Pull Request.

### 1.2 Traducción única de estados entre base de datos y enum (`pedidos.service.ts` + re-export en `pedido.resolvers.ts`)
- Se mueve `ESTADO_DOMINIO_A_GRAPHQL` y la función `estadoDominioAGraphQL(estado: string): EstadoPedido` desde `src/graphql/resolvers/pedido.resolvers.ts` hacia `src/services/pedidos.service.ts`, evitando duplicar el mapeo entre la `010` y la `015` y respetando la dirección de dependencias (`resolvers -> services`).
- En `src/services/pedidos.service.ts` se importa el tipo generado del enum únicamente a nivel de tipos, siguiendo exactamente la convención de `src/services/comentarios.service.ts` (rama `016`):
  ```ts
  import type { EstadoPedido } from '../graphql/generated/types';
  ```
  No se agrega ningún tipo duplicado en `src/tipos.ts`; un `import type` se borra en tiempo de compilación y no introduce dependencias en tiempo de ejecución ni ciclos.
- `estadoDominioAGraphQL` normaliza la entrada con `estado.toLowerCase()` antes de consultar el mapa cerrado en minúsculas:
  ```ts
  const ESTADO_DOMINIO_A_GRAPHQL: Readonly<Record<string, EstadoPedido>> = {
    pendiente: 'PENDIENTE',
    abierto: 'PENDIENTE',
    en_preparacion: 'EN_PREPARACION',
    preparando: 'EN_PREPARACION',
    listo: 'LISTO',
    entregado: 'ENTREGADO',
    cancelado: 'CANCELADO',
  };

  export function estadoDominioAGraphQL(estado: string): EstadoPedido {
    const clave = estado.toLowerCase();
    if (Object.hasOwn(ESTADO_DOMINIO_A_GRAPHQL, clave)) {
      return ESTADO_DOMINIO_A_GRAPHQL[clave];
    }
    throw new Error('Estado de pedido desconocido en la base de datos.');
  }
  ```
- En `src/graphql/resolvers/pedido.resolvers.ts` se mantiene la re-exportación:
  ```ts
  export { estadoDominioAGraphQL } from '../../services/pedidos.service';
  ```
  para que `tests/graphql/010-crear-pedido.unit.test.ts` siga importando `estadoDominioAGraphQL` desde `pedido.resolvers.ts` sin modificar ningún test existente (`AGENTS.md` §4.3).
- Mapas complementarios cerrados en `src/services/pedidos.service.ts`:
  - **Escritura canónica en minúsculas:**
    ```ts
    const ESTADO_GRAPHQL_A_DOMINIO: Readonly<Record<EstadoPedido, EstadoPedidoDominio>> = {
      PENDIENTE: 'pendiente',
      EN_PREPARACION: 'en_preparacion',
      LISTO: 'listo',
      ENTREGADO: 'entregado',
      CANCELADO: 'cancelado',
    };
    ```
  - **Formas equivalentes para filtrado SQL (`LOWER(estado)`):**
    ```ts
    export const FORMAS_DB_POR_ESTADO: Readonly<Record<EstadoPedido, readonly string[]>> = {
      PENDIENTE: ['pendiente', 'abierto'],
      EN_PREPARACION: ['en_preparacion', 'preparando'],
      LISTO: ['listo'],
      ENTREGADO: ['entregado'],
      CANCELADO: ['cancelado'],
    };
    ```

### 1.3 Máquina de estados pura en `src/services/pedidos.service.ts`
- Definida como estructura inmutable y funciones puras sin acceso a base de datos:
  ```ts
  export const MENSAJE_ESTADO_PEDIDO_INVALIDO =
    'El estado del pedido indicado no es válido.';
  export const MENSAJE_PEDIDO_NO_ENCONTRADO = 'El pedido solicitado no existe.';
  export const MENSAJE_TRANSICION_INVALIDA =
    'La transición de estado solicitada no está permitida.';
  export const MENSAJE_CONFLICTO_CONCURRENCIA =
    'El estado del pedido cambió antes de aplicar la actualización.';

  export const TRANSICIONES_VALIDAS: Readonly<
    Record<EstadoPedido, readonly EstadoPedido[]>
  > = {
    PENDIENTE: ['EN_PREPARACION', 'CANCELADO'],
    EN_PREPARACION: ['LISTO'],
    LISTO: ['ENTREGADO'],
    ENTREGADO: [],
    CANCELADO: [],
  };

  export function esTransicionValida(
    actual: EstadoPedido,
    destino: EstadoPedido
  ): boolean {
    return TRANSICIONES_VALIDAS[actual].includes(destino);
  }

  export function validarTransicionEstado(
    actual: EstadoPedido,
    destino: EstadoPedido
  ): void {
    if (!esTransicionValida(actual, destino)) {
      throw new ErrorValidacion(MENSAJE_TRANSICION_INVALIDA);
    }
  }
  ```
- Cubre de forma exhaustiva las 25 combinaciones posibles de `(EstadoPedido, EstadoPedido)`: únicamente las 4 transiciones especificadas devuelven `true`; las 21 restantes (incluidas las 5 de mismo estado `X -> X`) devuelven `false` y lanzan `ErrorValidacion(MENSAJE_TRANSICION_INVALIDA)`.

### 1.4 Consulta de cola `listarPedidos` en `src/services/pedidos.service.ts`
- Interfaz de entrada:
  ```ts
  export interface FiltroPedidosGraphQL {
    readonly mesaId?: number | null;
    readonly estado?: EstadoPedido | null;
  }
  ```
- **Defensa en capas:**
  - Si `filtro?.mesaId !== undefined && filtro.mesaId !== null`: verifica `esEnteroPostgresPositivo(filtro.mesaId)`; si falla, lanza `ErrorValidacion(MENSAJE_MESA_ID_INVALIDO)`.
  - Si `filtro?.estado !== undefined && filtro.estado !== null`: verifica `Object.hasOwn(FORMAS_DB_POR_ESTADO, filtro.estado)`; si falla, lanza `ErrorValidacion(MENSAJE_ESTADO_PEDIDO_INVALIDO)`.
- **Construcción SQL parametrizada compatible con `pg-mem` y `check:security` (`SQLI-01`):**
  - **No se utiliza `= ANY($1::text[])` ni `= ANY($1::int[])`** debido a la limitación conocida de `pg-mem` con arreglos parametrizados.
  - En su lugar, se generan marcadores posicionales escalares (`$1`, `$2`, ...) para cada valor:
    - Para `mesaId`: agrega `params.push(mesaId)` y `condiciones.push(\`mesa_id = $${params.length}\`)`.
    - Para `estado`: obtiene `formas = FORMAS_DB_POR_ESTADO[estado]`. Si tiene 1 forma, agrega `params.push(formas[0])` y `condiciones.push(\`LOWER(estado) = $${params.length}\`)`; si tiene 2 o más formas, agrega cada forma a `params` recolectando sus placeholders `['$1', '$2']` y agrega `condiciones.push(\`LOWER(estado) IN (${placeholders.join(', ')})\`)`.
  - Si `condiciones.length > 0`, compone la cláusula `WHERE` mediante `${condiciones.join(' AND ')}` (permitido explícitamente por la regla `SQLI-01` de `scripts/check-security.ts`, ya que cada condición es una plantilla estática sin interpolar valores del usuario).
  - Ordenamiento final determinista (FIFO): `ORDER BY creado_en ASC, id ASC`.
  - Ejemplo de SQL generado cuando se filtran `mesaId = 4` y `estado = PENDIENTE`:
    ```sql
    SELECT * FROM pedidos
     WHERE mesa_id = $1 AND LOWER(estado) IN ($2, $3)
     ORDER BY creado_en ASC, id ASC
    ```
    con `params = [4, 'pendiente', 'abierto']`.

### 1.5 Cambio de estado `cambiarEstadoPedido` con control optimista de concurrencia
- Firma:
  ```ts
  export async function cambiarEstadoPedido(
    id: number,
    estadoDestino: EstadoPedido
  ): Promise<Pedido | null>
  ```
- Flujo:
  1. Validación defensiva: `esEnteroPostgresPositivo(id)` → `ErrorValidacion(MENSAJE_PEDIDO_ID_INVALIDO)`; `Object.hasOwn(ESTADO_GRAPHQL_A_DOMINIO, estadoDestino)` → `ErrorValidacion(MENSAJE_ESTADO_PEDIDO_INVALIDO)`.
  2. Lectura del estado actual: `const pedidoActual = await obtenerPedidoPorId(id);`. Si es `null`, retorna `null` (el resolver lo traduce a `NOT_FOUND`).
  3. Traducción y máquina de estados:
     ```ts
     const estadoActualEnum = estadoDominioAGraphQL(pedidoActual.estado);
     validarTransicionEstado(estadoActualEnum, estadoDestino);
     ```
     Si el pedido venía de REST en `'abierto'` o `'preparando'`, `estadoActualEnum` es `'PENDIENTE'` o `'EN_PREPARACION'`.
  4. Actualización optimista condicionada al valor crudo leído (`pedidoActual.estado`), compatible con `pg-mem` y con valores heredados:
     ```ts
     const estadoCanonico = ESTADO_GRAPHQL_A_DOMINIO[estadoDestino];
     const { rows } = await db.query<Pedido>(
       `UPDATE pedidos
           SET estado = $1
         WHERE id = $2
           AND estado = $3
        RETURNING *`,
       [estadoCanonico, id, pedidoActual.estado]
     );
     ```
  5. Resolución del resultado:
     - Si `rows[0]` existe → devuelve `rows[0]` (con el nuevo estado en minúsculas canónicas).
     - Si `rows.length === 0` → re-consulta `const existente = await obtenerPedidoPorId(id);`:
       - si `!existente` → devuelve `null` (el resolver lanza `NOT_FOUND`);
       - si `existente` → lanza `new ErrorValidacion(MENSAJE_CONFLICTO_CONCURRENCIA)` (el resolver lanza `BAD_USER_INPUT`).
- Las funciones REST heredadas (`crear`, `listar`, `obtenerConItems`, `cambiarEstado`) y `ESTADOS_PERMITIDOS` permanecen intactas sin modificación alguna.

### 1.6 Esquemas Zod y resolvers delgados (`src/graphql/resolvers/pedido.resolvers.ts`)
- Se reutilizan `esquemaIdMesa` y `esquemaIdPedido` existentes sin modificar `esquemaIdPedido` (`id` es `ID!` en el SDL, por lo que GraphQL garantiza que nunca falte).
- Esquemas nuevos (entrada == salida, sin `.transform()`, para cumplir `validarConZod<T>`, y cada regla con su mensaje propio en castellano):
  - `esquemaEstadoPedido`:
    ```ts
    export const esquemaEstadoPedido = z.enum(
      ['PENDIENTE', 'EN_PREPARACION', 'LISTO', 'ENTREGADO', 'CANCELADO'],
      { message: MENSAJE_ESTADO_PEDIDO_INVALIDO }
    );
    ```
  - `esquemaFiltroPedidos`:
    ```ts
    export const esquemaFiltroPedidos = z
      .object(
        {
          mesaId: esquemaIdMesa.nullish(),
          estado: esquemaEstadoPedido.nullish(),
        },
        { invalid_type_error: MENSAJE_INPUT_INVALIDO }
      )
      .strict(MENSAJE_INPUT_INVALIDO);
    ```
  - `esquemaCambiarEstadoPedido`:
    ```ts
    export const esquemaCambiarEstadoPedido = z
      .object(
        {
          id: esquemaIdPedido,
          estado: esquemaEstadoPedido,
        },
        { invalid_type_error: MENSAJE_INPUT_INVALIDO }
      )
      .strict(MENSAJE_INPUT_INVALIDO);
    ```
- Constantes de roles permitidos:
  - `ROLES_VER_COLA = ['barista', 'mozo', 'admin'] as const;`
  - `ROLES_CAMBIAR_ESTADO = ['barista', 'admin'] as const;`
- Resolvers en `pedidoResolvers`:
  - `Query.pedidos`:
    1. `exigirRol(context, ROLES_VER_COLA);`
    2. `const filtro = validarConZod(esquemaFiltroPedidos, args);`
    3. Delega en `listarPedidos({ mesaId: filtro.mesaId ?? null, estado: filtro.estado ?? null })`, traduciendo `ErrorValidacion` a `errorEntradaInvalida(err.message)`.
  - `Mutation.cambiarEstadoPedido`:
    1. `exigirRol(context, ROLES_CAMBIAR_ESTADO);`
    2. `const { id, estado } = validarConZod(esquemaCambiarEstadoPedido, args);`
    3. Delega en `cambiarEstadoPedido(Number(id), estado)`:
       - si devuelve `null`, lanza `errorNoEncontrado(MENSAJE_PEDIDO_NO_ENCONTRADO)`;
       - si captura `ErrorValidacion`, lanza `errorEntradaInvalida(err.message)`;
       - si tiene éxito, retorna el `Pedido` actualizado (que los *field resolvers* existentes de `Pedido`, `Mesa` e `ItemPedido` proyectan al contrato SDL).

### 1.7 Aislamiento, limpieza de datos en `pg-mem` y prueba de concurrencia
- Los tests Vitest corren sobre `pg-mem` (`src/db.ts`, con `NODE_ENV=test` y sin `USE_REAL_DB`).
- **Limpieza en `afterEach`:** igual que en `010`, `011` y `017`, eliminar registros de a uno en un bucle parametrizado (`DELETE FROM pedido_items WHERE pedido_id = $1`, `DELETE FROM pedidos WHERE id = $1`, `DELETE FROM usuarios WHERE id = $1` si se crearon usuarios temporales), sin usar nunca `= ANY($1::int[])`.
- **Prueba de concurrencia (`CA-5`):** en `tests/graphql/015-cola-de-la-barra-api.unit.test.ts`, se crea un pedido real en `pg-mem` en estado `'pendiente'` y se espía `db.query` con `vi.spyOn(db, 'query')` para interceptar la sentencia `UPDATE pedidos SET estado = $1 WHERE id = $2 AND estado = $3 RETURNING *`:
  - **Escenario A (otro barista cambió el estado):** el espía devuelve `{ rows: [], rowCount: 0 }` en el `UPDATE` (simulando que otro barista actualizó el estado a `'en_preparacion'` justo antes) y en la relectura devuelve la fila con `estado: 'en_preparacion'` → `cambiarEstadoPedido` debe rechazar con `ErrorValidacion(MENSAJE_CONFLICTO_CONCURRENCIA)`.
  - **Escenario B (pedido eliminado entre lectura y escritura):** el espía devuelve `{ rows: [], rowCount: 0 }` tanto en el `UPDATE` como en la relectura → `cambiarEstadoPedido` debe devolver `null` (que el resolver traduce a `NOT_FOUND`).
  - Se restaura `vi.restoreAllMocks()` en `afterEach`, sin modificar ningún archivo de test existente.

---

## 2. Archivos a Crear o Modificar

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `src/services/pedidos.service.ts` | Modificar | Importar `type { EstadoPedido } from '../graphql/generated/types'`; alojar `estadoDominioAGraphQL` (normalizando `.toLowerCase()`), `ESTADO_GRAPHQL_A_DOMINIO`, `FORMAS_DB_POR_ESTADO`, la máquina de estados pura (`TRANSICIONES_VALIDAS`, `esTransicionValida`, `validarTransicionEstado`), las constantes de mensaje y las funciones `listarPedidos` y `cambiarEstadoPedido`. Conservar intactas las funciones REST heredadas (`crear`, `listar`, `obtenerConItems`, `cambiarEstado` y `ESTADOS_PERMITIDOS`). |
| `src/graphql/resolvers/pedido.resolvers.ts` | Modificar | Re-exportar `estadoDominioAGraphQL` desde `../../services/pedidos.service` (compatibilidad con `010`); agregar `esquemaEstadoPedido`, `esquemaFiltroPedidos`, `esquemaCambiarEstadoPedido`, `Query.pedidos` y `Mutation.cambiarEstadoPedido` respetando `exigirRol` → `validarConZod` → servicio. Mantener `esquemaIdPedido` sin cambios. |
| `tests/graphql/015-cola-de-la-barra-api.unit.test.ts` | Crear *(fase roja)* | Tests unitarios de la máquina de estados (todas las transiciones válidas e inválidas), `estadoDominioAGraphQL`, esquemas Zod, `listarPedidos`, `cambiarEstadoPedido`, concurrencia y consultas parametrizadas. |
| `tests/graphql/015-cola-de-la-barra-api.resolver.test.ts` | Crear *(fase roja)* | Tests de resolvers con `executeOperation` cubriendo los 4 contextos de rol (`ADMIN`, `BARISTA`, `MOZO`, `CLIENTE`) más anónimo, orden de chequeos, filtros, flujo completo (incluidos pedidos REST), errores y Falla #3 (coerción SQLi en `mesaId`). |
| `tests/graphql/015-cola-de-la-barra-api.http.test.ts` | Crear *(fase roja)* | Tests de integración HTTP contra `POST /graphql` con cookie `sid` real (y rechazo de `Mutation.cambiarEstadoPedido` por `GET /graphql`), cubriendo autorización, cola filtrada, cambios de estado y Falla #3. |

---

## 3. Riesgos de Seguridad y Controles

| Riesgo | Control aplicado | Verificación |
|---|---|---|
| **Acceso sin sesión o por rol no autorizado a la cola o cambios de estado** | `exigirRol(context, ['barista', 'mozo', 'admin'])` al inicio de `Query.pedidos` y `exigirRol(context, ['barista', 'admin'])` al inicio de `Mutation.cambiarEstadoPedido`, antes de Zod y del servicio. | `CA-1`, `CA-2` (resolver y HTTP con anónimo y los 4 roles). |
| **Inyección SQL en filtro por mesa (Falla #3 TP4) y filtro por estado (Fallas #1–#4)** | Coerción estricta `Int` en GraphQL + `formatearErrorGraphQL` (`019`) rechaza `"' OR '1'='1"` antes de entrar al resolver; `listarPedidos` y `cambiarEstadoPedido` usan únicamente marcadores `$1, $2, ...` y `condiciones.join(' AND ')` sobre listas blancas cerradas (sin `= ANY` por `pg-mem`). | `CA-6`, espía de `db.query`, `npm run check:security` (`SQLI-01`, `SQLI-02`). |
| **Reflejo de entradas / XSS reflejado (Fallas #5–#7)** | Todos los mensajes de error (Zod, servicio y `MENSAJE_VARIABLES_INVALIDAS`) son constantes estáticas en castellano que nunca interpolan `id`, `mesaId` ni `estado`. | `CA-3`, `CA-4`, `CA-6`. |
| **Bypass del flujo de negocio o condición de carrera entre baristas** | Máquina de estados pura con lista blanca de 4 transiciones + `UPDATE ... WHERE id = $2 AND estado = $3 RETURNING *` con relectura ante `0` filas. | `CA-2`, `CA-3`, `CA-5`. |
| **Ejecución de mutación por `GET` / CSRF (Falla #8 + Func. 1)** | `Mutation.cambiarEstadoPedido` corre exclusivamente sobre `POST /graphql` con `Content-Type: application/json` y `rechazarMutacionesPorGet`. | `CA-2` (test HTTP con `GET /graphql`). |
| **Regresión en `010`, `011`, `017` y rutas REST heredadas antes de `020`** | Re-exportación de `estadoDominioAGraphQL` en `pedido.resolvers.ts`, sin modificar `esquemaIdPedido`, `crear`, `listar`, `cambiarEstado`, `ESTADOS_PERMITIDOS` ni tests heredados. | `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad`, `npm run check:security`. |
