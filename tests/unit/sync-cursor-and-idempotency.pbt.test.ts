/**
 * Property-based tests for opaque composite sync cursors, strong idempotency
 * on repeated pushBatch calls, and IDEMPOTENCY_PAYLOAD_MISMATCH rejection.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { createSyncService } from '../../src/application/sync-service.js';
import { decodeSyncCursor, encodeSyncCursor } from '../../src/domain/cursor.js';
import { createMemorySyncRepository } from '../../src/infrastructure/sync/memory-sync-repository.js';

const sha256 = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');

describe('Sync cursor & idempotency invariants (PBT)', () => {
  it('round-trips valid composite cursors and safely rejects malformed strings', () => {
    fc.assert(
      fc.property(fc.uuid(), (id) => {
        const cursor = { timestampIso: '2026-12-07T15:00:00.000Z', lastId: id };
        const encoded = encodeSyncCursor(cursor);
        expect(decodeSyncCursor(encoded)).toEqual(cursor);
      }),
    );

    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (garbage) => {
        const decoded = decodeSyncCursor(garbage);
        if (decoded !== null) {
          expect(decoded.timestampIso).toMatch(/^\d{4}-\d{2}-\d{2}T/);
        }
      }),
    );
  });

  it('returns DUPLICADA_IDEMPOTENTE on repeated submissions and rejects tampered payload for same operationId', async () => {
    const repo = createMemorySyncRepository();
    const service = createSyncService({
      repository: repo,
      nowIso: () => '2026-12-07T15:00:00.000Z',
    });

    const payload = { nacimientoFecha: '1997-04-18', municipioCodigo: '76001' };
    const hash = sha256(payload);
    const op = {
      operationId: 'op-idem-1',
      syncOrder: 1 as const,
      entityType: 'PACIENTE' as const,
      entityId: 'pat-1',
      baseRowVersionHex: null,
      payloadSha256Hex: hash,
      payload,
    };

    const first = await service.pushBatch({
      batchId: 'b-1',
      installationId: 'inst-1',
      operations: [op],
      principal: { userId: 'usr-1', roleCode: 1 },
    });
    expect(first.receipts[0]?.status).toBe('APLICADA');

    const replay = await service.pushBatch({
      batchId: 'b-2',
      installationId: 'inst-1',
      operations: [op],
      principal: { userId: 'usr-1', roleCode: 1 },
    });
    expect(replay.receipts[0]?.status).toBe('DUPLICADA_IDEMPOTENTE');

    const tampered = await service.pushBatch({
      batchId: 'b-3',
      installationId: 'inst-1',
      operations: [
        {
          ...op,
          payload: { nacimientoFecha: '1990-01-01', municipioCodigo: '76001' },
          payloadSha256Hex: sha256({ nacimientoFecha: '1990-01-01', municipioCodigo: '76001' }),
        },
      ],
      principal: { userId: 'usr-1', roleCode: 1 },
    });
    expect(tampered.receipts[0]?.status).toBe('RECHAZADA_VALIDACION');
    expect(tampered.receipts[0]?.errorCode).toBe('IDEMPOTENCY_PAYLOAD_MISMATCH');
  });
});
