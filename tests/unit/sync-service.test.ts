/**
 * Unit tests of the sync use cases over the in-memory repository: module RBAC
 * per entity and screen, batch limit, ordering, idempotency, conflicts with
 * their author, delta pull cursor and explicit conflict resolution.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { describe, expect, it } from 'vitest';

import { createSyncService } from '../../src/application/sync-service.js';
import type { SyncOperationInput } from '../../src/domain/sync-types.js';
import { createMemorySyncRepository } from '../../src/infrastructure/sync/memory-sync-repository.js';

const MEDICO = { userId: 'usr-medico', roleCode: 1 } as const;
const AUXILIAR = { userId: 'usr-aux', roleCode: 3 } as const;
const NOW = '2026-12-15T10:00:00.000Z';

let seq = 0;
const op = (overrides: Partial<SyncOperationInput> & Pick<SyncOperationInput, 'entityType'>): SyncOperationInput => {
  seq += 1;
  return {
    operationId: `op-${seq}`,
    syncOrder: 1,
    entityId: `ent-${seq}`,
    baseRowVersionHex: null,
    payloadSha256Hex: String(seq).padStart(64, '0'),
    payload: {},
    ...overrides,
  };
};

const setup = () => {
  const repository = createMemorySyncRepository();
  const service = createSyncService({ repository, nowIso: () => NOW });
  const push = (operations: readonly SyncOperationInput[], principal: { userId: string; roleCode: number } = MEDICO) =>
    service.pushBatch({ batchId: 'b-1', installationId: 'inst-1', operations, principal });
  return { repository, service, push };
};

describe('sync service', () => {
  it('rejects batches over 25 operations', async () => {
    const { push } = setup();
    const many = Array.from({ length: 26 }, () => op({ entityType: 'PACIENTE' }));
    await expect(push(many)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('applies in sync order and resolves the RBAC module per entity type', async () => {
    const { push } = setup();
    const operations = [
      op({ entityType: 'DESENLACE', syncOrder: 5 }),
      op({ entityType: 'PACIENTE', syncOrder: 1 }),
      op({ entityType: 'GESTACION', syncOrder: 1 }),
      op({ entityType: 'EPISODIO', syncOrder: 1 }),
      op({ entityType: 'VISITA', syncOrder: 2 }),
      op({ entityType: 'ESTADO_VISITA', syncOrder: 2 }),
      op({ entityType: 'TERMINO_ACEPTACION', syncOrder: 1 }),
    ];
    const { receipts } = await push(operations);
    expect(receipts.map((r) => r.entityId)).toEqual([
      operations[1]!.entityId,
      operations[2]!.entityId,
      operations[3]!.entityId,
      operations[6]!.entityId,
      operations[4]!.entityId,
      operations[5]!.entityId,
      operations[0]!.entityId,
    ]);
    expect(receipts.every((r) => r.status === 'APLICADA')).toBe(true);
  });

  it('forbids clinical events of sensitive screens to roles without that module', async () => {
    const { push } = setup();
    const { receipts } = await push(
      [
        op({ entityType: 'EVENTO_CLINICO', payload: { pantalla: 'P08' } }),
        op({ entityType: 'EVENTO_CLINICO', payload: { pantalla: 'P17' } }),
        op({ entityType: 'EVENTO_CLINICO', payload: {} }),
        op({ entityType: 'ALERTA_GESTION' }),
      ],
      AUXILIAR,
    );
    expect(receipts.map((r) => [r.status, r.errorCode ?? null])).toEqual([
      ['RECHAZADA_VALIDACION', 'FORBIDDEN_MODULE'],
      ['APLICADA', null],
      ['APLICADA', null],
      // La auxiliar no puede gestionar alertas (BIENESTAR_PARTO_CIERRE sin CREATE).
      ['RECHAZADA_VALIDACION', 'FORBIDDEN_MODULE'],
    ]);
  });

  it('answers duplicates idempotently and rejects a reused id with another payload', async () => {
    const { push } = setup();
    const first = op({ entityType: 'PACIENTE' });
    await push([first]);
    const again = await push([first]);
    expect(again.receipts[0]?.status).toBe('DUPLICADA_IDEMPOTENTE');
    const tampered = await push([{ ...first, payloadSha256Hex: 'f'.repeat(64) }]);
    expect(tampered.receipts[0]).toMatchObject({
      status: 'RECHAZADA_VALIDACION',
      errorCode: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
    });
  });

  it('records a conflict when the base row version is stale, and accepts the current one', async () => {
    const { push } = setup();
    const created = (await push([op({ entityType: 'PACIENTE', entityId: 'pat-1' })])).receipts[0]!;
    const stale = await push([
      op({ entityType: 'PACIENTE', entityId: 'pat-1', baseRowVersionHex: '0x0000000000000099' }),
    ]);
    expect(stale.receipts[0]).toMatchObject({ status: 'CONFLICTO', errorCode: 'ROWVERSION_MISMATCH' });
    expect(stale.receipts[0]?.conflictServerSnapshot).toMatchObject({
      rowVersionHex: created.resultingRowVersionHex,
    });
    const current = await push([
      op({ entityType: 'PACIENTE', entityId: 'pat-1', baseRowVersionHex: created.resultingRowVersionHex }),
    ]);
    expect(current.receipts[0]?.status).toBe('APLICADA');
  });

  it('pulls changes in pages with a cursor, clamps the limit and rejects a bad cursor', async () => {
    const { push, service } = setup();
    await push([op({ entityType: 'PACIENTE' }), op({ entityType: 'PACIENTE' }), op({ entityType: 'VISITA' })]);
    const first = await service.pullChanges({ limit: 2, principal: MEDICO });
    expect(first.items).toHaveLength(2);
    expect(first.hasMore).toBe(true);
    const second = await service.pullChanges({ cursor: first.nextCursor!, limit: 2, principal: MEDICO });
    expect(second.items).toHaveLength(1);
    expect(second.hasMore).toBe(false);
    const empty = await service.pullChanges({ cursor: second.nextCursor!, limit: 0, principal: MEDICO });
    expect(empty.items).toHaveLength(0);
    expect(empty.nextCursor).toBe(second.nextCursor);
    await expect(service.pullChanges({ cursor: 'no-es-un-cursor', principal: MEDICO })).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it('resolves a conflict with the expected version, refuses a stale one and unauthorized roles', async () => {
    const { push, service } = setup();
    const created = (await push([op({ entityType: 'VISITA', entityId: 'vis-1' })])).receipts[0]!;
    const resolved = await service.resolveConflict({
      operationId: 'op-res-1',
      entityType: 'VISITA',
      entityId: 'vis-1',
      expectedRowVersionHex: created.resultingRowVersionHex!,
      resolvedPayload: { finEn: NOW },
      principal: MEDICO,
    });
    expect(resolved.status).toBe('APLICADA');
    await expect(
      service.resolveConflict({
        operationId: 'op-res-2',
        entityType: 'VISITA',
        entityId: 'vis-1',
        expectedRowVersionHex: created.resultingRowVersionHex!,
        resolvedPayload: {},
        principal: MEDICO,
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      service.resolveConflict({
        operationId: 'op-res-3',
        entityType: 'DESENLACE',
        entityId: 'out-1',
        expectedRowVersionHex: '0x01',
        resolvedPayload: {},
        principal: AUXILIAR,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
