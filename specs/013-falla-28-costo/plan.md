# Plan técnico 013 — Falla #28: Consultas Costosas y Paginación Acotada

## 1. Archivos a crear o modificar

| Archivo | Cambio |
|---|---|
| `src/graphql/schema.graphql` | Agregar `limit: Int` opcional en `Query.productos`, `Query.pedidos`, `Query.resenas`, `Query.usuarios` y `Mesa.pedidos`. |
| `src/graphql/generated/types.ts` | Regenerado automáticamente con `npm run codegen`. |
| `src/graphql/seguridad.ts` | Exportar constantes de costo y paginación (`MAX_COSTO_CONSULTA = 1000`, `MENSAJE_LIMITE_COSTO`, `MIN_LIMITE_LISTADO = 1`, `MAX_LIMITE_LISTADO = 100`, `LIMITE_LISTADO_DEFECTO = 50`, `MENSAJE_LIMITE_LISTADO`), `esquemaLimiteListado`, `calcularCostoOperacion` y la regla AST `limiteDeCosto(maxCosto = MAX_COSTO_CONSULTA): ValidationRule`. |
| `src/graphql/servidor.ts` | Importar `limiteDeCosto` y `MAX_COSTO_CONSULTA` desde `./seguridad` y registrarlos en `validationRules` de `crearServidorApollo` junto a `limiteDeAlias` y `limiteDeProfundidad`. |
| `src/services/catalogo.service.ts` | Agregar `limit?: number` a `FiltrosCatalogo`; validar rango `1..100` si se informa y aplicar `.slice(0, limit)` **después** de `contieneLiteral` y `precioMax` (conservando sin tope la llamada REST heredada cuando `limit` es `undefined`). |
| `src/services/comentarios.service.ts` | Aceptar `limit?: number` en `listarResenas(limit?)`, validando rango `1..100` y aplicando `WHERE autor IS NOT NULL AND texto IS NOT NULL AND calificacion IS NOT NULL AND creado_en IS NOT NULL ORDER BY id DESC LIMIT $1` parametrizado cuando se informa `limit`. |
| `src/services/usuarios.service.ts` | Aceptar `limit?: number` opcional en `listar(limit?)`, validando rango `1..100` y ejecutando `SELECT * FROM usuarios ORDER BY id LIMIT $1` parametrizado cuando se informa `limit` (conservando REST sin cambios cuando es `undefined`). |
| `src/graphql/resolvers/producto.resolvers.ts` | Validar `args.limit` con `esquemaLimiteListado` (defecto `LIMITE_LISTADO_DEFECTO = 50`) y pasarlo a `catalogo.listar`. |
| `src/graphql/resolvers/resena.resolvers.ts` | Validar `args.limit` con `esquemaLimiteListado` (defecto `50`) y pasarlo a `listarResenas(limit)`. |
| `src/graphql/resolvers/admin.resolvers.ts` | Tras `exigirRol(context, ['admin'])`, validar `args.limit` con `esquemaLimiteListado` (defecto `50`) y pasarlo a `usuariosService.listar(limit)`. |
| `tests/graphql/013-falla-28-costo.{unit,resolver,http}.test.ts` | *(Nuevos, fase roja)* Pirámide completa de tests cubriendo `CA-1` a `CA-6`, ejecutada en `npm test` y `npm run test:seguridad`. |

`vitest.seguridad.config.ts` no requiere cambios porque ya incluye `tests/graphql/**/*falla-*.test.ts`.

## 2. Regla AST `limiteDeCosto` (`src/graphql/seguridad.ts`)

### Constantes y esquema `zod` exportados
```ts
export const MAX_COSTO_CONSULTA = 1000;
export const COSTO_CAMPO_ESCALAR = 1;
export const COSTO_CAMPO_OBJETO = 2;
export const COSTO_BASE_LISTA = 5;
export const FACTOR_LISTA_DEFECTO = 10;
export const FACTOR_LISTA_CORTA = 5;
export const MENSAJE_LIMITE_COSTO =
  'La consulta supera el presupuesto máximo de costo permitido.';

export const MIN_LIMITE_LISTADO = 1;
export const MAX_LIMITE_LISTADO = 100;
export const LIMITE_LISTADO_DEFECTO = 50;
export const MENSAJE_LIMITE_LISTADO =
  'El límite de resultados debe ser un entero entre 1 y 100.';

export const esquemaLimiteListado = z
  .number({ invalid_type_error: MENSAJE_LIMITE_LISTADO })
  .int(MENSAJE_LIMITE_LISTADO)
  .min(MIN_LIMITE_LISTADO, MENSAJE_LIMITE_LISTADO)
  .max(MAX_LIMITE_LISTADO, MENSAJE_LIMITE_LISTADO)
  .nullish();
```

### Cálculo de costo dirigido por el esquema (sin `any`)
Se utilizan las primitivas tipadas de `graphql` (`GraphQLSchema`, `GraphQLType`, `getNamedType`, `getNullableType`, `isObjectType`, `isInterfaceType`, `isListType`):

