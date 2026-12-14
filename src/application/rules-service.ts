/**
 * Application use cases for querying active CPN clinical rules metadata and
 * downloading versioned bundles.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { createDomainError } from '../domain/errors.js';
import type {
  RemoteActiveRulesMeta,
  RemoteRulesBundlePayload,
  RulesCatalogRepositoryPort,
} from '../domain/ports.js';

export const createRulesService = (deps: { readonly repository: RulesCatalogRepositoryPort }) => ({
  getActiveVersionMeta: async (app: string): Promise<RemoteActiveRulesMeta> => {
    if (app !== 'CPN') {
      throw createDomainError(400, 'VALIDATION_ERROR', 'Solo se admite la aplicacion CPN.');
    }
    return deps.repository.getActiveVersionMeta('CPN');
  },

  getRulesBundle: async (app: string, version: string): Promise<RemoteRulesBundlePayload> => {
    if (app !== 'CPN' || !version.trim()) {
      throw createDomainError(400, 'VALIDATION_ERROR', 'Parametros app=CPN y version requeridos.');
    }
    const bundle = await deps.repository.getBundleByVersion('CPN', version.trim());
    if (!bundle) {
      throw createDomainError(404, 'NOT_FOUND', 'Version de reglas clinicas no encontrada.');
    }
    return bundle;
  },
});

export type RulesService = ReturnType<typeof createRulesService>;
