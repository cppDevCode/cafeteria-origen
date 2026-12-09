# Tareas 005 — Falla #26: Abuso de Alias y Protección contra Fuerza Bruta por Intento en Login

Cada tarea indica los archivos involucrados y el test automatizado exacto que verifica sus criterios de aceptación (`CA-1` a `CA-7`).

- [ ] **T-1: Implementar regla AST `limiteDeAlias(5)` y preservación de `codigoSeguridad` en `seguridad.ts`**
  - **Archivos:** `src/graphql/seguridad.ts`.
  - **Tests que la cubren (`tests/graphql/005-falla-26-alias.unit.test.ts`):**
    - `'CA-1: limiteDeAlias rechaza documentos con mas de 5 alias directos y CA-3 acepta hasta 5 alias'`
    - `'CA-2: limiteDeAlias contabiliza alias dentro de fragmentos nombrados e inline evitando evasion'`

- [ ] **T-2: Implementar módulo `rate-limit.ts` por cuenta (5) y por IP (10) con expiración de ventana**
  - **Archivos:** `src/graphql/rate-limit.ts`, `src/graphql/seguridad.ts`.
  - **Tests que la cubren (`tests/graphql/005-falla-26-alias.unit.test.ts`):**
    - `'CA-4: rateLimit bloquea la cuenta al sexto intento fallido con TOO_MANY_REQUESTS sin afectar otras cuentas'`
    - `'CA-6: rateLimit bloquea la IP tras 10 intentos fallidos rotando cuentas distintas'`
    - `'CA-7: rateLimit reinicia fallos tras login exitoso previo al bloqueo y libera al vencer la ventana de 15 minutos'`

- [ ] **T-3: Registrar `limiteDeAlias` en `servidor.ts` e integrar rate limit por intento en `usuario.resolvers.ts`**
  - **Archivos:** `src/graphql/servidor.ts`, `src/graphql/resolvers/usuario.resolvers.ts`.
  - **Tests que la cubren (`tests/graphql/005-falla-26-alias.resolver.test.ts`):**
    - `'CA-1: executeOperation rechaza mutacion con 6 alias login con BAD_USER_INPUT sin invocar autenticacion'`
    - `'CA-2: executeOperation rechaza 6 alias repartidos en fragmentos con BAD_USER_INPUT'`
    - `'CA-3: executeOperation permite consulta con exactamente 5 alias'`
    - `'CA-4: executeOperation bloquea el sexto intento de login sobre una cuenta con TOO_MANY_REQUESTS incluso con clave correcta'`
    - `'CA-5: executeOperation contabiliza cada alias login ejecutado dentro de una misma operacion'`

- [ ] **T-4: Migrar `tests/seguridad-fuerza-bruta.test.ts` a integración HTTP sobre `POST /graphql`**
  - **Archivos:** `tests/graphql/005-falla-26-alias.http.test.ts`.
  - **Tests que la cubren (`tests/graphql/005-falla-26-alias.http.test.ts`):**
    - `'CA-1: POST /graphql rechaza ataque con multiples alias login por encima de 5 con BAD_USER_INPUT'`
    - `'CA-4: POST /graphql bloquea intentos repetidos de login sobre una cuenta con TOO_MANY_REQUESTS mientras otra cuenta en otra IP sigue operativa'`
    - `'CA-5: POST /graphql cuenta intentos fallidos enviados con alias dentro de peticiones combinadas'`
    - `'CA-6: POST /graphql bloquea password spraying desde la misma IP tras 10 intentos aunque cambie de usuario e ignora X-Forwarded-For falso'`

- [ ] **T-5: Verificación integral de calidad y seguridad**
  - **Comandos:** `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad`, `npm run check:security`.

---

## Tabla de Equivalencias para Limpieza en Rama `020` (`feat/020-falla-32-tamano-y-limpieza-rest`)

| Test / Control del TP4 (conservado hasta rama `020`) | Cobertura equivalente migrada a `/graphql` en `005` |
|---|---|
| `tests/seguridad-fuerza-bruta.test.ts` — `'el login bloquea o limita los intentos repetidos'` | **CA-4**, **CA-5** y **CA-6** en `005-falla-26-alias.http.test.ts` |
| `tests/seguridad-fuerza-bruta.test.ts` — `'el login correcto sigue funcionando después de un bloqueo'` | **CA-4** y **CA-7** en `005-falla-26-alias.http.test.ts` y `005-falla-26-alias.unit.test.ts` |
| Control `AUTH-04` en `scripts/check-security.ts` (`rateLimit` sobre login) | `src/graphql/rate-limit.ts` (`verificarRateLimitLogin`) invocado en cada ejecución de `Mutation.login` |
