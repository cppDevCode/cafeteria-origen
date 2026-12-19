/* =============================================================================
   Cafetería Origen — pantalla Cola de la Barra (GraphQL)
   ============================================================================= */

import { consultar, ErrorGraphQL } from './graphql.js';

export const INTERVALO_REFRESCO_MS = 10_000;
export const ROLES_VER_BARRA = Object.freeze(['BARISTA', 'MOZO', 'ADMIN']);
export const ROLES_OPERAR_BARRA = Object.freeze(['BARISTA', 'ADMIN']);

export const SIGUIENTE_ESTADO_BARRA = Object.freeze({
  PENDIENTE: 'EN_PREPARACION',
  EN_PREPARACION: 'LISTO',
});

export const ETIQUETA_ACCION_ESTADO = Object.freeze({
  PENDIENTE: 'Iniciar preparación',
  EN_PREPARACION: 'Marcar listo',
  CANCELADO: 'Cancelar',
});

export const QUERY_SESION_ACTUAL = `
  query SesionActualBarra {
    yo {
      id
      usuario
      rol
    }
  }
`;

export const QUERY_COLA_DE_LA_BARRA = `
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
`;

export const MUTATION_CAMBIAR_ESTADO_PEDIDO = `
  mutation CambiarEstadoPedido($id: ID!, $estado: EstadoPedido!) {
    cambiarEstadoPedido(id: $id, estado: $estado) {
      id
      estado
    }
  }
`;

export const MUTATION_LOGIN_BARRA = `
  mutation LoginBarra($usuario: String!, $contrasena: String!) {
    login(usuario: $usuario, contrasena: $contrasena) {
      id
      usuario
      rol
    }
  }
`;

export const MUTATION_LOGOUT_BARRA = `
  mutation LogoutBarra {
    logout
  }
`;

export function puedeVerBarra(rol) {
  return typeof rol === 'string' && ROLES_VER_BARRA.includes(rol);
}

export function puedeOperarBarra(rol) {
  return typeof rol === 'string' && ROLES_OPERAR_BARRA.includes(rol);
}

export function formatearDestinoPedido(mesa) {
  if (mesa && typeof mesa === 'object' && Number.isInteger(mesa.numero)) {
    return `Mesa ${mesa.numero}`;
  }
  return 'Barra';
}

export function obtenerSiguienteEstado(estadoActual) {
  if (typeof estadoActual !== 'string') return null;
  return Object.hasOwn(SIGUIENTE_ESTADO_BARRA, estadoActual)
    ? SIGUIENTE_ESTADO_BARRA[estadoActual]
    : null;
}

function esErrorDeAplicacion(err) {
  return err instanceof ErrorGraphQL || (err instanceof Error && err.name === 'ErrorGraphQL');
}

function mensajeDeErrorSeguro(err) {
  return esErrorDeAplicacion(err) ? err.message : 'Error de conexión con el servidor.';
}

