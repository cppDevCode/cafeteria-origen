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
