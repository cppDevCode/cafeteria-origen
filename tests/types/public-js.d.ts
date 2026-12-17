declare module '*public/js/graphql.js' {
  export const ENDPOINT_GRAPHQL: string;
  export const ENDPOINT_IMAGENES_ADMIN: string;
  export const ENDPOINT_CSRF_TOKEN: string;

  export interface DetalleErrorGraphQL {
    readonly message?: string;
    readonly extensions?: {
      readonly code?: string;
    };
  }

  export interface OpcionesErrorGraphQL {
    readonly code?: string | null;
    readonly status?: number | null;
    readonly errors?: readonly DetalleErrorGraphQL[];
  }

  export class ErrorGraphQL extends Error {
    readonly code: string | null;
    readonly status: number | null;
    readonly errors: readonly DetalleErrorGraphQL[];
    constructor(mensaje: string, opciones?: OpcionesErrorGraphQL);
  }

  export function consultar<TData = Record<string, unknown>>(
    operacion: string,
    variables?: Record<string, unknown>
  ): Promise<TData>;

  export interface RespuestaSubidaImagen {
    readonly mensaje: string;
    readonly url: string;
    readonly bytes: number;
  }

  export function subirImagenAdmin(datos: {
    readonly nombre: string;
    readonly contenidoBase64: string;
  }): Promise<RespuestaSubidaImagen>;
}

declare module '*public/js/app.js' {
  export const QUERY_LISTAR_PRODUCTOS_MENU: string;
  export const MUTATION_CREAR_PEDIDO: string;
  export const QUERY_CONSULTAR_PEDIDO: string;
  export const QUERY_LISTAR_RESENAS: string;
  export const MUTATION_CREAR_RESENA: string;

  export interface ItemCarritoUI {
    readonly id: string | number;
    readonly nombre: string;
    readonly precio: number;
    readonly cantidad: number;
  }

  export interface ElementoFeedbackUI {
    className: string;
    textContent: string | null;
  }

  export type FuncionConsultar = <TData = Record<string, unknown>>(
    operacion: string,
    variables?: Record<string, unknown>
  ) => Promise<TData>;

  export function construirVariablesFiltro(filtros: {
    readonly tipo?: string;
    readonly origen?: string;
    readonly texto?: string;
  }): { readonly filtro: Record<string, string> };

  export function construirInputPedido(
    mesaValor: string | number | null | undefined,
    carrito: readonly Pick<ItemCarritoUI, 'id' | 'cantidad'>[]
  ): {
    readonly mesaId: number | null;
    readonly items: Array<{ readonly productoId: string; readonly cantidad: number }>;
  };

  export function enviarPedidoConCliente(opciones: {
    readonly consultarFn: FuncionConsultar;
    readonly mesaValor: string | number | null | undefined;
    readonly estado: { carrito: ItemCarritoUI[] };
    readonly feedbackEl: ElementoFeedbackUI;
    readonly guardarCarritoFn: () => void;
    readonly renderCarritoFn: () => void;
    readonly resetFormFn: () => void;
    readonly mostrarSeguimientoFn?: (pedidoId: string) => void;
  }): Promise<boolean>;

  export function enviarResenaConCliente(opciones: {
    readonly consultarFn: FuncionConsultar;
    readonly texto: string;
    readonly puntaje: number;
    readonly feedbackEl: ElementoFeedbackUI;
    readonly resetFormFn: () => void;
    readonly recargarResenasFn: () => Promise<void> | void;
  }): Promise<boolean>;
}

declare module '*public/js/barra.js' {
  export const INTERVALO_REFRESCO_MS: number;
  export const ROLES_VER_BARRA: readonly string[];
  export const ROLES_OPERAR_BARRA: readonly string[];
  export const SIGUIENTE_ESTADO_BARRA: Readonly<Record<string, string>>;
  export const ETIQUETA_ACCION_ESTADO: Readonly<Record<string, string>>;

