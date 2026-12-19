/* =============================================================================
   Cafetería Origen — panel de administración (GraphQL + subida de imágenes)
   ============================================================================= */

import { consultar, ErrorGraphQL, subirImagenAdmin } from './graphql.js';

export const ROLES_USUARIO = Object.freeze(['CLIENTE', 'MOZO', 'BARISTA', 'ADMIN']);
export const HOSTS_PERMITIDOS_UI = Object.freeze([
  '127.0.0.1',
  'localhost',
  'google.com',
  '8.8.8.8',
]);

export const MENSAJE_CONEXION_OK = 'Conexión exitosa.';
export const MENSAJE_CONEXION_FALLIDA = 'No se pudo establecer conexión con el host.';
export const MENSAJE_SIN_PERMISOS_ADMIN =
  'Necesitás rol de administración para acceder a este panel.';

export const QUERY_SESION_ACTUAL_ADMIN = `
  query SesionActualAdmin {
    yo {
      id
      usuario
      rol
    }
  }
`;

export const MUTATION_LOGIN_ADMIN = `
  mutation LoginAdmin($usuario: String!, $contrasena: String!) {
    login(usuario: $usuario, contrasena: $contrasena) {
      id
      usuario
      rol
    }
  }
`;

export const MUTATION_LOGOUT_ADMIN = `
  mutation LogoutAdmin {
    logout
  }
`;

export const QUERY_USUARIOS_ADMIN = `
  query ListarUsuariosAdmin {
    usuarios {
      id
      usuario
      rol
    }
  }
`;

export const MUTATION_CAMBIAR_ROL_ADMIN = `
  mutation CambiarRolAdmin($usuarioId: ID!, $rol: Rol!) {
    cambiarRol(usuarioId: $usuarioId, rol: $rol) {
      id
      usuario
      rol
    }
  }
`;

export const QUERY_REPORTE_POR_ORIGEN_ADMIN = `
  query ReportePorOrigenAdmin($desde: String, $hasta: String) {
    reportePorOrigen(desde: $desde, hasta: $hasta) {
      origen
      unidades
      facturado
    }
  }
`;

export const MUTATION_PROBAR_CONEXION_ADMIN = `
  mutation ProbarConexionAdmin($host: String!) {
    probarConexion(host: $host)
  }
`;

export function esAdmin(rol) {
  return rol === 'ADMIN';
}

export function construirVariablesReporte({ desde, hasta } = {}) {
  const variables = {};
  if (typeof desde === 'string' && desde.trim().length > 0) {
    variables.desde = desde.trim();
  }
  if (typeof hasta === 'string' && hasta.trim().length > 0) {
    variables.hasta = hasta.trim();
  }
  return variables;
}

export function extraerBase64DeDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return '';
  const indiceComa = dataUrl.indexOf(',');
  return indiceComa === -1 ? '' : dataUrl.slice(indiceComa + 1);
}

function esErrorDeAplicacion(err) {
  return err instanceof ErrorGraphQL || (err instanceof Error && err.name === 'ErrorGraphQL');
}

function mensajeDeErrorSeguro(err) {
  return esErrorDeAplicacion(err) ? err.message : 'Error de conexión con el servidor.';
}

function establecerFeedback(feedbackEl, mensaje, tipo = '') {
  if (!feedbackEl) return;
  feedbackEl.className = tipo ? `form-feedback ${tipo}` : 'form-feedback';
  feedbackEl.textContent = mensaje;
}

function formatearMoneda(valor) {
  return Number(valor || 0).toLocaleString('es-AR', {
    style: 'currency',
    currency: 'ARS',
  });
}

export async function verificarSesionAdminConCliente({
  consultarFn,
  onSinSesion,
  onSinPermisos,
  onAutorizado,
  feedbackEl,
}) {
  try {
    const data = await consultarFn(QUERY_SESION_ACTUAL_ADMIN);
    const yo = data?.yo ?? null;
    if (!yo) {
      onSinSesion();
      return false;
    }
    if (!esAdmin(yo.rol)) {
      onSinPermisos(yo);
      return false;
    }
    onAutorizado(yo);
    return true;
  } catch (err) {
    onSinSesion();
    establecerFeedback(feedbackEl, mensajeDeErrorSeguro(err), 'is-error');
    return false;
  }
}

