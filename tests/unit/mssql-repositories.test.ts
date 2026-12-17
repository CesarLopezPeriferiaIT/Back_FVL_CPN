/**
 * Comprehensive unit tests for SQL Server 2022 (mssql) adapters covering
 * api_key verification, sync transactions/conflicts/pull, and governance CRUD.
 *
 * @author Arquitectura Software FVL
 * @version 1.1.0
 */

import { createHash } from 'node:crypto';
import sql from 'mssql';
import { describe, expect, it, vi } from 'vitest';

import { createMssqlApiKeyVerifier } from '../../src/infrastructure/auth/mssql-api-key-verifier.js';
import { createMssqlUserRoleResolver } from '../../src/infrastructure/auth/mssql-user-role-resolver.js';
import { createMssqlGovernanceRepository } from '../../src/infrastructure/governance/mssql-governance-repository.js';
import { createMssqlSyncRepository } from '../../src/infrastructure/sync/mssql-sync-repository.js';

const createMockPool = (responses: readonly { readonly recordset: readonly unknown[] }[]) => {
  const executedSql: string[] = [];
  const boundInputs: Record<string, unknown>[] = [];
  let callIndex = 0;

  const makeRequest = () => {
    const inputs: Record<string, unknown> = {};
    const req = {
      input: (name: string, _type: unknown, value: unknown) => {
        inputs[name] = value;
        return req;
      },
      query: vi.fn(async (sqlText: string) => {
        executedSql.push(sqlText);
        boundInputs.push(inputs);
        return responses[callIndex++] ?? { recordset: [] };
      }),
    };
    return req;
  };

  const pool = {
    request: vi.fn(() => makeRequest()),
  } as unknown as sql.ConnectionPool;

  return { pool, executedSql, boundInputs };
};