  export const QUERY_SESION_ACTUAL: string;
  export const QUERY_COLA_DE_LA_BARRA: string;
  export const MUTATION_CAMBIAR_ESTADO_PEDIDO: string;
  export const MUTATION_LOGIN_BARRA: string;
  export const MUTATION_LOGOUT_BARRA: string;

  export interface MesaBarraUI {
    readonly numero: number;
  }

  export interface ItemPedidoBarraUI {
    readonly cantidad: number;
    readonly producto: {
      readonly nombre: string;
    };
  }

  export interface PedidoBarraUI {
    readonly id: string;
    readonly estado: string;
    readonly creadoEn?: string;
    readonly mesa: MesaBarraUI | null;
    readonly items: readonly ItemPedidoBarraUI[];
  }

  export interface EstadoBarraUI {
    pendientes: PedidoBarraUI[];
    enPreparacion: PedidoBarraUI[];
    listosRecientes: PedidoBarraUI[];
  }

  export interface ElementoFeedbackBarraUI {
    className: string;
    textContent: string | null;
  }

  export type FuncionConsultarBarra = <TData = Record<string, unknown>>(
    operacion: string,
    variables?: Record<string, unknown>
  ) => Promise<TData>;

  export function puedeVerBarra(rol: string | null | undefined): boolean;
  export function puedeOperarBarra(rol: string | null | undefined): boolean;
  export function formatearDestinoPedido(
    mesa: { readonly numero?: number } | null | undefined
  ): string;
  export function obtenerSiguienteEstado(estadoActual: string): string | null;

  export function cargarColaConCliente(opciones: {
    readonly consultarFn: FuncionConsultarBarra;
    readonly estado: EstadoBarraUI;
    readonly feedbackEl: ElementoFeedbackBarraUI | null;
    readonly renderColaFn: () => void;
  }): Promise<boolean>;

  export function avanzarEstadoConCliente(opciones: {
    readonly consultarFn: FuncionConsultarBarra;
    readonly pedidoId: string | number;
    readonly nuevoEstado: string;
    readonly estado: EstadoBarraUI;
    readonly feedbackEl: ElementoFeedbackBarraUI | null;
    readonly renderColaFn: () => void;
    readonly renderListosFn?: () => void;
  }): Promise<boolean>;

  export function iniciarRefrescoAutomatico(opciones: {
    readonly intervaloMs?: number;
    readonly refrescarFn: () => Promise<unknown> | unknown;
    readonly estaEnCursoFn?: () => boolean;
  }): () => void;
}

declare module '*public/js/admin.js' {
  export const ROLES_USUARIO: readonly string[];
  export const HOSTS_PERMITIDOS_UI: readonly string[];
  export const MENSAJE_CONEXION_OK: string;
  export const MENSAJE_CONEXION_FALLIDA: string;
  export const MENSAJE_SIN_PERMISOS_ADMIN: string;

  export const QUERY_SESION_ACTUAL_ADMIN: string;
  export const MUTATION_LOGIN_ADMIN: string;
  export const MUTATION_LOGOUT_ADMIN: string;
  export const QUERY_USUARIOS_ADMIN: string;
  export const MUTATION_CAMBIAR_ROL_ADMIN: string;
  export const QUERY_REPORTE_POR_ORIGEN_ADMIN: string;
  export const MUTATION_PROBAR_CONEXION_ADMIN: string;

  export interface UsuarioAdminUI {
    readonly id: string;
    readonly usuario: string;
    readonly rol: string;
  }

  export interface ReporteOrigenAdminUI {
    readonly origen: string;
    readonly unidades: number;
    readonly facturado: number;
  }

  export interface EstadoAdminUI {
    usuario: UsuarioAdminUI | null;
    usuarios: UsuarioAdminUI[];
    reporte: ReporteOrigenAdminUI[];
  }

  export interface ElementoFeedbackAdminUI {
    className: string;
    textContent: string | null;
  }

  export interface ElementoTextoAdminUI {
    textContent: string | null;
  }

  export interface ElementoSelectRolAdminUI {
    value: string;
    disabled?: boolean;
    dataset?: {
      rolActual?: string;
    };
  }

