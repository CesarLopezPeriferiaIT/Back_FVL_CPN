/**
 * Application use cases for querying active CPN clinical rules metadata and
 * downloading versioned bundles.
 *
 * @author Arquitectura Software FVL
 * @version 1.2.0
 */

import { createDomainError } from '../domain/errors.js';
import type {
  RemoteActiveRulesMeta,
  RemoteRulesBundlePayload,
  RuleSetPackage,
  RuleSetReference,
  RulesCatalogRepositoryPort,
} from '../domain/ports.js';

const requireSiteId = (siteId: string): void => {
  if (!siteId.trim()) {
    throw createDomainError(400, 'VALIDATION_ERROR', 'Parametro siteId requerido.');
  }
};

const unavailable = () =>
  // La app sigue con su versión activa (lineamientos, Paquete que se arma).
  createDomainError(503, 'RULES_UNAVAILABLE', 'Motor de reglas clinicas no disponible.');

export const createRulesService = (deps: { readonly repository: RulesCatalogRepositoryPort }) => ({
  getActiveVersionMeta: async (app: string): Promise<RemoteActiveRulesMeta> => {
    if (app !== 'CPN') {
      throw createDomainError(400, 'VALIDATION_ERROR', 'Solo se admite la aplicacion CPN.');
    }
    const meta = await deps.repository.getActiveVersionMeta('CPN');
    if (!meta) {
      throw unavailable();
    }
    return meta;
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

  /** GET /cpn/rule-sets/current: referencia corta del paquete vigente (siteId `*` aplica a todas las sedes). */
  getCurrentRuleSet: async (siteId: string): Promise<RuleSetReference> => {
    requireSiteId(siteId);
    const current = await deps.repository.getCurrentRuleSet();
    if (!current) {
      throw unavailable();
    }
    return current.reference;
  },

  /** GET /cpn/rule-sets/{ruleSetId}: paquete completo solo si es el vigente. */
  getRuleSetPackage: async (ruleSetId: string, siteId: string): Promise<RuleSetPackage> => {
    requireSiteId(siteId);
    const current = await deps.repository.getCurrentRuleSet();
    if (!current) {
      throw unavailable();
    }
    if (current.reference.ruleSetId !== ruleSetId) {
      throw createDomainError(404, 'NOT_FOUND', 'ruleSetId no vigente o inexistente.');
    }
    return current.rulePackage;
  },
});

export type RulesService = ReturnType<typeof createRulesService>;
