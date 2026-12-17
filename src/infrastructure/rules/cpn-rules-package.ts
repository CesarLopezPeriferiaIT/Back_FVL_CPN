/**
 * Builds the CPN rules package on the fly from the motor JSON stored in
 * mat_parametro_valor (CPN.REGLAS.PAQUETE). Identity comes from the SHA-256 of
 * the canonical JSON, so any change to the row yields a new ruleSetId.
 * Serves both contracts: /cpn/rule-sets (lineamientos) and legacy /rules/*.
 *
 * @author Arquitectura Software FVL
 * @version 1.1.0
 */

import { z } from 'zod';

import type {
  RemoteActiveRulesMeta,
  RemoteRulesBundlePayload,
  RuleSetPackage,
  RuleSetReference,
} from '../../domain/ports.js';
import { canonicalJson, sha256Hex } from '../../shared/canonical-json.js';

/** Valores propios de CPN (lineamientos, Guía de adopción); el UUID es el mismo en todos los ambientes. */
export const CPN_RULES_ROW = Object.freeze({
  versionId: '51431ed5-1adf-4f64-b961-8258c0425aa7',
  codigo: 'CPN.REGLAS.PAQUETE',
  ruleSetPrefix: 'cpn-reglas-',
});

/** Valores fijos del paquete (lineamientos, Paquete que se arma). */
export const CPN_RULE_SET_DEFAULTS = Object.freeze({
  siteId: '*',
  validFrom: '2026-01-01',
  validUntil: '2100-01-01',
  publishedAt: '2026-01-01',
  minimumAppVersion: '1.0.0',
  evaluatorCompatibility: Object.freeze({
    evaluator: 'motor_reglas_cpn',
    minVersion: '1.0.0',
    maxVersion: '1.999.999',
  }),
});

const VERSION_PATTERN = /^CPN-base-(\d+\.\d+\.\d+)$/;

// Lo mínimo que la app exige para aceptar el paquete (rules-sync-service de AppMobile_FVL_CPN).
const motorSchema = z.object({
  version: z.string().regex(VERSION_PATTERN),
  meta: z.object({
    nombre: z.string().min(1),
    version: z.string().min(1),
    fecha: z.string().min(1),
    nodosTerminales: z.array(z.string().min(1)).min(1),
  }),
  catalogos: z.object({
    municipiosDane: z.array(
      z.object({
        codigo: z.string().min(1),
        endemicoMalaria: z.boolean(),
        endemicoChagas: z.boolean(),
      }),
    ),
  }),
  pantallas: z.array(z.object({ id: z.string().min(1) })).min(1),
  variables: z.record(z.string(), z.unknown()),
  reglas: z
    .array(
      z.object({
        id: z.string().min(1),
        pantalla: z.string().min(1),
        prioridad: z.number(),
        esPorDefecto: z.boolean(),
      }),
    )
    .min(1),
  parametros: z
    .object({
      schema: z.string().min(1),
      version: z.string().min(1),
      valores: z.record(
        z.string(),
        z.object({
          numero: z.number().nullable().optional(),
          texto: z.string().nullable().optional(),
          unidad: z.string().nullable().optional(),
          referencia: z.string().min(1),
        }),
      ),
    })
    .optional(),
  validaciones: z
    .record(z.string(), z.object({ estado: z.enum(['pendiente', 'aprobada']) }).loose())
    .optional(),
});

const semverSchema = z.string().regex(/^\d+\.\d+\.\d+$/);

/** Esquema del paquete que se entrega (fuente de schemas/rule-set.schema.json). */
export const ruleSetPackageSchema = z.object({
  ruleSetId: z.string().regex(/^cpn-reglas-[0-9a-f]{16}$/),
  version: semverSchema,
  siteId: z.string().min(1),
  validFrom: z.string().min(1),
  validUntil: z.string().min(1),
  evaluatorCompatibility: z.object({
    evaluator: z.literal('motor_reglas_cpn'),
    minVersion: semverSchema,
    maxVersion: semverSchema,
  }),
  publishedAt: z.string().min(1),
  minimumAppVersion: semverSchema,
  digest: z.string().regex(/^sha-256:[0-9a-f]{64}$/),
  payload: z.record(z.string(), z.unknown()),
});