  export interface ArchivoSubidaAdminUI {
    readonly name: string;
  }

  export interface RespuestaSubidaImagenAdminUI {
    readonly mensaje: string;
    readonly url: string;
    readonly bytes: number;
  }

  export type FuncionConsultarAdmin = <TData = Record<string, unknown>>(
    operacion: string,
    variables?: Record<string, unknown>
  ) => Promise<TData>;

  export type FuncionSubirImagenAdmin = (datos: {
    readonly nombre: string;
    readonly contenidoBase64: string;
  }) => Promise<RespuestaSubidaImagenAdminUI>;

  export function esAdmin(rol: string | null | undefined): boolean;

  export function construirVariablesReporte(filtros?: {
    readonly desde?: string | null;
    readonly hasta?: string | null;
  }): { readonly desde?: string; readonly hasta?: string };

  export function extraerBase64DeDataUrl(dataUrl: string): string;

  export function verificarSesionAdminConCliente(opciones: {
    readonly consultarFn: FuncionConsultarAdmin;
    readonly onSinSesion: () => void;
    readonly onSinPermisos: (usuario: UsuarioAdminUI) => void;
    readonly onAutorizado: (usuario: UsuarioAdminUI) => void;
    readonly feedbackEl?: ElementoFeedbackAdminUI | null;
  }): Promise<boolean>;

  export function iniciarSesionAdminConCliente(opciones: {
    readonly consultarFn: FuncionConsultarAdmin;
    readonly usuario: string;
    readonly contrasena: string;
    readonly feedbackEl: ElementoFeedbackAdminUI | null;
    readonly onSinPermisos: (usuario: UsuarioAdminUI) => void;
    readonly onAutorizado: (usuario: UsuarioAdminUI) => void;
    readonly resetFormFn?: () => void;
  }): Promise<boolean>;

  export function cerrarSesionAdminConCliente(opciones: {
    readonly consultarFn: FuncionConsultarAdmin;
    readonly estado: EstadoAdminUI;
    readonly onCerrado: () => void;
  }): Promise<void>;

  export function cargarUsuariosConCliente(opciones: {
    readonly consultarFn: FuncionConsultarAdmin;
    readonly estado: EstadoAdminUI;
    readonly feedbackEl?: ElementoFeedbackAdminUI | null;
    readonly renderUsuariosFn: () => void;
  }): Promise<boolean>;

  export function cambiarRolConCliente(opciones: {
    readonly consultarFn: FuncionConsultarAdmin;
    readonly usuarioId: string | number;
    readonly nuevoRol: string;
    readonly rolAnterior: string;
    readonly selectEl?: ElementoSelectRolAdminUI | null;
    readonly estado: EstadoAdminUI;
    readonly feedbackEl: ElementoFeedbackAdminUI | null;
    readonly renderUsuariosFn: () => void;
  }): Promise<boolean>;

  export function consultarReporteConCliente(opciones: {
    readonly consultarFn: FuncionConsultarAdmin;
    readonly desde?: string | null;
    readonly hasta?: string | null;
    readonly estado: EstadoAdminUI;
    readonly feedbackEl: ElementoFeedbackAdminUI | null;
    readonly renderReporteFn: () => void;
  }): Promise<boolean>;

  export function probarConexionConCliente(opciones: {
    readonly consultarFn: FuncionConsultarAdmin;
    readonly host: string | null | undefined;
    readonly salidaEl: ElementoTextoAdminUI;
  }): Promise<boolean>;

  export function subirImagenConCliente(opciones: {
    readonly subirImagenFn: FuncionSubirImagenAdmin;
    readonly archivo: ArchivoSubidaAdminUI | null | undefined;
    readonly leerComoBase64Fn: (archivo: ArchivoSubidaAdminUI) => Promise<string>;
    readonly feedbackEl: ElementoFeedbackAdminUI | null;
    readonly resetFormFn?: () => void;
  }): Promise<boolean>;
}