export async function iniciarSesionAdminConCliente({
  consultarFn,
  usuario,
  contrasena,
  feedbackEl,
  onSinPermisos,
  onAutorizado,
  resetFormFn,
}) {
  try {
    const data = await consultarFn(MUTATION_LOGIN_ADMIN, { usuario, contrasena });
    const yo = data?.login ?? null;
    establecerFeedback(feedbackEl, '');
    if (typeof resetFormFn === 'function') {
      resetFormFn();
    }
    if (!yo || !esAdmin(yo.rol)) {
      if (yo) {
        onSinPermisos(yo);
      }
      return false;
    }
    onAutorizado(yo);
    return true;
  } catch (err) {
    establecerFeedback(feedbackEl, mensajeDeErrorSeguro(err), 'is-error');
    return false;
  }
}

export async function cerrarSesionAdminConCliente({ consultarFn, estado, onCerrado }) {
  try {
    await consultarFn(MUTATION_LOGOUT_ADMIN);
  } catch {
    /* se limpia el estado local aunque falle el cierre remoto */
  }
  estado.usuario = null;
  estado.usuarios = [];
  estado.reporte = [];
  onCerrado();
}

export async function cargarUsuariosConCliente({
  consultarFn,
  estado,
  feedbackEl,
  renderUsuariosFn,
}) {
  try {
    const data = await consultarFn(QUERY_USUARIOS_ADMIN);
    estado.usuarios = Array.isArray(data?.usuarios) ? data.usuarios : [];
    establecerFeedback(feedbackEl, '');
    renderUsuariosFn();
    return true;
  } catch (err) {
    establecerFeedback(feedbackEl, mensajeDeErrorSeguro(err), 'is-error');
    return false;
  }
}

export async function cambiarRolConCliente({
  consultarFn,
  usuarioId,
  nuevoRol,
  rolAnterior,
  selectEl,
  estado,
  feedbackEl,
  renderUsuariosFn,
}) {
  try {
    const data = await consultarFn(MUTATION_CAMBIAR_ROL_ADMIN, {
      usuarioId: String(usuarioId),
      rol: nuevoRol,
    });
    const actualizado = data?.cambiarRol ?? null;
    if (actualizado) {
      estado.usuarios = (estado.usuarios || []).map((u) =>
        String(u.id) === String(actualizado.id) ? actualizado : u
      );
      if (selectEl?.dataset) {
        selectEl.dataset.rolActual = actualizado.rol;
      }
      renderUsuariosFn();
      establecerFeedback(
        feedbackEl,
        `Rol de ${actualizado.usuario} actualizado a ${actualizado.rol}.`,
        'is-ok'
      );
    }
    return true;
  } catch (err) {
    if (selectEl) {
      selectEl.value = rolAnterior;
    }
    establecerFeedback(feedbackEl, mensajeDeErrorSeguro(err), 'is-error');
    return false;
  }
}

export async function consultarReporteConCliente({
  consultarFn,
  desde,
  hasta,
  estado,
  feedbackEl,
  renderReporteFn,
}) {
  const variables = construirVariablesReporte({ desde, hasta });
  try {
    const data = await consultarFn(QUERY_REPORTE_POR_ORIGEN_ADMIN, variables);
    estado.reporte = Array.isArray(data?.reportePorOrigen) ? data.reportePorOrigen : [];
    renderReporteFn();
    const mensaje =
      estado.reporte.length === 0
        ? 'No hay ventas registradas para ese período.'
        : 'Reporte actualizado.';
    establecerFeedback(feedbackEl, mensaje, 'is-ok');
    return true;
  } catch (err) {
    establecerFeedback(feedbackEl, mensajeDeErrorSeguro(err), 'is-error');
    return false;
  }
}

