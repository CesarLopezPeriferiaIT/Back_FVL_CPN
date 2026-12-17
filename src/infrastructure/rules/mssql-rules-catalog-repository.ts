/**
 * Read-only CPN rules catalog: on every request it SELECTs the motor row from
 * mat_parametro_valor and builds the package on the fly. Nothing is cached,
 * written or approved here (lineamientos, Backend de reglas).
 *
 * @author Arquitectura Software FVL
 * @version 1.1.0
 */

import sql from 'mssql';

import type { RulesCatalogRepositoryPort } from '../../domain/ports.js';
import { buildCpnRulesPackage, CPN_RULES_ROW, type CpnRulesPackage } from './cpn-rules-package.js';

/** Fuente del texto del motor: la fila de la base o, en pruebas, un texto fijo. */
export type RulesTextSource = () => Promise<string | null>;

export const createRulesCatalogRepository = (deps: {
  readonly readText: RulesTextSource;
  readonly onUnavailable?: (reason: string) => void;
}): RulesCatalogRepositoryPort => {
  const load = async (): Promise<CpnRulesPackage | null> => {
    const texto = await deps.readText();
    if (texto === null) {
      deps.onUnavailable?.('missing_row');
      return null;
    }
    const result = buildCpnRulesPackage(texto);
    if (!result.ok) {
      deps.onUnavailable?.(result.reason);
      return null;
    }
    return result.value;
  };

  return {
    getCurrentRuleSet: async () => {
      const current = await load();
      return current ? { reference: current.reference, rulePackage: current.rulePackage } : null;
    },
    getActiveVersionMeta: async () => (await load())?.meta ?? null,
    getBundleByVersion: async (_app, version) => {
      const current = await load();
      return current && current.meta.rulesVersion === version ? current.bundle : null;
    },
  };
};

export const createMssqlRulesTextSource =
  (pool: sql.ConnectionPool): RulesTextSource =>
  async () => {
    const result = await pool
      .request()
      .input('id', sql.UniqueIdentifier, CPN_RULES_ROW.versionId)
      .input('codigo', sql.VarChar(100), CPN_RULES_ROW.codigo)
      .query<{ texto: string | null }>(
        'SELECT TOP (1) texto FROM dbo.mat_parametro_valor WHERE version_id = @id AND codigo = @codigo',
      );
    return result.recordset[0]?.texto ?? null;
  };
