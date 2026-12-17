/**
 * Unit tests for the CPN rules package built from the mat_parametro_valor row:
 * canonical identity, contract validation, read-only SQL source, 503 when
 * unavailable, and parity with the SQL load-script generator.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { readFileSync } from 'node:fs';

import sql from 'mssql';
import { z } from 'zod';
import { describe, expect, it, vi } from 'vitest';

import { createRulesService } from '../../src/application/rules-service.js';
import {
  buildCpnRulesPackage,
  CPN_RULES_ROW,
  ruleSetPackageSchema,
} from '../../src/infrastructure/rules/cpn-rules-package.js';
import {
  createMssqlRulesTextSource,
  createRulesCatalogRepository,
} from '../../src/infrastructure/rules/mssql-rules-catalog-repository.js';
import { canonicalJson, sha256Hex } from '../../src/shared/canonical-json.js';
import {
  createFixtureRulesRepository,
  RULES_FIXTURE,
  RULES_FIXTURE_TEXT,
} from '../support/rules-fixture.js';

type GeneratorModule = {
  readonly canonicalJson: (value: unknown) => string;
  readonly jsonAscii: (value: unknown) => string;
  readonly validarMotor: (motor: unknown, idsConCaso: Set<string>) => string[];
  readonly construirSql: (input: { motor: unknown; rutaFuente: string; generadoEn: string }) => {
    sql: string;
    ruleSetId: string;
    huella: string;
  };
  readonly CPN_MOTOR: { readonly versionId: string; readonly codigo: string };
};

const loadGenerator = async (): Promise<GeneratorModule> =>
  (await import('../../db/reglas-clinicas/generar-sql-motor.mjs' as string)) as GeneratorModule;

const build = (value: unknown) => {
  const result = buildCpnRulesPackage(typeof value === 'string' ? value : JSON.stringify(value));
  if (!result.ok) throw new Error(result.reason);
  return result.value;
};

describe('canonicalJson', () => {
  it('sorts keys recursively, drops undefined and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { y: 1, x: 2 }], c: undefined } })).toBe(
      '{"a":{"d":[3,{"x":2,"y":1}]},"b":1}',
    );
    expect(canonicalJson(null)).toBe('null');
  });
});

describe('buildCpnRulesPackage', () => {
  it('derives version, ruleSetId and a content UUID from the canonical SHA-256', () => {
    const pkg = build(RULES_FIXTURE);
    const huella = sha256Hex(canonicalJson(RULES_FIXTURE));

    expect(pkg.meta.rulesVersion).toBe('1.2.0');
    expect(pkg.meta.packageVersion).toBe('CPN-base-1.2.0');
    expect(pkg.meta.ruleSetId).toBe(`cpn-reglas-${huella.slice(0, 16)}`);
    expect(pkg.meta.contenidoVersionId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(pkg.meta.parametroVersion.id).toBe(CPN_RULES_ROW.versionId);
    expect(pkg.meta.sha256Hex).toBe(sha256Hex(RULES_FIXTURE_TEXT));
    expect(pkg.bundle.manifiestoJson).toBe(RULES_FIXTURE_TEXT);
    expect(pkg.bundle.municipiosEndemia).toHaveLength(2);
  });

  it('keeps the same ruleSetId when only key order or whitespace changes', () => {
    const reordered = JSON.stringify(
      Object.fromEntries(Object.entries(RULES_FIXTURE).reverse()),
      null,
      2,
    );
    expect(build(reordered).meta.ruleSetId).toBe(build(RULES_FIXTURE).meta.ruleSetId);
  });

  it('changes ruleSetId and content id when any value changes', () => {
    const changed = {
      ...RULES_FIXTURE,
      meta: { ...RULES_FIXTURE.meta, nombre: 'otro' },
    };
    expect(build(changed).meta.ruleSetId).not.toBe(build(RULES_FIXTURE).meta.ruleSetId);
    expect(build(changed).meta.contenidoVersionId).not.toBe(
      build(RULES_FIXTURE).meta.contenidoVersionId,
    );
  });

  it('rejects non JSON, invalid contract and inconsistent versions', () => {
    expect(buildCpnRulesPackage('{no json')).toEqual({
      ok: false,
      reason: 'invalid_json',
    });
    expect(buildCpnRulesPackage(JSON.stringify({ ...RULES_FIXTURE, version: '1.2.0' }))).toEqual({
      ok: false,
      reason: 'invalid_schema',
    });
    expect(buildCpnRulesPackage(JSON.stringify({ ...RULES_FIXTURE, reglas: [] }))).toEqual({
      ok: false,
      reason: 'invalid_schema',
    });
    expect(
      buildCpnRulesPackage(JSON.stringify({ ...RULES_FIXTURE, version: 'CPN-base-1.3.0' })),
    ).toEqual({ ok: false, reason: 'version_mismatch' });
  });
});

describe('rule-set contract (/cpn/rule-sets)', () => {
  it('builds the reference and the package with digest of the canonical payload', () => {
    const pkg = build(RULES_FIXTURE);
    const huella = sha256Hex(canonicalJson(RULES_FIXTURE));
    expect(pkg.reference).toEqual({
      ruleSetId: `cpn-reglas-${huella.slice(0, 16)}`,
      version: '1.2.0',
      siteId: '*',
      validFrom: '2026-01-01',
      validUntil: '2100-01-01',
      evaluatorCompatibility: {
        evaluator: 'motor_reglas_cpn',
        minVersion: '1.0.0',
        maxVersion: '1.999.999',
      },
    });
    expect(pkg.rulePackage.digest).toBe(`sha-256:${huella}`);
    expect(pkg.rulePackage.payload).toEqual(RULES_FIXTURE);
    expect(pkg.rulePackage.minimumAppVersion).toBe('1.0.0');
  });

  it('takes clinical parameters from the motor JSON instead of code', () => {
    expect(build(RULES_FIXTURE).bundle.parametros).toEqual([
      {
        codigo: 'CPN_PESO_NACER_MIN_G',
        numero: 300,
        texto: null,
        unidad: 'g',
        referencia: 'PRD_CPN_2026',
      },
    ]);
    const { parametros: _omit, ...sinParametros } = RULES_FIXTURE;
    expect(build(sinParametros).bundle.parametros).toEqual([]);
  });

  it('keeps schemas/rule-set.schema.json in sync with the zod schema', () => {
    const file = JSON.parse(readFileSync('schemas/rule-set.schema.json', 'utf8')) as Record<
      string,
      unknown
    >;
    const { $id: _id, title: _title, ...generatedPart } = file;
    expect(generatedPart).toEqual(JSON.parse(JSON.stringify(z.toJSONSchema(ruleSetPackageSchema))));
  });

  it('serves current reference, full package, 404 for other ids and 400 without siteId', async () => {
    const service = createRulesService({ repository: createFixtureRulesRepository() });
    const reference = await service.getCurrentRuleSet('*');
    const pkg = await service.getRuleSetPackage(reference.ruleSetId, '*');
    expect(pkg.ruleSetId).toBe(reference.ruleSetId);
    await expect(
      service.getRuleSetPackage('cpn-reglas-0000000000000000', '*'),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.getCurrentRuleSet(' ')).rejects.toMatchObject({ statusCode: 400 });
    const empty = createRulesService({ repository: createFixtureRulesRepository(null) });
    await expect(empty.getCurrentRuleSet('*')).rejects.toMatchObject({ statusCode: 503 });
    await expect(empty.getRuleSetPackage('x', '*')).rejects.toMatchObject({ statusCode: 503 });
  });
});

describe('rules catalog repository', () => {
  it('serves meta and the bundle only for the current version', async () => {
    const repo = createFixtureRulesRepository();
    const meta = await repo.getActiveVersionMeta('CPN');
    expect(meta?.rulesVersion).toBe('1.2.0');
    expect((await repo.getBundleByVersion('CPN', '1.2.0'))?.manifiestoJson).toBe(
      RULES_FIXTURE_TEXT,
    );
    expect(await repo.getBundleByVersion('CPN', '1.1.0')).toBeNull();
  });

  it('reports unavailability when the row is missing or invalid', async () => {
    const reasons: string[] = [];
    const missing = createRulesCatalogRepository({
      readText: async () => null,
      onUnavailable: (r) => reasons.push(r),
    });
    const invalid = createRulesCatalogRepository({
      readText: async () => '[]',
      onUnavailable: (r) => reasons.push(r),
    });

    expect(await missing.getActiveVersionMeta('CPN')).toBeNull();
    expect(await invalid.getBundleByVersion('CPN', '1.2.0')).toBeNull();
    expect(reasons).toEqual(['missing_row', 'invalid_schema']);
  });

  it('reads the row with a single parameterized SELECT on every call', async () => {
    const queries: string[] = [];
    const inputs: Record<string, unknown>[] = [];
    const rows = [[{ texto: RULES_FIXTURE_TEXT }], []];
    const pool = {
      request: vi.fn(() => {
        const bound: Record<string, unknown> = {};
        const req = {
          input: (name: string, _type: unknown, value: unknown) => {
            bound[name] = value;
            return req;
          },
          query: async (text: string) => {
            queries.push(text);
            inputs.push(bound);
            return { recordset: rows.shift() ?? [] };
          },
        };
        return req;
      }),
    } as unknown as sql.ConnectionPool;

    const source = createMssqlRulesTextSource(pool);
    expect(await source()).toBe(RULES_FIXTURE_TEXT);
    expect(await source()).toBeNull();
    expect(queries[0]).toBe(
      'SELECT TOP (1) texto FROM dbo.mat_parametro_valor WHERE version_id = @id AND codigo = @codigo',
    );
    expect(inputs[0]).toEqual({
      id: CPN_RULES_ROW.versionId,
      codigo: CPN_RULES_ROW.codigo,
    });
  });

  it('answers 503 RULES_UNAVAILABLE when there is no package', async () => {
    const service = createRulesService({
      repository: createFixtureRulesRepository(null),
    });
    await expect(service.getActiveVersionMeta('CPN')).rejects.toMatchObject({
      statusCode: 503,
      errorCode: 'RULES_UNAVAILABLE',
    });
  });
});

describe('SQL load-script generator parity', () => {
  it('uses the same row, code and canonical identity as the backend', async () => {
    const gen = await loadGenerator();
    expect(gen.CPN_MOTOR.versionId).toBe(CPN_RULES_ROW.versionId);
    expect(gen.CPN_MOTOR.codigo).toBe(CPN_RULES_ROW.codigo);
    expect(gen.canonicalJson(RULES_FIXTURE)).toBe(canonicalJson(RULES_FIXTURE));

    const { sql: script, ruleSetId } = gen.construirSql({
      motor: RULES_FIXTURE,
      rutaFuente: 'tests/support/rules-fixture.ts',
      generadoEn: '2026-12-17T00:00:00.000Z',
    });
    expect(ruleSetId).toBe(build(RULES_FIXTURE).meta.ruleSetId);
    expect(/[^\x09\x0a\x0d\x20-\x7e]/.test(script)).toBe(false);

    // El texto armado en el script es el mismo JSON y produce el mismo paquete.
    const texto = [...script.matchAll(/^SET @texto = CONCAT\(@texto, N'(.*)'\);$/gm)]
      .map((m) => (m[1] ?? '').replace(/''/g, "'"))
      .join('');
    expect(texto).toBe(gen.jsonAscii(RULES_FIXTURE));
    expect(build(texto).meta.ruleSetId).toBe(ruleSetId);
  });

  it('blocks unknown actions, unknown destinations, missing cases and bad versions', async () => {
    const gen = await loadGenerator();
    const ids = new Set(RULES_FIXTURE.reglas.map((r) => r.id));
    expect(gen.validarMotor(RULES_FIXTURE, ids)).toEqual([]);

    const broken = {
      ...RULES_FIXTURE,
      version: '1.2.0',
      reglas: [
        ...RULES_FIXTURE.reglas,
        {
          id: 'R-009',
          pantalla: 'P02',
          prioridad: 1,
          esPorDefecto: false,
          acciones: [{ tipo: 'saltar' }, { tipo: 'navegar', destino: 'P99' }],
        },
      ],
    };
    const errores = gen.validarMotor(broken, ids);
    expect(errores.join('\n')).toMatch(/version debe ser CPN-base/);
    expect(errores.join('\n')).toMatch(/R-009: acción desconocida saltar/);
    expect(errores.join('\n')).toMatch(/R-009: destino desconocido P99/);
    expect(errores.join('\n')).toMatch(/R-009: no tiene caso de prueba/);
  });
});
