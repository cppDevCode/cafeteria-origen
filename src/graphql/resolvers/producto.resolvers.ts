import { z } from 'zod';
import { listar, obtenerActivo } from '../../services/catalogo.service';
import type { ProductoConPrecio, TipoProducto as TipoDominio } from '../../tipos';
import type { ContextoGraphQL } from '../contexto';
import { validarConZod } from '../errores';
import type { Producto as ProductoGraphQL, Resolvers, TipoProducto as TipoGraphQL } from '../generated/types';

/** Máximo de `INTEGER` de PostgreSQL: un id mayor provocaría un error interno en vez de BAD_USER_INPUT. */
export const MAX_ID_POSTGRES = 2147483647;
export const PRECIO_MAX_FILTRO = 1000000;
export const LONGITUD_MAX_FILTRO_TEXTO = 100;

export const MENSAJE_TIPO_PRODUCTO = 'El tipo de producto no es válido.';
export const MENSAJE_TEXTO_BUSQUEDA = 'El texto de búsqueda debe tener entre 1 y 100 caracteres.';
export const MENSAJE_ORIGEN = 'El origen debe tener entre 1 y 100 caracteres.';
export const MENSAJE_PRECIO_MAX = 'El precio máximo debe ser un entero entre 0 y 1000000.';
export const MENSAJE_ID_PRODUCTO = 'El identificador del producto no es válido.';

const TIPO_GRAPHQL_A_DOMINIO: Readonly<Record<TipoGraphQL, TipoDominio>> = {
  EXPRESO: 'espresso',
  FILTRADO: 'filtrado',
  PASTELERIA: 'pasteleria',
};

const TIPO_DOMINIO_A_GRAPHQL: Readonly<Record<TipoDominio, TipoGraphQL>> = {
  espresso: 'EXPRESO',
  filtrado: 'FILTRADO',
  pasteleria: 'PASTELERIA',
};

export function tipoGraphQLADominio(tipo: TipoGraphQL): TipoDominio {
  return TIPO_GRAPHQL_A_DOMINIO[tipo];
}

export function tipoDominioAGraphQL(tipo: TipoDominio): TipoGraphQL {
  return TIPO_DOMINIO_A_GRAPHQL[tipo];
}

function textoAcotado(mensaje: string) {
  return z.string().trim().min(1, mensaje).max(LONGITUD_MAX_FILTRO_TEXTO, mensaje).nullish();
}

export const esquemaFiltroProductos = z
  .object({
    tipo: z
      .enum(['EXPRESO', 'FILTRADO', 'PASTELERIA'], { errorMap: () => ({ message: MENSAJE_TIPO_PRODUCTO }) })
      .nullish(),
    origen: textoAcotado(MENSAJE_ORIGEN),
    texto: textoAcotado(MENSAJE_TEXTO_BUSQUEDA),
    precioMax: z
      .number({ invalid_type_error: MENSAJE_PRECIO_MAX })
      .int(MENSAJE_PRECIO_MAX)
      .min(0, MENSAJE_PRECIO_MAX)
      .max(PRECIO_MAX_FILTRO, MENSAJE_PRECIO_MAX)
      .nullish(),
  })
  .strict();

/** Se mantiene como texto (entrada == salida) y se convierte con `Number()` en el resolver. */
export const esquemaIdProducto = z
  .string()
  .regex(/^[1-9][0-9]{0,9}$/, MENSAJE_ID_PRODUCTO)
  .refine((valor) => Number(valor) <= MAX_ID_POSTGRES, MENSAJE_ID_PRODUCTO);

// tamanio, gramosCafe y variedad se resuelven en la especificación 009.
export function aProductoGraphQL(fila: ProductoConPrecio): ProductoGraphQL {
  return {
    id: String(fila.id),
    nombre: fila.nombre,
    tipo: tipoDominioAGraphQL(fila.tipo),
    precio: fila.precio,
    tamanio: null,
    gramosCafe: null,
    variedad: null,
  };
}

export const productoResolvers: Resolvers<ContextoGraphQL> = {
  Query: {
    productos: async (_parent, args) => {
      const filtro = validarConZod(esquemaFiltroProductos, args.filtro ?? {});
      const productos = await listar({
        ...(filtro.tipo ? { tipo: tipoGraphQLADominio(filtro.tipo) } : {}),
        ...(filtro.origen != null ? { origen: filtro.origen } : {}),
        ...(filtro.texto != null ? { texto: filtro.texto } : {}),
        ...(filtro.precioMax != null ? { precioMax: filtro.precioMax } : {}),
      });
      return productos.map(aProductoGraphQL);
    },
    producto: async (_parent, args) => {
      const id = Number(validarConZod(esquemaIdProducto, args.id));
      const producto = await obtenerActivo(id);
      return producto ? aProductoGraphQL(producto) : null;
    },
  },
};