export async function probarConexionConCliente({ consultarFn, host, salidaEl }) {
  if (salidaEl) {
    salidaEl.textContent = 'Probando…';
  }
  try {
    const data = await consultarFn(MUTATION_PROBAR_CONEXION_ADMIN, {
      host: String(host ?? ''),
    });
    const exitosa = data?.probarConexion === true;
    if (salidaEl) {
      salidaEl.textContent = exitosa ? MENSAJE_CONEXION_OK : MENSAJE_CONEXION_FALLIDA;
    }
    return exitosa;
  } catch (err) {
    if (salidaEl) {
      salidaEl.textContent = mensajeDeErrorSeguro(err);
    }
    return false;
  }
}

export async function subirImagenConCliente({
  subirImagenFn,
  archivo,
  leerComoBase64Fn,
  feedbackEl,
  resetFormFn,
}) {
  if (!archivo) {
    establecerFeedback(feedbackEl, 'Elegí un archivo primero.', 'is-error');
    return false;
  }

  try {
    const contenidoBase64 = await leerComoBase64Fn(archivo);
    const resp = await subirImagenFn({
      nombre: archivo.name,
      contenidoBase64,
    });
    establecerFeedback(feedbackEl, `Imagen subida en ${resp.url}`, 'is-ok');
    if (typeof resetFormFn === 'function') {
      resetFormFn();
    }
    return true;
  } catch (err) {
    establecerFeedback(feedbackEl, mensajeDeErrorSeguro(err), 'is-error');
    return false;
  }
}

function leerArchivoComoBase64(archivo) {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () => {
      resolve(extraerBase64DeDataUrl(String(lector.result ?? '')));
    };
    lector.onerror = () => {
      reject(new ErrorGraphQL('No se pudo leer el archivo seleccionado.'));
    };
    lector.readAsDataURL(archivo);
  });
}