describe('SQL Server 2022 (mssql) repositories', () => {
  it('verifies valid and invalid X-API-Key against dbo.api_key', async () => {
    const rawKey = 'fvl_test_installation_key';
    const expectedHash = createHash('sha256').update(rawKey, 'utf8').digest('hex');

    const { pool, executedSql, boundInputs } = createMockPool([
      { recordset: [{ uuid: '11111111-1111-4111-8111-111111111111' }] },
      { recordset: [] },
      { recordset: [] },
    ]);

    const verifier = createMssqlApiKeyVerifier(pool);
    expect(await verifier.verifyApiKey(rawKey)).toBe(true);
    expect(executedSql[0]).toContain('FROM dbo.api_key');
    expect(boundInputs[0]?.keyHash).toBe(expectedHash);

    expect(await verifier.verifyApiKey('unknown-key')).toBe(false);
  });

  it('resolves the role of an active Login user from dbo.usuario', async () => {
    const userId = '22222222-2222-4222-8222-222222222222';
    const { pool, executedSql, boundInputs } = createMockPool([
      { recordset: [{ codigo_rol: 3 }] },
      { recordset: [] },
    ]);
    const resolver = createMssqlUserRoleResolver(pool);

    expect(await resolver.resolveRoleCode(userId)).toBe(3);
    expect(executedSql[0]).toContain('FROM dbo.usuario');
    expect(executedSql[0]).toContain("estado = 'A'");
    expect(boundInputs[0]?.uuid).toBe(userId);

    expect(await resolver.resolveRoleCode(userId)).toBeNull();
    expect(await resolver.resolveRoleCode('usr-no-guid')).toBeNull();
    expect(executedSql).toHaveLength(2);
  });

  it('covers findOperation, getEntityState, recordConflictOperation, and listChangesSince in MssqlSyncRepository', async () => {
    const huellaHex = 'a'.repeat(64);
    const rvHex = '000000000001a4f1';
    const { pool, executedSql, boundInputs } = createMockPool([
      {
        recordset: [
          {
            id: 'op-sql-1',
            objeto_id: 'pat-sql-1',
            huella: Buffer.from(huellaHex, 'hex'),
            version_resultado: Buffer.from(rvHex, 'hex'),
            estado: 'APLICADA',
            recibido_en: new Date('2026-12-07T16:00:00.000Z'),
          },
        ],
      },
      { recordset: [] },
      {
        recordset: [
          {
            id: 'pat-sql-1',
            nacimiento_fecha: new Date('1998-05-14T00:00:00.000Z'),
            municipio_codigo: '76001',
            creado_en: new Date('2026-12-07T16:00:00.000Z'),
            version_fila: Buffer.from(rvHex, 'hex'),
          },
        ],
      },
      { recordset: [] },
      {
        recordset: [
          {
            tipo_objeto: 'PACIENTE',
            objeto_id: 'pat-sql-1',
            version_resultado: Buffer.from(rvHex, 'hex'),
            recibido_en: new Date('2026-12-07T16:00:00.000Z'),
          },
          {
            tipo_objeto: 'VISITA',
            objeto_id: 'vis-sql-1',
            version_resultado: null,
            recibido_en: new Date('2026-12-07T16:01:00.000Z'),
          },
        ],
      },
    ]);

    const repo = createMssqlSyncRepository(pool);
    const op = await repo.findOperation('op-sql-1');
    expect(op?.payloadSha256Hex).toBe(huellaHex);
    expect(op?.receipt.resultingRowVersionHex).toBe('0x000000000001A4F1');
    expect(await repo.findOperation('missing')).toBeNull();

    expect(await repo.getEntityState('GESTACION', 'g-1')).toBeNull();
    const state = await repo.getEntityState('PACIENTE', 'pat-sql-1');
    expect(state?.rowVersionHex).toBe('0x000000000001A4F1');

    const conflict = await repo.recordConflictOperation({
      operation: {
        operationId: 'op-conf-1',
        syncOrder: 1,
        entityType: 'PACIENTE',
        entityId: 'pat-sql-1',
        baseRowVersionHex: '0x0000000000000001',
        payloadSha256Hex: huellaHex,
        payload: {},
      },
      serverSnapshot: { municipioCodigo: '76001' },
      userId: 'usr-autenticado',
      serverReceivedAtIso: '2026-12-07T16:00:00.000Z',
    });
    expect(conflict.status).toBe('CONFLICTO');
    // El conflicto queda a nombre del usuario autenticado (FK dbo.usuario), no de un id fijo.
    const conflictIndex = executedSql.findIndex((s) => s.includes("'CONFLICTO'"));
    expect(boundInputs[conflictIndex]?.usuarioId).toBe('usr-autenticado');
    expect(executedSql.some((s) => s.includes("'CONFLICTO'"))).toBe(true);

    const delta = await repo.listChangesSince({
      afterTimestampIso: '2026-12-07T15:00:00.000Z',
      afterEntityId: '00000000-0000-4000-8000-000000000000',
      limit: 1,
    });
    expect(delta.hasMore).toBe(true);
    expect(delta.items).toHaveLength(1);
  });

  it('commits and rolls back transactions in applyOperationAtomic and resolveEntityConflictAtomic', async () => {
    const rvBuf = Buffer.from('00000000000000ff', 'hex');
    const beginSpy = vi.spyOn(sql.Transaction.prototype, 'begin').mockResolvedValue({} as never);
    const commitSpy = vi.spyOn(sql.Transaction.prototype, 'commit').mockResolvedValue(undefined);
    const rollbackSpy = vi.spyOn(sql.Transaction.prototype, 'rollback').mockResolvedValue(undefined);
    const querySpy = vi
      .spyOn(sql.Request.prototype, 'query')
      .mockResolvedValueOnce({ recordset: [{ version_fila: rvBuf }] } as never)
      .mockResolvedValueOnce({ recordset: [] } as never)
      .mockResolvedValueOnce({ recordset: [] } as never)
      .mockResolvedValueOnce({ recordset: [{ version_fila: rvBuf }] } as never)
      .mockResolvedValueOnce({ recordset: [] } as never)
      .mockResolvedValueOnce({ recordset: [] } as never);

    try {
      const { pool } = createMockPool([]);
      const repo = createMssqlSyncRepository(pool);

      const applied = await repo.applyOperationAtomic({
        operation: {
          operationId: 'op-tx-1',
          syncOrder: 1,
          entityType: 'PACIENTE',
          entityId: 'pat-tx-1',
          baseRowVersionHex: null,
          payloadSha256Hex: 'b'.repeat(64),
          payload: { nacimientoFecha: '1997-04-10', municipioCodigo: '76001' },
        },
        module: 'PACIENTE_EPISODIO',
        userId: 'usr-1',
        serverReceivedAtIso: '2026-12-07T16:00:00.000Z',
      });
      expect(applied.status).toBe('APLICADA');
      expect(applied.resultingRowVersionHex).toBe('0x00000000000000FF');

      const resolved = await repo.resolveEntityConflictAtomic({
        operationId: 'op-res-1',
        entityType: 'PACIENTE',
        entityId: 'pat-tx-1',
        expectedRowVersionHex: '0x00000000000000FF',
        resolvedPayload: { nacimientoFecha: '1997-04-10', municipioCodigo: '05001' },
        module: 'PACIENTE_EPISODIO',
        userId: 'usr-1',
        resolvedAtIso: '2026-12-07T16:05:00.000Z',
      });
      expect(resolved.ok).toBe(true);

      const failedResolve = await repo.resolveEntityConflictAtomic({
        operationId: 'op-res-2',
        entityType: 'PACIENTE',
        entityId: 'pat-tx-1',
        expectedRowVersionHex: '0x0000000000000001',
        resolvedPayload: {},
        module: 'PACIENTE_EPISODIO',
        userId: 'usr-1',
        resolvedAtIso: '2026-12-07T16:06:00.000Z',
      });
      expect(failedResolve.ok).toBe(false);
      expect(rollbackSpy).toHaveBeenCalled();
    } finally {
      beginSpy.mockRestore();
      commitSpy.mockRestore();
      rollbackSpy.mockRestore();
      querySpy.mockRestore();
    }
  });

  it('covers all GovernanceRepositoryPort methods against BD_CONTROL_PRENATAL.dbo', async () => {
    const huellaHex = 'b'.repeat(64);
    const { pool } = createMockPool([
      {
        recordset: [
          {
            id: 'tyc-1',
            version: '1.0.0',
            vigente_desde: new Date('2026-01-01T00:00:00.000Z'),
            documento_uri: 'https://fvl.org.co/cpn/terminos/v1.0.0',
            huella: Buffer.from(huellaHex, 'hex'),
          },
        ],
      },
      { recordset: [{ total: 1 }] },
      { recordset: [] },
      {
        recordset: [
          {
            id: 'a1b2c3d4-0000-4000-8000-000000000001',
            nacimiento_fecha: new Date('1998-05-14T00:00:00.000Z'),
            municipio_codigo: '76001',
          },
        ],
      },
      {
        recordset: [
          {
            id: 'a1b2c3d4-0000-4000-8000-000000000001',
            nacimiento_fecha: new Date('1998-05-14T00:00:00.000Z'),
            municipio_codigo: '76001',
          },
        ],
      },
      {
        recordset: [
          {
            id: 1,
            usuario_id: 'usr-1',
            accion: 'ACCEPT_TERMS',
            objeto_tipo: 'mat_termino_version',
            objeto_id: 'tyc-1',
            ocurrido_en: new Date('2026-12-07T16:00:00.000Z'),
            exito: true,
          },
        ],
      },
      { recordset: [] },
      { recordset: [{ evento_id: 'siv-1', condicion: 'Sifilis gestacional' }] },
    ]);

    const repo = createMssqlGovernanceRepository(pool);
    expect((await repo.getActiveTerms())?.huellaSha256).toBe(huellaHex);
    expect(await repo.hasUserAcceptedTerms('usr-1', 'tyc-1')).toBe(true);
    await repo.recordTermsAcceptance({
      userId: 'usr-1',
      versionId: 'tyc-1',
      acceptedAtIso: '2026-12-07T16:00:00.000Z',
    });
    expect((await repo.searchPatients('76001'))[0]?.codigoCorto).toBe('CPN-A1B2C3');
    expect((await repo.getPatientWithEvents('a1b2c3d4-0000-4000-8000-000000000001'))?.codigoCorto).toBe(
      'CPN-A1B2C3',
    );
    expect((await repo.listAuditEntries(10))[0]?.action).toBe('ACCEPT_TERMS');
    await repo.appendAuditEntry({
      id: 'aud-1',
      userId: 'usr-1',
      action: 'TEST',
      targetType: 'mat_paciente',
      targetId: 'pat-1',
      occurredAtIso: '2026-12-07T16:00:00.000Z',
      success: true,
    });
    const updatedSiv = await repo.updateSivigilaStatus({
      sivigilaId: 'siv-1',
      status: 'NOTIFICADA',
      note: 'INS',
      updatedAtIso: '2026-12-07T16:00:00.000Z',
    });
    expect(updatedSiv?.status).toBe('NOTIFICADA');
  });
});

