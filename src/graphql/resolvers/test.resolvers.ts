import {
  resetearEntornoTest,
  sembrarEntornoTest,
} from '../../services/test-entorno.service';
import type { ContextoGraphQL } from '../contexto';
import { errorProhibido } from '../errores';
import { esEntornoTest } from '../seguridad';

export const MENSAJE_SOLO_ENTORNO_TEST =
  'Las mutaciones de prueba solo están habilitadas en entorno de test.';

export const TYPE_DEFS_TEST = `
  extend type Mutation {
    resetear: Boolean!
    sembrar: Boolean!
  }
`;

export interface ResolversEntornoTest {
  readonly Mutation: {
    readonly resetear: (
      parent: unknown,
      args: Readonly<Record<string, never>>,
      context: ContextoGraphQL
    ) => Promise<boolean>;
    readonly sembrar: (
      parent: unknown,
      args: Readonly<Record<string, never>>,
      context: ContextoGraphQL
    ) => Promise<boolean>;
  };
}

function exigirEntornoTest(): void {
  if (!esEntornoTest()) {
    throw errorProhibido(MENSAJE_SOLO_ENTORNO_TEST);
  }
}

export const testResolvers: ResolversEntornoTest = {
  Mutation: {
    resetear: async () => {
      exigirEntornoTest();
      return resetearEntornoTest();
    },
    sembrar: async () => {
      exigirEntornoTest();
      return sembrarEntornoTest();
    },
  },
};
