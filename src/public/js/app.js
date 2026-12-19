/* =============================================================================
   Cafetería Origen — lógica del sitio público (GraphQL)
   ============================================================================= */

import { consultar, ErrorGraphQL } from './graphql.js';

const CARRITO_KEY = 'origen.carrito';

export const QUERY_LISTAR_PRODUCTOS_MENU = `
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
`;

export const MUTATION_CREAR_PEDIDO = `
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
`;

export const QUERY_CONSULTAR_PEDIDO = `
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
`;

export const QUERY_LISTAR_RESENAS = `
  query ListarResenas {
    resenas {
      id
      autor
      texto
      puntaje
      creadaEn
    }
  }
`;

export const MUTATION_CREAR_RESENA = `
  mutation CrearResena($texto: String!, $puntaje: Int!) {
    crearResena(texto: $texto, puntaje: $puntaje) {
      id
      autor
      texto
      puntaje
      creadaEn
    }
  }
`;

const ETIQUETA_TIPO = {
  EXPRESO: 'Espresso',
  FILTRADO: 'Filtrado',
  PASTELERIA: 'Pastelería',
};

const NORMALIZAR_TIPO = {
  EXPRESO: 'EXPRESO',
  FILTRADO: 'FILTRADO',
  PASTELERIA: 'PASTELERIA',
  espresso: 'EXPRESO',
  filtrado: 'FILTRADO',
  pasteleria: 'PASTELERIA',
};

function formatearPesos(valor) {
  const n = Number(valor || 0);
  return n.toLocaleString('es-AR', { style: 'currency', currency: 'ARS' });
}

export function construirVariablesFiltro({ tipo, origen, texto } = {}) {
  const filtro = {};
  const tipoLimpio = typeof tipo === 'string' ? NORMALIZAR_TIPO[tipo.trim()] : undefined;
  if (tipoLimpio) filtro.tipo = tipoLimpio;

  const origenLimpio = typeof origen === 'string' ? origen.trim() : '';
  if (origenLimpio) filtro.origen = origenLimpio;

  const textoLimpio = typeof texto === 'string' ? texto.trim() : '';
  if (textoLimpio) filtro.texto = textoLimpio;

  return { filtro };
}

export function construirInputPedido(mesaValor, carrito) {
  const textoMesa =
    mesaValor === null || mesaValor === undefined ? '' : String(mesaValor).trim();
  const mesaId = textoMesa.length > 0 ? Number(textoMesa) : null;
  const items = (carrito || []).map((item) => ({
    productoId: String(item.id),
    cantidad: item.cantidad,
  }));
  return { mesaId, items };
}

function esErrorDeAplicacion(err) {
  return err instanceof ErrorGraphQL || (err instanceof Error && err.name === 'ErrorGraphQL');
}

export async function enviarPedidoConCliente({
  consultarFn,
  mesaValor,
  estado,
  feedbackEl,
  guardarCarritoFn,
  renderCarritoFn,
  resetFormFn,
  mostrarSeguimientoFn,
}) {
  feedbackEl.className = 'form-feedback';
  feedbackEl.textContent = 'Enviando…';

  try {
    const input = construirInputPedido(mesaValor, estado.carrito);
    const data = await consultarFn(MUTATION_CREAR_PEDIDO, { input });
    const pedido = data.crearPedido;
    const destino = pedido.mesa ? `Mesa ${pedido.mesa.numero}` : 'Barra';

    feedbackEl.className = 'form-feedback is-ok';
    feedbackEl.textContent =
      `¡Pedido #${pedido.id} recibido (${pedido.estado})! ` +
      `Total ${formatearPesos(pedido.total)}. Destino: ${destino}.`;

    estado.carrito = [];
    guardarCarritoFn();
    renderCarritoFn();
    resetFormFn();
    if (typeof mostrarSeguimientoFn === 'function') {
      mostrarSeguimientoFn(String(pedido.id));
    }
    return true;
  } catch (err) {
    feedbackEl.className = 'form-feedback is-error';
    feedbackEl.textContent = esErrorDeAplicacion(err)
      ? err.message
      : 'Error de conexión con el servidor.';
    return false;
  }
}