export type CpnRulesPackage = {
  readonly reference: RuleSetReference;
  readonly rulePackage: RuleSetPackage;
  /** Contrato anterior (/rules/*) que usan las apps ya instaladas. */
  readonly meta: RemoteActiveRulesMeta;
  readonly bundle: RemoteRulesBundlePayload;
};

export type CpnRulesPackageResult =
  | { readonly ok: true; readonly value: CpnRulesPackage }
  | {
      readonly ok: false;
      readonly reason: 'invalid_json' | 'invalid_schema' | 'version_mismatch';
    };

/** UUID estable derivado de la huella: un contenido distinto produce un id distinto. */
export const uuidFromHash = (hash: string): string => {
  const variant = ((Number.parseInt(hash.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
};

export const buildCpnRulesPackage = (texto: string): CpnRulesPackageResult => {
  let raw: unknown;
  try {
    raw = JSON.parse(texto);
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
  const parsed = motorSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, reason: 'invalid_schema' };
  }
  const motor = parsed.data;
  const semver = VERSION_PATTERN.exec(motor.version)?.[1] ?? '';
  if (semver !== motor.meta.version) {
    return { ok: false, reason: 'version_mismatch' };
  }

  const huellaCanonica = sha256Hex(canonicalJson(raw));
  const ruleSetId = `${CPN_RULES_ROW.ruleSetPrefix}${huellaCanonica.slice(0, 16)}`;
  const { publishedAt, minimumAppVersion, ...referenceDefaults } = CPN_RULE_SET_DEFAULTS;
  const reference: RuleSetReference = { ruleSetId, version: semver, ...referenceDefaults };
  const rulePackage: RuleSetPackage = {
    ...reference,
    publishedAt,
    minimumAppVersion,
    digest: `sha-256:${huellaCanonica}`,
    payload: raw as Record<string, unknown>,
  };
  if (!ruleSetPackageSchema.safeParse(rulePackage).success) {
    return { ok: false, reason: 'invalid_schema' };
  }

  const fecha = `${motor.meta.fecha}T00:00:00.000Z`;
  const municipiosEndemia: RemoteRulesBundlePayload['municipiosEndemia'] =
    motor.catalogos.municipiosDane.flatMap((m) => [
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
  // Parámetros clínicos: salen de la sección `parametros` del motor, no del código.
  const parametros: RemoteRulesBundlePayload['parametros'] = Object.entries(
    motor.parametros?.valores ?? {},
  ).map(([codigo, valor]) => ({
    codigo,
    numero: valor.numero ?? null,
    texto: valor.texto ?? null,
    unidad: valor.unidad ?? null,
    referencia: valor.referencia,
  }));

  const meta: RemoteActiveRulesMeta = {
    app: 'CPN',
    contenidoVersionId: uuidFromHash(huellaCanonica),
    rulesVersion: semver,
    publishedAt: fecha,
    // La app verifica el SHA-256 del texto exacto que recibe en manifiestoJson.
    sha256Hex: sha256Hex(texto),
    allowsEmergencyMode: true,
    ruleSetId,
    packageVersion: motor.version,
    parametroVersion: {
      id: CPN_RULES_ROW.versionId,
      version: motor.version,
      effectiveFrom: fecha,
      sha256Hex: sha256Hex(JSON.stringify(municipiosEndemia)),
    },
  };

  return {
    ok: true,
    value: {
      reference,
      rulePackage,
      meta,
      bundle: { meta, manifiestoJson: texto, parametros, municipiosEndemia },
    },
  };
};
