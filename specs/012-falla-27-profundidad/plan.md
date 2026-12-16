# Plan técnico 012 — Falla #27: Consultas Profundas (`limiteDeProfundidad`)

## 1. Archivos a crear o modificar

| Archivo | Cambio |
|---|---|
| `src/graphql/seguridad.ts` | Exportar `MAX_PROFUNDIDAD_CONSULTA = 6`, `MENSAJE_LIMITE_PROFUNDIDAD`, `calcularProfundidadSeleccion` (o función auxiliar pura) y la regla AST `limiteDeProfundidad(maxProfundidad = MAX_PROFUNDIDAD_CONSULTA): ValidationRule`. |
| `src/graphql/servidor.ts` | Importar `limiteDeProfundidad` y `MAX_PROFUNDIDAD_CONSULTA` desde `./seguridad` y registrarlos en `validationRules` de `crearServidorApollo`. |
| `src/graphql/schema.graphql` | **Sin cambios.** |
| `vitest.seguridad.config.ts` | **Sin cambios** (ya incluye `tests/graphql/**/*falla-*.test.ts`). |
| `tests/graphql/012-falla-27-profundidad.{unit,resolver,http}.test.ts` | *(Nuevos, fase roja)* Pirámide completa de tests cubriendo `CA-1` a `CA-6`, ejecutada en `npm test` y `npm run test:seguridad`. |

## 2. Diseño de la regla AST (`src/graphql/seguridad.ts`)

### Constantes exportadas
```ts
export const MAX_PROFUNDIDAD_CONSULTA = 6;
export const MENSAJE_LIMITE_PROFUNDIDAD =
  'La consulta supera la profundidad máxima permitida de 6 niveles.';
```

### Cálculo recursivo de profundidad
Siguiendo exactamente la estructura de `contarAliasEnSeleccion` ya presente en `src/graphql/seguridad.ts`:

```ts
function calcularProfundidadSeleccion(
  selectionSet: SelectionSetNode,
  context: ValidationContext,
  nivelActual: number,
  fragmentosEnCurso: ReadonlySet<string>
): number {
  let maxProfundidad = nivelActual;

  for (const seleccion of selectionSet.selections) {
    if (seleccion.kind === Kind.FIELD) {
      const nivelCampo = nivelActual + 1;
      const profundidadRama = seleccion.selectionSet
        ? calcularProfundidadSeleccion(
            seleccion.selectionSet,
            context,
            nivelCampo,
            fragmentosEnCurso
          )
        : nivelCampo;
      if (profundidadRama > maxProfundidad) {
        maxProfundidad = profundidadRama;
      }
      continue;
    }

    if (seleccion.kind === Kind.INLINE_FRAGMENT) {
      const profundidadInline = calcularProfundidadSeleccion(
        seleccion.selectionSet,
        context,
        nivelActual,
        fragmentosEnCurso
      );
      if (profundidadInline > maxProfundidad) {
        maxProfundidad = profundidadInline;
      }
      continue;
    }

    if (seleccion.kind === Kind.FRAGMENT_SPREAD) {
      const nombre = seleccion.name.value;
      if (fragmentosEnCurso.has(nombre)) {
        continue;
      }

      const fragmento = context.getFragment(nombre);
      if (!fragmento) {
        continue;
      }

      const siguientes = new Set(fragmentosEnCurso);
      siguientes.add(nombre);
      const profundidadFragmento = calcularProfundidadSeleccion(
        fragmento.selectionSet,
        context,
        nivelActual,
        siguientes
      );
      if (profundidadFragmento > maxProfundidad) {
        maxProfundidad = profundidadFragmento;
      }
    }
  }

  return maxProfundidad;
}
```

### Regla `ValidationRule`
```ts
export function limiteDeProfundidad(
  maxProfundidad = MAX_PROFUNDIDAD_CONSULTA
): ValidationRule {
  const limite = Math.max(1, Math.floor(maxProfundidad));

  return (context: ValidationContext) => ({
    OperationDefinition(operacion: OperationDefinitionNode) {
      const profundidad = calcularProfundidadSeleccion(
        operacion.selectionSet,
        context,
        0,
        new Set()
      );
      if (profundidad > limite) {
        context.reportError(
          new GraphQLError(MENSAJE_LIMITE_PROFUNDIDAD, {
            nodes: [operacion],
            extensions: {
              code: 'BAD_USER_INPUT',
              codigoSeguridad: 'BAD_USER_INPUT',
            },
          })
        );
      }
    },
  });
}
```

### Registro en `src/graphql/servidor.ts`
```ts
validationRules: [
  limiteDeAlias(MAX_ALIAS_POR_OPERACION),
  limiteDeProfundidad(MAX_PROFUNDIDAD_CONSULTA),
],
```

## 3. Interacción con controles existentes

- **Apollo Server 4 + `formatearErrorGraphQL` (ramas `005` y `019`):**
  - Al incluir `codigoSeguridad: 'BAD_USER_INPUT'`, `formatearErrorGraphQL` restituye `extensions: { code: 'BAD_USER_INPUT' }`, elimina el metadato interno `codigoSeguridad` de la respuesta final y conserva `MENSAJE_LIMITE_PROFUNDIDAD` incluso cuando `NODE_ENV === 'production'`.
- **Introspección (`004`):** todas las consultas de introspección de la suite `004` tienen profundidad `<= 4`, por lo que siguen en verde sin necesidad de excepciones.
- **Alias (`005`) y batching/CSRF (`006`):** `limiteDeProfundidad` convive en el mismo arreglo `validationRules` que `limiteDeAlias`; el orden no afecta la detección.
- **Resolvers y base de datos:** al ejecutarse en la fase de validación AST de `graphql-js`, ninguna consulta rechazada llega a invocar `context`, resolvers, `DataLoader` ni `db.query`.

## 4. Controles de seguridad y verificación

| Control | Aplicación |
|---|---|
| Falla #27 (DoS por profundidad) | Límite estricto `MAX_PROFUNDIDAD_CONSULTA = 6` en AST antes de ejecutar resolvers. |
| Anti-evasión con fragmentos | Expande fragmentos inline y nombrados al nivel del spread, contando la profundidad efectiva real. |
| Anti-DoS por fragmentos cíclicos | `fragmentosEnCurso` clonado por rama evita recursión infinita y permite reutilización legítima en ramas hermanas. |
| Sin fuga de información | Mensaje fijo en castellano; en producción no revela campos, `codigoSeguridad` ni `stacktrace`. |
| Cero `any` | Tipos exactos de `graphql` (`ValidationRule`, `ValidationContext`, `OperationDefinitionNode`, `SelectionSetNode`). |

## 5. Riesgos y mitigaciones

- **Consultas de prueba de profundidad exacta `6` sin `Mesa.pedidos` implementado aún (018):** en tests de resolver/HTTP se valida profundidad `5` contra un pedido real existente (`pedido { items { producto { variedad { nombre } } } }`) y profundidad `6` contra un `id` inexistente (`pedido(id: "999999") { mesa { pedidos { items { producto { nombre } } } } }`) que supera toda la fase de validación AST y retorna `{ pedido: null }` sin depender de la implementación de `Mesa.pedidos` en la rama `018`.
- **Aislamiento de `NODE_ENV` en tests HTTP:** guardar y restaurar `process.env.NODE_ENV` en `afterEach` (igual que `004` y `019`) para no contaminar suites posteriores.