export async function enviarResenaConCliente({
  consultarFn,
  texto,
  puntaje,
  feedbackEl,
  resetFormFn,
  recargarResenasFn,
}) {
  feedbackEl.className = 'form-feedback';
  feedbackEl.textContent = 'Publicando…';

  try {
    await consultarFn(MUTATION_CREAR_RESENA, {
      texto: String(texto ?? ''),
      puntaje: Number(puntaje),
    });
    feedbackEl.className = 'form-feedback is-ok';
    feedbackEl.textContent = '¡Gracias por tu reseña!';
    resetFormFn();
    await recargarResenasFn();
    return true;
  } catch (err) {
    feedbackEl.className = 'form-feedback is-error';
    feedbackEl.textContent = esErrorDeAplicacion(err)
      ? err.message
      : 'Error de conexión con el servidor.';
    return false;
  }
}

function iniciarSitioPublico() {
  const $ = (sel) => document.querySelector(sel);

  function cargarCarrito() {
    try {
      return JSON.parse(localStorage.getItem(CARRITO_KEY)) || [];
    } catch {
      return [];
    }
  }

  const estado = {
    tipo: '',
    origen: '',
    texto: '',
    carrito: cargarCarrito(),
    productosPorId: Object.create(null),
  };

  function guardarCarrito() {
    try {
      localStorage.setItem(CARRITO_KEY, JSON.stringify(estado.carrito));
    } catch {
      /* almacenamiento no disponible */
    }
  }

  function renderResultado(filtro, total) {
    const el = $('#resultado-busqueda');
    if (!el) return;

    if (filtro.texto) {
      const strong = document.createElement('strong');
      strong.textContent = filtro.texto;
      el.replaceChildren(
        document.createTextNode('Resultados para '),
        strong,
        document.createTextNode(` — ${total} producto(s)`)
      );
      return;
    }

    el.textContent = `${total} producto(s) en el menú`;
  }

  function renderErrorProductos(mensaje) {
    const grid = $('#productos-grid');
    if (!grid) return;
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = `No se pudo cargar el menú: ${mensaje || 'error desconocido'}`;
    grid.replaceChildren(p);
  }

  function renderProductos(productos) {
    const grid = $('#productos-grid');
    if (!grid) return;

    if (!productos || productos.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'No encontramos productos con esos filtros.';
      grid.replaceChildren(empty);
      return;
    }

    const cards = productos.map((p) => {
      estado.productosPorId[String(p.id)] = p;

      const article = document.createElement('article');
      article.className = 'product-card';

      const top = document.createElement('div');
      top.className = 'product-top';

      const h3 = document.createElement('h3');
      h3.className = 'product-name';
      h3.textContent = p.nombre;

      const price = document.createElement('span');
      price.className = 'product-price';
      price.textContent = formatearPesos(p.precio);

      top.append(h3, price);

      const tagsCont = document.createElement('div');
      tagsCont.className = 'product-tags';

      const tagTipo = document.createElement('span');
      tagTipo.className = 'tag';
      tagTipo.textContent = ETIQUETA_TIPO[p.tipo] || p.tipo;
      tagsCont.appendChild(tagTipo);

      if (p.variedad?.nombre) {
        const tagVar = document.createElement('span');
        tagVar.className = 'tag tag-origen';
        tagVar.textContent = p.variedad.nombre;
        tagsCont.appendChild(tagVar);
      }

      if (p.tamanio) {
        const tagTam = document.createElement('span');
        tagTam.className = 'tag';
        tagTam.textContent = p.tamanio;
        tagsCont.appendChild(tagTam);
      }

      const desc = document.createElement('p');
      desc.className = 'product-desc';
      desc.textContent =
        p.variedad?.descripcion || 'Pastelería artesanal elaborada en la casa.';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-ghost btn-agregar';
      btn.setAttribute('data-id', String(p.id));
      btn.textContent = 'Agregar';

      article.append(top, tagsCont, desc, btn);
      return article;
    });

    grid.replaceChildren(...cards);
  }

  async function cargarProductos() {
    const variables = construirVariablesFiltro({
      tipo: estado.tipo,
      origen: estado.origen,
      texto: estado.texto,
    });
    try {
      const data = await consultar(QUERY_LISTAR_PRODUCTOS_MENU, variables);
      const productos = data.productos || [];
      renderProductos(productos);
      renderResultado(variables.filtro, productos.length);
    } catch (err) {
      const mensaje = esErrorDeAplicacion(err)
        ? err.message
        : 'Error de conexión con el servidor.';
      renderErrorProductos(mensaje);
    }
  }

  function renderCarrito() {
    const cont = $('#carrito');
    const lista = $('#resumen-carrito');
    const totalEl = $('#resumen-total');
    if (!cont || !lista || !totalEl) return;

    if (estado.carrito.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'El carrito está vacío.';
      cont.replaceChildren(empty);
      lista.replaceChildren();
      totalEl.textContent = formatearPesos(0);
      return;
    }

    let total = 0;
    const nodosCarrito = estado.carrito.map((item, indice) => {
      const subtotal = item.precio * item.cantidad;
      total += subtotal;

      const div = document.createElement('div');
      div.className = 'cart-item';

      const info = document.createElement('div');
      const nombre = document.createElement('div');
      nombre.className = 'cart-item-name';
      nombre.textContent = item.nombre;
      const meta = document.createElement('div');
      meta.className = 'cart-item-meta';
      meta.textContent = `${formatearPesos(item.precio)} c/u`;
      info.append(nombre, meta);

      const qty = document.createElement('div');
      qty.className = 'qty-control';

      const btnMenos = document.createElement('button');
      btnMenos.type = 'button';
      btnMenos.setAttribute('data-acc', 'menos');
      btnMenos.setAttribute('data-i', String(indice));
      btnMenos.textContent = '−';

      const spanCant = document.createElement('span');
      spanCant.textContent = String(item.cantidad);

      const btnMas = document.createElement('button');
      btnMas.type = 'button';
      btnMas.setAttribute('data-acc', 'mas');
      btnMas.setAttribute('data-i', String(indice));
      btnMas.textContent = '+';

      qty.append(btnMenos, spanCant, btnMas);

      const right = document.createElement('div');
      const priceDiv = document.createElement('div');
      priceDiv.className = 'cart-item-price';
      priceDiv.textContent = formatearPesos(subtotal);
      const btnQuitar = document.createElement('button');
      btnQuitar.type = 'button';
      btnQuitar.className = 'link-danger';
      btnQuitar.setAttribute('data-acc', 'quitar');
      btnQuitar.setAttribute('data-i', String(indice));
      btnQuitar.textContent = 'Quitar';
      right.append(priceDiv, btnQuitar);

      div.append(info, qty, right);
      return div;
    });

    cont.replaceChildren(...nodosCarrito);

    const lis = estado.carrito.map((item) => {
      const li = document.createElement('li');
      const span1 = document.createElement('span');
      span1.textContent = `${item.nombre} × ${item.cantidad}`;
      const span2 = document.createElement('span');
      span2.textContent = formatearPesos(item.precio * item.cantidad);
      li.append(span1, span2);
      return li;
    });

    lista.replaceChildren(...lis);
    totalEl.textContent = formatearPesos(total);
  }

  function agregarAlCarrito(productoId) {
    const clave = String(productoId);
    const existente = estado.carrito.find((item) => String(item.id) === clave);
    if (existente) {
      existente.cantidad += 1;
    } else {
      const producto = estado.productosPorId[clave];
      estado.carrito.push({
        id: clave,
        nombre: producto ? producto.nombre : 'Producto',
        precio: producto ? producto.precio : 0,
        cantidad: 1,
      });
    }
    guardarCarrito();
    renderCarrito();
  }

  function cambiarCantidad(indice, delta) {
    const item = estado.carrito[indice];
    if (!item) return;
    item.cantidad += delta;
    if (item.cantidad <= 0) estado.carrito.splice(indice, 1);
    guardarCarrito();
    renderCarrito();
  }

  function quitarDelCarrito(indice) {
    estado.carrito.splice(indice, 1);
    guardarCarrito();
    renderCarrito();
  }

  async function consultarSeguimiento(pedidoId) {
    const salida = $('#seguimiento-resultado');
    if (!salida) return;
    salida.className = 'form-feedback';
    salida.textContent = 'Consultando estado…';

    try {
      const data = await consultar(QUERY_CONSULTAR_PEDIDO, { id: String(pedidoId).trim() });
      const pedido = data.pedido;
      if (!pedido) {
        salida.className = 'form-feedback is-error';
        salida.textContent = 'No encontramos un pedido con ese número.';
        return;
      }

      const destino = pedido.mesa ? `Mesa ${pedido.mesa.numero}` : 'Barra';
      const resumenItems = (pedido.items || [])
        .map((i) => `${i.cantidad}× ${i.producto.nombre}`)
        .join(', ');

      salida.className = 'form-feedback is-ok';
      salida.textContent =
        `Pedido #${pedido.id} · Estado: ${pedido.estado} · ` +
        `${destino} · Total ${formatearPesos(pedido.total)}` +
        (resumenItems ? ` · ${resumenItems}` : '');
    } catch (err) {
      salida.className = 'form-feedback is-error';
      salida.textContent = esErrorDeAplicacion(err)
        ? err.message
        : 'Error de conexión con el servidor.';
    }
  }

  async function cargarResenas() {
    const cont = $('#lista-resenas');
    if (!cont) return;

    try {
      const data = await consultar(QUERY_LISTAR_RESENAS);
      const resenas = data.resenas || [];

      if (resenas.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'empty';
        empty.textContent = 'Todavía no hay reseñas. ¡Sé el primero!';
        cont.replaceChildren(empty);
        return;
      }

      const articles = resenas.map((r) => {
        const article = document.createElement('article');
        article.className = 'review';

        const head = document.createElement('div');
        head.className = 'review-head';

        const author = document.createElement('span');
        author.className = 'review-author';
        author.textContent = r.autor;

        const stars = document.createElement('span');
        stars.className = 'review-stars';
        const puntaje = Math.max(0, Math.min(5, Number(r.puntaje || 0)));
        stars.textContent = '★'.repeat(puntaje);

        head.append(author, stars);

        const text = document.createElement('p');
        text.className = 'review-text';
        text.textContent = r.texto;

        article.append(head, text);
        return article;
      });

      cont.replaceChildren(...articles);
    } catch (err) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = esErrorDeAplicacion(err)
        ? err.message
        : 'No pudimos cargar las reseñas.';
      cont.replaceChildren(empty);
    }
  }

  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('.chip').forEach((c) => c.classList.remove('is-active'));
      chip.classList.add('is-active');
      estado.tipo = chip.getAttribute('data-tipo') || '';
      cargarProductos();
    });
  });

  $('#filtro-variedad')?.addEventListener('change', (e) => {
    estado.origen = e.target.value;
    cargarProductos();
  });

  let temporizador = null;
  $('#filtro-busqueda')?.addEventListener('input', (e) => {
    estado.texto = e.target.value;
    clearTimeout(temporizador);
    temporizador = setTimeout(cargarProductos, 250);
  });

  $('#productos-grid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-agregar');
    if (!btn) return;
    agregarAlCarrito(btn.getAttribute('data-id'));
  });

  $('#carrito')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const i = Number(btn.getAttribute('data-i'));
    const accion = btn.getAttribute('data-acc');
    if (accion === 'mas') cambiarCantidad(i, 1);
    else if (accion === 'menos') cambiarCantidad(i, -1);
    else if (accion === 'quitar') quitarDelCarrito(i);
  });

  $('#form-pedido')?.addEventListener('submit', (evento) => {
    evento.preventDefault();
    const form = $('#form-pedido');
    const feedbackEl = $('#pedido-feedback');
    const mesaEl = $('#pedido-mesa');
    const seguimientoInput = $('#seguimiento-id');

    enviarPedidoConCliente({
      consultarFn: consultar,
      mesaValor: mesaEl ? mesaEl.value : '',
      estado,
      feedbackEl,
      guardarCarritoFn: guardarCarrito,
      renderCarritoFn: renderCarrito,
      resetFormFn: () => form.reset(),
      mostrarSeguimientoFn: (pedidoId) => {
        if (seguimientoInput) seguimientoInput.value = pedidoId;
      },
    });
  });

  $('#form-seguir-pedido')?.addEventListener('submit', (evento) => {
    evento.preventDefault();
    const input = $('#seguimiento-id');
    if (input) consultarSeguimiento(input.value);
  });

  $('#form-resena')?.addEventListener('submit', (evento) => {
    evento.preventDefault();
    const form = $('#form-resena');
    enviarResenaConCliente({
      consultarFn: consultar,
      texto: $('#resena-texto')?.value ?? '',
      puntaje: Number($('#resena-calificacion')?.value ?? 0),
      feedbackEl: $('#resena-feedback'),
      resetFormFn: () => form.reset(),
      recargarResenasFn: cargarResenas,
    });
  });

  cargarProductos();
  cargarResenas();
  renderCarrito();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciarSitioPublico);
  } else {
    iniciarSitioPublico();
  }
}
