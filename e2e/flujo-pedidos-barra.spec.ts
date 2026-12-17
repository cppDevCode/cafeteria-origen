import { expect, test, type APIRequestContext } from '@playwright/test';

interface RespuestaGraphQL<TData> {
  readonly data?: TData;
  readonly errors?: ReadonlyArray<{
    readonly message?: string;
    readonly extensions?: {
      readonly code?: string;
    };
  }>;
}

async function ejecutarGraphQL<TData>(
  request: APIRequestContext,
  query: string,
  variables?: Record<string, unknown>
): Promise<TData> {
  const respuesta = await request.post('/graphql', {
    headers: { 'Content-Type': 'application/json' },
    data: { query, variables: variables ?? {} },
  });

  expect(respuesta.status()).toBe(200);
  const cuerpo = (await respuesta.json()) as RespuestaGraphQL<TData>;
  expect(cuerpo.errors).toBeUndefined();
  expect(cuerpo.data).toBeDefined();
  if (!cuerpo.data) {
    throw new Error('La respuesta GraphQL no devolvió data.');
  }
  return cuerpo.data;
}

test.describe.serial(
  '021 — E2E flujo completo pedidos (index.html) -> cola de barra (barra.html)',
  () => {
    let pedidoIdCreado = '';

    test.beforeAll(async ({ request }) => {
      const resReset = await ejecutarGraphQL<{ resetear: boolean }>(
        request,
        'mutation ResetearE2E { resetear }'
      );
      expect(resReset.resetear).toBe(true);

      const resSembrar = await ejecutarGraphQL<{ sembrar: boolean }>(
        request,
        'mutation SembrarE2E { sembrar }'
      );
      expect(resSembrar.sembrar).toBe(true);
    });

    test('CA-2: cliente agrega productos del catalogo sembrado en index.html, elige Mesa 4 y confirma pedido en estado PENDIENTE', async ({
      page,
    }) => {
      await page.goto('/');

      await expect(page.locator('#productos-grid .product-card').first()).toBeVisible();

      const tarjetaEspresso = page.locator('.product-card', {
        hasText: 'Espresso Mediano Colombia',
      });
      await expect(tarjetaEspresso).toHaveCount(1);
      await tarjetaEspresso.locator('.btn-agregar').click();
      await tarjetaEspresso.locator('.btn-agregar').click();

      const tarjetaMuffin = page.locator('.product-card', {
        hasText: 'Muffin de chocolate',
      });
      await expect(tarjetaMuffin).toHaveCount(1);
      await tarjetaMuffin.locator('.btn-agregar').click();

      const carrito = page.locator('#carrito');
      await expect(carrito).toContainText('Espresso Mediano Colombia');
      await expect(carrito).toContainText('Muffin de chocolate');
      await expect(page.locator('#resumen-total')).toContainText('17.220');

      await page.locator('#pedido-mesa').selectOption('4');
      await page.locator('#form-pedido button[type="submit"]').click();

      const feedback = page.locator('#pedido-feedback');
      await expect(feedback).toHaveClass(/is-ok/);
      await expect(feedback).toContainText('PENDIENTE');
      await expect(feedback).toContainText('Mesa 4');
      await expect(feedback).toContainText('17.220');

      await expect(carrito).toContainText('El carrito está vacío.');

      const inputSeguimiento = page.locator('#seguimiento-id');
      await expect(inputSeguimiento).toHaveValue(/^[1-9]\d*$/);
      pedidoIdCreado = await inputSeguimiento.inputValue();
      await expect(feedback).toContainText(`#${pedidoIdCreado}`);
    });

    test('CA-3: barista inicia sesion en barra.html, visualiza el pedido de Mesa 4, lo avanza hasta LISTO y se persiste en la API real', async ({
      page,
      request,
    }) => {
      expect(pedidoIdCreado).toMatch(/^[1-9]\d*$/);

      const contrasenaBarista = process.env.BARISTA_PASSWORD;
      expect(
        contrasenaBarista,
        'BARISTA_PASSWORD debe estar definida en playwright.config.ts'
      ).toBeTruthy();

      await page.goto('/barra.html');
      await expect(page.locator('#vista-login')).toBeVisible();

      await page.locator('#login-usuario').fill('barista');
      await page.locator('#login-password').fill(contrasenaBarista ?? '');
      await page.locator('#form-login-barra button[type="submit"]').click();

      await expect(page.locator('#vista-barra')).toBeVisible();

      const tarjetaPendiente = page.locator(
        `#lista-pendientes .pedido-card[data-pedido-id="${pedidoIdCreado}"]`
      );
      await expect(tarjetaPendiente).toBeVisible();
      await expect(tarjetaPendiente).toContainText('Mesa 4');
      await expect(tarjetaPendiente).toContainText('2× Espresso Mediano Colombia');
      await expect(tarjetaPendiente).toContainText('1× Muffin de chocolate');
      await expect(tarjetaPendiente.locator('.badge-pendiente')).toHaveText('PENDIENTE');

      await tarjetaPendiente
        .locator('.btn-avanzar-estado[data-estado="EN_PREPARACION"]')
        .click();

      const tarjetaEnPreparacion = page.locator(
        `#lista-en-preparacion .pedido-card[data-pedido-id="${pedidoIdCreado}"]`
      );
      await expect(tarjetaEnPreparacion).toBeVisible();
      await expect(tarjetaEnPreparacion.locator('.badge-en-preparacion')).toHaveText(
        'EN_PREPARACION'
      );

      await tarjetaEnPreparacion
        .locator('.btn-avanzar-estado[data-estado="LISTO"]')
        .click();

      await expect(
        page.locator(`#lista-pendientes .pedido-card[data-pedido-id="${pedidoIdCreado}"]`)
      ).toHaveCount(0);
      await expect(
        page.locator(
          `#lista-en-preparacion .pedido-card[data-pedido-id="${pedidoIdCreado}"]`
        )
      ).toHaveCount(0);

      await expect(page.locator('#seccion-listos')).toBeVisible();
      const tarjetaLista = page.locator(
        `#lista-listos .pedido-card[data-pedido-id="${pedidoIdCreado}"]`
      );
      await expect(tarjetaLista).toBeVisible();
      await expect(tarjetaLista.locator('.badge-listo')).toHaveText('LISTO');

      const feedbackBarra = page.locator('#barra-feedback');
      await expect(feedbackBarra).toContainText(`#${pedidoIdCreado}`);
      await expect(feedbackBarra).toContainText('LISTO');

      const verificacion = await ejecutarGraphQL<{
        pedido: { id: string; estado: string } | null;
      }>(
        request,
        'query VerificarEstadoPedidoE2E($id: ID!) { pedido(id: $id) { id estado } }',
        { id: pedidoIdCreado }
      );
      expect(verificacion.pedido).toEqual({
        id: pedidoIdCreado,
        estado: 'LISTO',
      });
    });
  }
);