function formatearHoraCorta(iso) {
  if (!iso) return '';
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return '';
  return fecha.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

function buscarPedidoEnCola(estado, pedidoId) {
  const clave = String(pedidoId);
  const todos = [...(estado.pendientes || []), ...(estado.enPreparacion || [])];
  return todos.find((p) => String(p.id) === clave) ?? null;
}

export async function cargarColaConCliente({
  consultarFn,
  estado,
  feedbackEl,
  renderColaFn,
}) {
  try {
    const data = await consultarFn(QUERY_COLA_DE_LA_BARRA);
    estado.pendientes = Array.isArray(data?.pendientes) ? data.pendientes : [];
    estado.enPreparacion = Array.isArray(data?.enPreparacion) ? data.enPreparacion : [];
    if (feedbackEl) {
      feedbackEl.className = 'form-feedback';
      feedbackEl.textContent = '';
    }
    renderColaFn();
    return true;
  } catch (err) {
    if (feedbackEl) {
      feedbackEl.className = 'form-feedback is-error';
      feedbackEl.textContent = mensajeDeErrorSeguro(err);
    }
    return false;
  }
}

export async function avanzarEstadoConCliente({
  consultarFn,
  pedidoId,
  nuevoEstado,
  estado,
  feedbackEl,
  renderColaFn,
  renderListosFn,
}) {
  const pedidoPrevio = buscarPedidoEnCola(estado, pedidoId);

  try {
    const data = await consultarFn(MUTATION_CAMBIAR_ESTADO_PEDIDO, {
      id: String(pedidoId),
      estado: nuevoEstado,
    });
    const actualizado = data?.cambiarEstadoPedido ?? {
      id: String(pedidoId),
      estado: nuevoEstado,
    };

    if (actualizado.estado === 'LISTO') {
      const registroListo = {
        id: String(actualizado.id),
        estado: 'LISTO',
        creadoEn: pedidoPrevio?.creadoEn,
        mesa: pedidoPrevio?.mesa ?? null,
        items: pedidoPrevio?.items ?? [],
      };
      const restantes = (estado.listosRecientes || []).filter(
        (p) => String(p.id) !== String(actualizado.id)
      );
      estado.listosRecientes = [registroListo, ...restantes].slice(0, 10);
      if (typeof renderListosFn === 'function') {
        renderListosFn();
      }
    }

    if (feedbackEl) {
      feedbackEl.className = 'form-feedback is-ok';
      feedbackEl.textContent = `Pedido #${actualizado.id} actualizado a ${actualizado.estado}.`;
    }

    await cargarColaConCliente({
      consultarFn,
      estado,
      feedbackEl: null,
      renderColaFn,
    });
    return true;
  } catch (err) {
    if (feedbackEl) {
      feedbackEl.className = 'form-feedback is-error';
      feedbackEl.textContent = mensajeDeErrorSeguro(err);
    }
    return false;
  }
}

export function iniciarRefrescoAutomatico({
  intervaloMs = INTERVALO_REFRESCO_MS,
  refrescarFn,
  estaEnCursoFn,
}) {
  let enVuelo = false;
  let detenido = false;

  const idTimer = setInterval(() => {
    if (detenido || enVuelo) return;
    if (typeof estaEnCursoFn === 'function' && estaEnCursoFn()) return;

    enVuelo = true;
    Promise.resolve()
      .then(() => refrescarFn())
      .catch(() => undefined)
      .finally(() => {
        enVuelo = false;
      });
  }, intervaloMs);

  return () => {
    if (detenido) return;
    detenido = true;
    clearInterval(idTimer);
  };
}

function iniciarVistaBarra() {
  const $ = (sel) => document.querySelector(sel);

  const estado = {
    usuario: null,
    pendientes: [],
    enPreparacion: [],
    listosRecientes: [],
    cargando: false,
    detenerPolling: null,
  };

  function detenerRefresco() {
    if (typeof estado.detenerPolling === 'function') {
      estado.detenerPolling();
      estado.detenerPolling = null;
    }
  }

  function mostrarSeccion(vista) {
    const login = $('#vista-login');
    const sinPermisos = $('#vista-sin-permisos');
    const barra = $('#vista-barra');
    if (login) login.hidden = vista !== 'login';
    if (sinPermisos) sinPermisos.hidden = vista !== 'sin-permisos';
    if (barra) barra.hidden = vista !== 'barra';
  }

  function crearTarjetaPedido(pedido, permitirAcciones) {
    const card = document.createElement('article');
    card.className = 'pedido-card';
    card.setAttribute('data-pedido-id', String(pedido.id));

    const head = document.createElement('div');
    head.className = 'pedido-head';

    const titulo = document.createElement('strong');
    titulo.textContent = `Pedido #${pedido.id} · ${formatearDestinoPedido(pedido.mesa)}`;

    const meta = document.createElement('div');
    meta.className = 'pedido-meta';

    const badge = document.createElement('span');
    badge.className =
      pedido.estado === 'EN_PREPARACION'
        ? 'badge badge-en-preparacion'
        : pedido.estado === 'LISTO'
          ? 'badge badge-listo'
          : 'badge badge-pendiente';
    badge.textContent = pedido.estado;
    meta.appendChild(badge);

    const hora = formatearHoraCorta(pedido.creadoEn);
    if (hora) {
      const horaEl = document.createElement('span');
      horaEl.className = 'muted small';
      horaEl.textContent = hora;
      meta.appendChild(horaEl);
    }

    head.append(titulo, meta);
    card.appendChild(head);

    const listaItems = document.createElement('ul');
    listaItems.className = 'pedido-items';
    for (const item of pedido.items || []) {
      const li = document.createElement('li');
      const nombreProducto = item.producto?.nombre || 'Producto';
      li.textContent = `${item.cantidad}× ${nombreProducto}`;
      listaItems.appendChild(li);
    }
    card.appendChild(listaItems);

    if (permitirAcciones) {
      const siguiente = obtenerSiguienteEstado(pedido.estado);
      if (siguiente) {
        const acciones = document.createElement('div');
        acciones.className = 'pedido-actions';

        const btnAvanzar = document.createElement('button');
        btnAvanzar.type = 'button';
        btnAvanzar.className = 'btn btn-primary btn-avanzar-estado';
        btnAvanzar.setAttribute('data-id', String(pedido.id));
        btnAvanzar.setAttribute('data-estado', siguiente);
        btnAvanzar.textContent =
          ETIQUETA_ACCION_ESTADO[pedido.estado] || `Pasar a ${siguiente}`;
        acciones.appendChild(btnAvanzar);

        if (pedido.estado === 'PENDIENTE') {
          const btnCancelar = document.createElement('button');
          btnCancelar.type = 'button';
          btnCancelar.className = 'btn btn-ghost btn-avanzar-estado';
          btnCancelar.setAttribute('data-id', String(pedido.id));
          btnCancelar.setAttribute('data-estado', 'CANCELADO');
          btnCancelar.textContent = ETIQUETA_ACCION_ESTADO.CANCELADO;
          acciones.appendChild(btnCancelar);
        }

        card.appendChild(acciones);
      }
    }

    return card;
  }

  function renderLista(contenedor, pedidos, mensajeVacio, permitirAcciones) {
    if (!contenedor) return;
    if (!pedidos || pedidos.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = mensajeVacio;
      contenedor.replaceChildren(empty);
      return;
    }
    const tarjetas = pedidos.map((p) => crearTarjetaPedido(p, permitirAcciones));
    contenedor.replaceChildren(...tarjetas);
  }

  function renderCola() {
    const permitirAcciones = puedeOperarBarra(estado.usuario?.rol);
    const contPendientes = $('#lista-pendientes');
    const contEnPrep = $('#lista-en-preparacion');
    const badgePend = $('#contador-pendientes');
    const badgePrep = $('#contador-en-preparacion');

    if (badgePend) badgePend.textContent = String(estado.pendientes.length);
    if (badgePrep) badgePrep.textContent = String(estado.enPreparacion.length);

    renderLista(
      contPendientes,
      estado.pendientes,
      'No hay pedidos pendientes.',
      permitirAcciones
    );
    renderLista(
      contEnPrep,
      estado.enPreparacion,
      'No hay pedidos en preparación.',
      permitirAcciones
    );
  }

  function renderListos() {
    const seccion = $('#seccion-listos');
    const cont = $('#lista-listos');
    if (!seccion || !cont) return;

    if (estado.listosRecientes.length === 0) {
      seccion.hidden = true;
      cont.replaceChildren();
      return;
    }

    seccion.hidden = false;
    const tarjetas = estado.listosRecientes.map((p) => crearTarjetaPedido(p, false));
    cont.replaceChildren(...tarjetas);
  }

  async function refrescarCola() {
    if (estado.cargando) return false;
    estado.cargando = true;
    try {
      return await cargarColaConCliente({
        consultarFn: consultar,
        estado,
        feedbackEl: $('#barra-feedback'),
        renderColaFn: renderCola,
      });
    } finally {
      estado.cargando = false;
    }
  }

  function activarSesionAutorizada(usuario) {
    estado.usuario = usuario;
    const infoUsuario = $('#barra-usuario');
    if (infoUsuario) {
      const modo = puedeOperarBarra(usuario.rol) ? 'operación' : 'solo lectura';
      infoUsuario.textContent = `Sesión: ${usuario.usuario} (${usuario.rol}) · Modo ${modo}`;
    }
    mostrarSeccion('barra');
    renderListos();
    void refrescarCola();
    detenerRefresco();
    estado.detenerPolling = iniciarRefrescoAutomatico({
      intervaloMs: INTERVALO_REFRESCO_MS,
      refrescarFn: refrescarCola,
      estaEnCursoFn: () => estado.cargando,
    });
  }

  async function verificarSesionInicial() {
    try {
      const data = await consultar(QUERY_SESION_ACTUAL);
      const yo = data?.yo ?? null;
      if (!yo) {
        detenerRefresco();
        mostrarSeccion('login');
        return;
      }
      if (!puedeVerBarra(yo.rol)) {
        detenerRefresco();
        mostrarSeccion('sin-permisos');
        return;
      }
      activarSesionAutorizada(yo);
    } catch (err) {
      detenerRefresco();
      mostrarSeccion('login');
      const feedback = $('#login-feedback');
      if (feedback) {
        feedback.className = 'form-feedback is-error';
        feedback.textContent = mensajeDeErrorSeguro(err);
      }
    }
  }

  async function cerrarSesion() {
    detenerRefresco();
    try {
      await consultar(MUTATION_LOGOUT_BARRA);
    } catch {
      /* se limpia el estado visual aunque falle el cierre remoto */
    }
    estado.usuario = null;
    estado.pendientes = [];
    estado.enPreparacion = [];
    estado.listosRecientes = [];
    const feedback = $('#barra-feedback');
    if (feedback) {
      feedback.className = 'form-feedback';
      feedback.textContent = '';
    }
    mostrarSeccion('login');
  }

  $('#form-login-barra')?.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    const feedback = $('#login-feedback');
    const usuario = $('#login-usuario')?.value ?? '';
    const contrasena = $('#login-password')?.value ?? '';

    if (feedback) {
      feedback.className = 'form-feedback';
      feedback.textContent = 'Ingresando…';
    }

    try {
      const data = await consultar(MUTATION_LOGIN_BARRA, { usuario, contrasena });
      const yo = data?.login;
      if (!yo || !puedeVerBarra(yo.rol)) {
        if (feedback) {
          feedback.className = 'form-feedback';
          feedback.textContent = '';
        }
        mostrarSeccion('sin-permisos');
        return;
      }
      if (feedback) {
        feedback.className = 'form-feedback';
        feedback.textContent = '';
      }
      $('#form-login-barra')?.reset();
      activarSesionAutorizada(yo);
    } catch (err) {
      if (feedback) {
        feedback.className = 'form-feedback is-error';
        feedback.textContent = mensajeDeErrorSeguro(err);
      }
    }
  });

  $('#btn-refrescar')?.addEventListener('click', () => {
    void refrescarCola();
  });

  $('#btn-logout')?.addEventListener('click', () => {
    void cerrarSesion();
  });

  $('#btn-logout-sin-permiso')?.addEventListener('click', () => {
    void cerrarSesion();
  });

  function manejarClickCola(evento) {
    const btn = evento.target.closest('.btn-avanzar-estado');
    if (!btn) return;
    const pedidoId = btn.getAttribute('data-id');
    const nuevoEstado = btn.getAttribute('data-estado');
    if (!pedidoId || !nuevoEstado) return;

    void avanzarEstadoConCliente({
      consultarFn: consultar,
      pedidoId,
      nuevoEstado,
      estado,
      feedbackEl: $('#barra-feedback'),
      renderColaFn: renderCola,
      renderListosFn: renderListos,
    });
  }

  $('#lista-pendientes')?.addEventListener('click', manejarClickCola);
  $('#lista-en-preparacion')?.addEventListener('click', manejarClickCola);

  window.addEventListener('beforeunload', detenerRefresco);

  void verificarSesionInicial();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciarVistaBarra);
  } else {
    iniciarVistaBarra();
  }
}