1. Dada una `OperationDefinitionNode`, se obtiene el tipo raíz del esquema (`schema.getQueryType()`, `schema.getMutationType()`, `schema.getSubscriptionType()`).
2. En `calcularCostoSeleccion(selectionSet, tipoPadre, schema, obtenerFragmento, fragmentosEnCurso)`:
   - `Kind.FIELD`:
     - Busca `fieldDef` en `tipoPadre` (desenvuelto con `getNamedType`).
     - Si es metacampo (`!fieldDef`, ej. `__typename`, `__schema`, `__type`): devuelve `1` si es hoja o `COSTO_CAMPO_OBJETO + costoHijos` si tiene `selectionSet`.
     - Si `isListType(getNullableType(fieldDef.type))`:
       - Calcula `factor`:
         - Si el campo define argumento `limit` y el AST trae `limit` literal `Kind.INT` en `1..100`: `Math.ceil(valor / 5)`.
         - Si define `limit` pero se omite, es variable o está fuera de `1..100`: `FACTOR_LISTA_DEFECTO` (`10`).
         - Si es lista sin `limit` (ej. `Pedido.items`, `reportePorOrigen`): `FACTOR_LISTA_CORTA` (`5`).
       - `costoHijos` = suma recursiva de `selectionSet` con el tipo interno de la lista.
       - Suma `COSTO_BASE_LISTA + factor * costoHijos`.
     - Si es objeto compuesto (`selectionSet` presente): suma `COSTO_CAMPO_OBJETO + costoHijos`.
     - Si es escalar/enum: suma `COSTO_CAMPO_ESCALAR` (`1`).
   - `Kind.INLINE_FRAGMENT`: resuelve `typeCondition` (si existe) en `schema` y suma el costo de `selectionSet`.
   - `Kind.FRAGMENT_SPREAD`: si `fragmentosEnCurso.has(nombre)`, omite (guardia anti-ciclos); si existe el fragmento, clona `fragmentosEnCurso` agregando `nombre` y suma el costo de `fragmento.selectionSet` bajo su `typeCondition`.
3. `limiteDeCosto(maxCosto = MAX_COSTO_CONSULTA)`: en `OperationDefinition`, calcula el costo y si `costo > limite` reporta:
   ```ts
   new GraphQLError(MENSAJE_LIMITE_COSTO, {
     nodes: [operacion],
     extensions: {
       code: 'TOO_MANY_REQUESTS',
       codigoSeguridad: 'TOO_MANY_REQUESTS',
     },
   })
   ```
4. En `src/graphql/servidor.ts`:
   ```ts
   validationRules: [
     limiteDeAlias(MAX_ALIAS_POR_OPERACION),
     limiteDeProfundidad(MAX_PROFUNDIDAD_CONSULTA),
     limiteDeCosto(MAX_COSTO_CONSULTA),
   ],
   ```

## 3. Paginación en servicios y resolvers

- **Defensa en capas:** si un servicio recibe `limit !== undefined` y `!esEnteroEnRango(limit, MIN_LIMITE_LISTADO, MAX_LIMITE_LISTADO)`, lanza `ErrorValidacion(MENSAJE_LIMITE_LISTADO)`.
- **SQL parametrizado:** `comentarios.service.ts` y `usuarios.service.ts` usan `LIMIT $1` con parámetros posicionales (cero `${...}` en SQL).
- **`catalogo.service.ts`:** mantiene el filtrado en memoria de `contieneLiteral` (comodines `%`/`_` en `pg-mem`) y `precioMax` (calculado por `calcularPrecio()`), y recién al final recorta `.slice(0, limit)` para no perder resultados válidos antes de filtrar.
- **Resolvers delgados:** `producto.resolvers.ts`, `resena.resolvers.ts` y `admin.resolvers.ts` validan `args.limit` con `validarConZod(esquemaLimiteListado, args.limit) ?? LIMITE_LISTADO_DEFECTO` (en `usuarios`, siempre **después** de `exigirRol(context, ['admin'])`).

## 4. Controles de seguridad y verificación

| Control | Aplicación |
|---|---|
| Falla #28 (DoS por complejidad/costo) | `limiteDeCosto(1000)` en validación AST previa a ejecución, rechazando con `TOO_MANY_REQUESTS` sin tocar la base. |
| Paginación acotada | `limit` validado por `zod` (`1..100`, defecto `50`) con `BAD_USER_INPUT` sin reflejar la entrada. |
| Anti-evasión con fragmentos | Expansión completa de fragmentos nombrados (incluidos repetidos) e inline, más guardia anti-ciclos. |
| Compatibilidad con `production` (`019`) | `codigoSeguridad: 'TOO_MANY_REQUESTS'` preserva el mensaje y código sin filtrar metadatos ni esquema. |
| Retrocompatibilidad | Todas las suites existentes (`001`–`019` y `test:rest`) pasan sin cambios. |

## 5. Riesgos y mitigaciones

- **Interacción entre `limit: 500` y `limiteDeCosto`:** al no multiplicar por literales `> 100` en el AST (usando `FACTOR_LISTA_DEFECTO`), `productos(limit: 500) { id nombre }` llega a `zod` y responde `BAD_USER_INPUT`, mientras que `pedidos(limit: 100)` con un árbol relacional pesado o listas anidadas sí dispara `TOO_MANY_REQUESTS`.
- **Modificación de `schema.graphql`:** sólo agrega argumentos opcionales `limit: Int`; ninguna query o mutación existente se rompe. Se ejecuta `npm run codegen` y `npm run typecheck` para mantener el contrato sincronizado.
