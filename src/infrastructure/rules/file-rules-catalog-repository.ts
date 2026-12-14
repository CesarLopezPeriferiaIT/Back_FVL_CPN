/**
 * File-backed CPN rules catalog repository reading reglas_cpn.seed.json,
 * computing real SHA-256 integrity hashes, and projecting endemicity catalogs.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type {
  RemoteActiveRulesMeta,
  RemoteRulesBundlePayload,
  RulesCatalogRepositoryPort,
} from '../../domain/ports.js';

type RawRulesManifest = {
  readonly meta: {
    readonly version: string;
    readonly fecha: string;
  };
  readonly catalogos: {
    readonly municipiosDane: readonly {
      readonly codigo: string;
      readonly endemicoMalaria: boolean;
      readonly endemicoChagas: boolean;
    }[];
  };
};

const DEFAULT_SEED_PATH = fileURLToPath(new URL('./reglas_cpn.seed.json', import.meta.url));
const PARAM_VERSION_ID = '00000000-0000-4000-8000-000000000002';
const CONTENT_VERSION_ID = 'b8c1e310-6a01-4d91-9e12-019283746501';

export const createFileRulesCatalogRepository = (
  seedPath: string = DEFAULT_SEED_PATH,
): RulesCatalogRepositoryPort => {
  const manifiestoJson = readFileSync(seedPath, 'utf8');
  const parsed = JSON.parse(manifiestoJson) as RawRulesManifest;
  const sha256Hex = createHash('sha256').update(manifiestoJson, 'utf8').digest('hex');

  const municipiosEndemia: RemoteRulesBundlePayload['municipiosEndemia'] =
    parsed.catalogos.municipiosDane.flatMap((m) => [
      {
        municipioCodigo: m.codigo,
        condicion: 'CHAGAS' as const,
        endemico: m.endemicoChagas,
        referencia: 'DANE_INS_CPN_2026',
      },
      {
        municipioCodigo: m.codigo,
        condicion: 'MALARIA' as const,
        endemico: m.endemicoMalaria,
        referencia: 'DANE_INS_CPN_2026',
      },
    ]);

  const paramPayload = JSON.stringify(municipiosEndemia);
  const paramSha256Hex = createHash('sha256').update(paramPayload, 'utf8').digest('hex');

  const activeMeta: RemoteActiveRulesMeta = {
    app: 'CPN',
    contenidoVersionId: CONTENT_VERSION_ID,
    rulesVersion: parsed.meta.version,
    publishedAt: `${parsed.meta.fecha}T00:00:00.000Z`,
    sha256Hex,
    allowsEmergencyMode: true,
    parametroVersion: {
      id: PARAM_VERSION_ID,
      version: `CPN_CERT_${parsed.meta.version}`,
      effectiveFrom: `${parsed.meta.fecha}T00:00:00.000Z`,
      sha256Hex: paramSha256Hex,
    },
  };

  const bundle: RemoteRulesBundlePayload = {
    meta: activeMeta,
    manifiestoJson,
    parametros: [
      {
        codigo: 'CPN_PESO_NACER_MIN_G',
        numero: 300,
        texto: null,
        unidad: 'g',
        referencia: 'PRD_CPN_2026',
      },
      {
        codigo: 'CPN_PESO_NACER_MAX_G',
        numero: 6000,
        texto: null,
        unidad: 'g',
        referencia: 'PRD_CPN_2026',
      },
    ],
    municipiosEndemia,
  };

  return {
    getActiveVersionMeta: async () => activeMeta,
    getBundleByVersion: async (_app, version) =>
      version === activeMeta.rulesVersion ? bundle : null,
  };
};