function iniciarPanelAdmin() {
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const estado = {
    usuario: null,
    usuarios: [],
    reporte: [],
  };

  function mostrarVista(vista) {
    const login = $('#vista-login');
    const sinPermisos = $('#vista-sin-permisos');
    const panel = $('#vista-panel');
    if (login) login.hidden = vista !== 'login';
    if (sinPermisos) sinPermisos.hidden = vista !== 'sin-permisos';
    if (panel) panel.hidden = vista !== 'panel';
  }

  function renderAdminUser(usuario) {
    const cont = $('#admin-user');
    if (!cont) return;
    if (!usuario) {
      cont.replaceChildren();
      return;
    }
    const txt1 = document.createTextNode('Sesión de ');
    const strongUsuario = document.createElement('strong');
    strongUsuario.textContent = usuario.usuario;
    const txt2 = document.createTextNode(' · rol: ');
    const strongRol = document.createElement('strong');
    strongRol.textContent = usuario.rol;
    cont.replaceChildren(txt1, strongUsuario, txt2, strongRol);
  }

  function activarTabPorNombre(vista) {
    if (!vista) return;
    for (const tab of $$('.tab')) {
      tab.classList.toggle('is-active', tab.getAttribute('data-vista') === vista);
    }
    for (const panel of $$('.tab-panel')) {
      panel.classList.toggle('is-active', panel.getAttribute('data-panel') === vista);
    }
  }

  function renderUsuarios() {
    const cont = $('#tabla-usuarios');
    if (!cont) return;

    if (!estado.usuarios || estado.usuarios.length === 0) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = 'No hay usuarios registrados.';
      cont.replaceChildren(p);
      return;
    }

    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const trHead = document.createElement('tr');
    for (const columna of ['#', 'Usuario', 'Rol', 'Acciones']) {
      const th = document.createElement('th');
      th.textContent = columna;
      trHead.appendChild(th);
    }
    thead.appendChild(trHead);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const u of estado.usuarios) {
      const tr = document.createElement('tr');

      const tdId = document.createElement('td');
      tdId.textContent = String(u.id);
      tr.appendChild(tdId);

      const tdUsuario = document.createElement('td');
      tdUsuario.textContent = u.usuario;
      tr.appendChild(tdUsuario);

      const tdRol = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = u.rol === 'ADMIN' ? 'badge badge-admin' : 'badge';
      badge.textContent = u.rol;
      tdRol.appendChild(badge);
      tr.appendChild(tdRol);

      const tdAcc = document.createElement('td');
      const select = document.createElement('select');
      select.className = 'sel-rol';
      select.setAttribute('data-usuario', String(u.id));
      select.dataset.rolActual = u.rol;
      for (const rol of ROLES_USUARIO) {
        const opt = document.createElement('option');
        opt.value = rol;
        opt.textContent = rol;
        if (rol === u.rol) opt.selected = true;
        select.appendChild(opt);
      }
      tdAcc.appendChild(select);
      tr.appendChild(tdAcc);

      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    cont.replaceChildren(table);
  }

  function renderReporte() {
    const cont = $('#tabla-ventas');
    if (!cont) return;

    if (!estado.reporte || estado.reporte.length === 0) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = 'No hay ventas registradas para ese período.';
      cont.replaceChildren(p);
      return;
    }

    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const trHead = document.createElement('tr');

    const thOrigen = document.createElement('th');
    thOrigen.textContent = 'Origen';
    trHead.appendChild(thOrigen);

    const thUnidades = document.createElement('th');
    thUnidades.className = 'num';
    thUnidades.textContent = 'Unidades';
    trHead.appendChild(thUnidades);

    const thFacturado = document.createElement('th');
    thFacturado.className = 'num';
    thFacturado.textContent = 'Facturado';
    trHead.appendChild(thFacturado);

    thead.appendChild(trHead);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const fila of estado.reporte) {
      const tr = document.createElement('tr');

      const tdOrigen = document.createElement('td');
      tdOrigen.textContent = fila.origen;
      tr.appendChild(tdOrigen);

      const tdUnidades = document.createElement('td');
      tdUnidades.className = 'num';
      tdUnidades.textContent = String(fila.unidades);
      tr.appendChild(tdUnidades);

      const tdFacturado = document.createElement('td');
      tdFacturado.className = 'num';
      tdFacturado.textContent = formatearMoneda(fila.facturado);
      tr.appendChild(tdFacturado);

      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    cont.replaceChildren(table);
  }

  function cargarDatosPanel(conFiltrosActuales) {
    void cargarUsuariosConCliente({
      consultarFn: consultar,
      estado,
      feedbackEl: $('#usuarios-feedback'),
      renderUsuariosFn: renderUsuarios,
    });
    void consultarReporteConCliente({
      consultarFn: consultar,
      desde: conFiltrosActuales ? $('#reporte-desde')?.value : undefined,
      hasta: conFiltrosActuales ? $('#reporte-hasta')?.value : undefined,
      estado,
      feedbackEl: $('#reporte-feedback'),
      renderReporteFn: renderReporte,
    });
  }

  function mostrarPanelAutorizado(usuario) {
    estado.usuario = usuario;
    renderAdminUser(usuario);
    const bienvenida = $('#panel-bienvenida');
    if (bienvenida) {
      bienvenida.textContent = `Hola, ${usuario.usuario} (${usuario.rol})`;
    }
    activarTabPorNombre('usuarios');
    mostrarVista('panel');
    cargarDatosPanel(false);
  }

  function mostrarVistaSinPermisos(usuario) {
    estado.usuario = usuario;
    renderAdminUser(usuario);
    const mensajeEl = $('#mensaje-sin-permisos');
    if (mensajeEl) {
      mensajeEl.textContent = MENSAJE_SIN_PERMISOS_ADMIN;
    }
    mostrarVista('sin-permisos');
  }

  function mostrarVistaLogin() {
    renderAdminUser(null);
    $('#tabla-usuarios')?.replaceChildren();
    $('#tabla-ventas')?.replaceChildren();
    establecerFeedback($('#usuarios-feedback'), '');
    establecerFeedback($('#reporte-feedback'), '');
    establecerFeedback($('#upload-feedback'), '');
    const salida = $('#salida-conexion');
    if (salida) salida.textContent = '';
    mostrarVista('login');
  }

  function ejecutarLogout() {
    void cerrarSesionAdminConCliente({
      consultarFn: consultar,
      estado,
      onCerrado: mostrarVistaLogin,
    });
  }

  $('#form-login')?.addEventListener('submit', (evento) => {
    evento.preventDefault();
    const feedbackEl = $('#login-feedback');
    establecerFeedback(feedbackEl, 'Ingresando…');
    void iniciarSesionAdminConCliente({
      consultarFn: consultar,
      usuario: $('#login-usuario')?.value ?? '',
      contrasena: $('#login-password')?.value ?? '',
      feedbackEl,
      onSinPermisos: mostrarVistaSinPermisos,
      onAutorizado: mostrarPanelAutorizado,
      resetFormFn: () => $('#form-login')?.reset(),
    });
  });

  $('#btn-logout')?.addEventListener('click', ejecutarLogout);
  $('#btn-logout-sin-permiso')?.addEventListener('click', ejecutarLogout);

  $('#btn-refrescar')?.addEventListener('click', () => {
    cargarDatosPanel(true);
  });

  $('#tabs')?.addEventListener('click', (evento) => {
    const tab = evento.target instanceof Element ? evento.target.closest('.tab') : null;
    if (!tab) return;
    activarTabPorNombre(tab.getAttribute('data-vista'));
  });

  $('#tabla-usuarios')?.addEventListener('change', (evento) => {
    const select = evento.target instanceof Element ? evento.target.closest('.sel-rol') : null;
    if (!(select instanceof HTMLSelectElement)) return;
    const usuarioId = select.getAttribute('data-usuario');
    if (!usuarioId) return;
    const rolAnterior = select.dataset.rolActual ?? '';
    const nuevoRol = select.value;

    void cambiarRolConCliente({
      consultarFn: consultar,
      usuarioId,
      nuevoRol,
      rolAnterior,
      selectEl: select,
      estado,
      feedbackEl: $('#usuarios-feedback'),
      renderUsuariosFn: renderUsuarios,
    });
  });

  $('#form-reporte')?.addEventListener('submit', (evento) => {
    evento.preventDefault();
    void consultarReporteConCliente({
      consultarFn: consultar,
      desde: $('#reporte-desde')?.value ?? '',
      hasta: $('#reporte-hasta')?.value ?? '',
      estado,
      feedbackEl: $('#reporte-feedback'),
      renderReporteFn: renderReporte,
    });
  });

  $('#form-conexion')?.addEventListener('submit', (evento) => {
    evento.preventDefault();
    void probarConexionConCliente({
      consultarFn: consultar,
      host: $('#conexion-host')?.value ?? '',
      salidaEl: $('#salida-conexion'),
    });
  });

  $('#form-upload')?.addEventListener('submit', (evento) => {
    evento.preventDefault();
    const input = $('#archivo-subida');
    const archivo = input?.files?.[0] ?? null;
    void subirImagenConCliente({
      subirImagenFn: subirImagenAdmin,
      archivo,
      leerComoBase64Fn: leerArchivoComoBase64,
      feedbackEl: $('#upload-feedback'),
      resetFormFn: () => $('#form-upload')?.reset(),
    });
  });

  void verificarSesionAdminConCliente({
    consultarFn: consultar,
    onSinSesion: mostrarVistaLogin,
    onSinPermisos: mostrarVistaSinPermisos,
    onAutorizado: mostrarPanelAutorizado,
    feedbackEl: $('#login-feedback'),
  });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciarPanelAdmin);
  } else {
    iniciarPanelAdmin();
  }
}