describe('MssqlSyncRepository · entity state and pull edge cases', () => {
  const rv = Buffer.from('000000000000ABCD', 'hex');

  it('reads visit and alert versions, and returns null for missing or unsupported entities', async () => {
    const { pool, executedSql } = createMockPool([
      { recordset: [{ id: 'vis-1', version_fila: rv }] },
      { recordset: [{ id: 'ale-1', version_fila: null }] },
      { recordset: [] },
      { recordset: [] },
    ]);
    const repo = createMssqlSyncRepository(pool);
    expect(await repo.getEntityState('VISITA', 'vis-1')).toMatchObject({
      rowVersionHex: '0x000000000000ABCD',
      module: 'INGRESO_RIESGO',
    });
    expect(await repo.getEntityState('ALERTA_GESTION', 'ale-1')).toMatchObject({
      rowVersionHex: '0x0000000000000000',
      module: 'BIENESTAR_PARTO_CIERRE',
    });
    expect(await repo.getEntityState('VISITA', 'vis-x')).toBeNull();
    expect(await repo.getEntityState('PACIENTE', 'pat-x')).toBeNull();
    expect(await repo.getEntityState('DESENLACE', 'out-1')).toBeNull();
    expect(executedSql[0]).toContain('dbo.mat_visita');
    expect(executedSql[1]).toContain('dbo.mat_alerta');
    expect(executedSql).toHaveLength(4);
  });

  it('maps a patient without birth date and pages pulled changes', async () => {
    const at = new Date('2026-12-15T10:00:00.000Z');
    const { pool, boundInputs } = createMockPool([
      { recordset: [{ id: 'pat-1', nacimiento_fecha: null, municipio_codigo: null, creado_en: at, version_fila: rv }] },
      {
        recordset: [
          { tipo_objeto: 'PACIENTE', objeto_id: 'a', version_resultado: rv, recibido_en: at },
          { tipo_objeto: 'VISITA', objeto_id: 'b', version_resultado: null, recibido_en: at },
          { tipo_objeto: 'VISITA', objeto_id: 'c', version_resultado: rv, recibido_en: at },
        ],
      },
      { recordset: [] },
    ]);
    const repo = createMssqlSyncRepository(pool);
    expect((await repo.getEntityState('PACIENTE', 'pat-1'))?.payload).toEqual({
      nacimientoFecha: null,
      municipioCodigo: null,
    });

    const page = await repo.listChangesSince({ afterTimestampIso: null, afterEntityId: null, limit: 2 });
    expect(page.hasMore).toBe(true);
    expect(page.items.map((i) => [i.entityId, i.module, i.rowVersionHex])).toEqual([
      ['a', 'PACIENTE_EPISODIO', '0x000000000000ABCD'],
      ['b', 'INGRESO_RIESGO', '0x0000000000000000'],
    ]);
    expect(boundInputs[1]?.afterTs).toBeNull();

    const next = await repo.listChangesSince({ afterTimestampIso: at.toISOString(), afterEntityId: 'b', limit: 2 });
    expect(next).toEqual({ items: [], hasMore: false });
    expect(boundInputs[2]?.afterTs).toEqual(at);
  });

  it('refuses explicit conflict resolution for entities other than patient', async () => {
    const { pool, executedSql } = createMockPool([]);
    const repo = createMssqlSyncRepository(pool);
    expect(
      await repo.resolveEntityConflictAtomic({
        operationId: 'op-1',
        entityType: 'VISITA',
        entityId: 'vis-1',
        expectedRowVersionHex: '0x01',
        resolvedPayload: {},
        module: 'INGRESO_RIESGO',
        userId: 'usr-1',
        resolvedAtIso: '2026-12-15T10:00:00.000Z',
      }),
    ).toEqual({ ok: false, currentSnapshot: null });
    expect(executedSql).toHaveLength(0);
  });
});
