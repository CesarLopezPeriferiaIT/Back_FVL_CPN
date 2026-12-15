/**
 * Application use cases for idempotent mobile-to-server batch sync, RBAC-scoped
 * delta pull, and explicit optimistic-concurrency conflict resolution.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { decodeSyncCursor, encodeSyncCursor } from '../domain/cursor.js';
import { createDomainError } from '../domain/errors.js';
import type { AuthenticatedPrincipal } from '../domain/ports.js';
import {
  hasModulePermission,
  isSensitiveModule,
  type CpnModule,
} from '../domain/rbac-policy.js';
import type {
  PullChangeItem,
  SyncEntityType,
  SyncItemReceipt,
  SyncOperationInput,
  SyncRepositoryPort,
} from '../domain/sync-types.js';

const MAX_BATCH_SIZE = 25;
const MUTABLE_ENTITIES: ReadonlySet<SyncEntityType> = new Set([
  'PACIENTE',
  'GESTACION',
  'EPISODIO',
  'VISITA',
  'ALERTA_GESTION',
]);

const SCREEN_MODULE_MAP: Readonly<Record<string, CpnModule>> = {
  P08: 'TAMIZAJE_VIH',
  P14: 'INFEC_DIRIGIDA',
  P15: 'INFEC_DIRIGIDA',
  P16: 'INFEC_DIRIGIDA',
  P17: 'HTA_PREVENCION',
  P19: 'ECOGRAFIAS',
};

const resolveOperationModule = (op: SyncOperationInput): CpnModule => {
  if (op.entityType === 'EVENTO_CLINICO') {
    const screen = typeof op.payload.pantalla === 'string' ? op.payload.pantalla : '';
    return SCREEN_MODULE_MAP[screen] ?? 'INGRESO_RIESGO';
  }
  switch (op.entityType) {
    case 'PACIENTE':
    case 'GESTACION':
    case 'EPISODIO':
      return 'PACIENTE_EPISODIO';
    case 'VISITA':
    case 'ESTADO_VISITA':
      return 'INGRESO_RIESGO';
    case 'ALERTA_GESTION':
    case 'DESENLACE':
      return 'BIENESTAR_PARTO_CIERRE';
    case 'SIVIGILA':
    case 'TERMINO_ACEPTACION':
      return 'INGRESO_RIESGO';
  }
};

export const createSyncService = (deps: {
  readonly repository: SyncRepositoryPort;
  readonly nowIso: () => string;
}) => ({
  pushBatch: async (input: {
    readonly batchId: string;
    readonly installationId: string;
    readonly operations: readonly SyncOperationInput[];
    readonly principal: AuthenticatedPrincipal;
  }): Promise<{ readonly batchId: string; readonly receipts: readonly SyncItemReceipt[] }> => {
    if (input.operations.length > MAX_BATCH_SIZE) {
      throw createDomainError(
        400,
        'VALIDATION_ERROR',
        `El lote excede el maximo permitido de ${MAX_BATCH_SIZE} operaciones.`,
      );
    }

    // Ordenamos topológicamente por syncOrder preservando el orden relativo original.
    const ordered = [...input.operations].sort((a, b) => a.syncOrder - b.syncOrder);
    const receipts: SyncItemReceipt[] = [];

    for (const op of ordered) {
      const now = deps.nowIso();
      const module = resolveOperationModule(op);

      if (!hasModulePermission(input.principal.roleCode, module, 'CREATE')) {
        receipts.push({
          operationId: op.operationId,
          entityId: op.entityId,
          status: 'RECHAZADA_VALIDACION',
          resultingRowVersionHex: null,
          serverReceivedAtIso: now,
          errorCode: 'FORBIDDEN_MODULE',
        });
        continue;
      }

      const existingOp = await deps.repository.findOperation(op.operationId);
      if (existingOp) {
        if (existingOp.payloadSha256Hex === op.payloadSha256Hex) {
          receipts.push({
            ...existingOp.receipt,
            status: 'DUPLICADA_IDEMPOTENTE',
          });
        } else {
          receipts.push({
            operationId: op.operationId,
            entityId: op.entityId,
            status: 'RECHAZADA_VALIDACION',
            resultingRowVersionHex: null,
            serverReceivedAtIso: now,
            errorCode: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
          });
        }
        continue;
      }

      if (MUTABLE_ENTITIES.has(op.entityType)) {
        const current = await deps.repository.getEntityState(op.entityType, op.entityId);
        if (
          current &&
          op.baseRowVersionHex !== null &&
          current.rowVersionHex !== op.baseRowVersionHex
        ) {
          const conflictReceipt = await deps.repository.recordConflictOperation({
            operation: op,
            serverSnapshot: {
              ...current.payload,
              rowVersionHex: current.rowVersionHex,
            },
            userId: input.principal.userId,
            serverReceivedAtIso: now,
          });
          receipts.push(conflictReceipt);
          continue;
        }
      }

      const applied = await deps.repository.applyOperationAtomic({
        operation: op,
        module,
        userId: input.principal.userId,
        serverReceivedAtIso: now,
      });
      receipts.push(applied);
    }

    return { batchId: input.batchId, receipts };
  },

  pullChanges: async (input: {
    readonly cursor?: string;
    readonly limit?: number;
    readonly principal: AuthenticatedPrincipal;
  }): Promise<{
    readonly items: readonly PullChangeItem[];
    readonly nextCursor: string | null;
    readonly hasMore: boolean;
  }> => {
    const parsedCursor = input.cursor ? decodeSyncCursor(input.cursor) : null;
    if (input.cursor && !parsedCursor) {
      throw createDomainError(400, 'VALIDATION_ERROR', 'Cursor de sincronizacion invalido.');
    }
    const clampedLimit = Math.min(Math.max(input.limit ?? 100, 1), 200);
    const { items: rawItems, hasMore } = await deps.repository.listChangesSince({
      afterTimestampIso: parsedCursor?.timestampIso ?? null,
      afterEntityId: parsedCursor?.lastId ?? null,
      limit: clampedLimit,
    });

    const items: PullChangeItem[] = rawItems.map((item) => {
      const sensitive = isSensitiveModule(item.module);
      const allowed = hasModulePermission(input.principal.roleCode, item.module, 'READ');
      if (sensitive && !allowed) {
        return {
          entityType: item.entityType,
          entityId: item.entityId,
          rowVersionHex: item.rowVersionHex,
          updatedAtIso: item.updatedAtIso,
          module: item.module,
          payload: { redacted: true },
          masked: true,
        };
      }
      return {
        ...item,
        masked: false,
      };
    });

    const last = rawItems[rawItems.length - 1];
    const nextCursor = last
      ? encodeSyncCursor({ timestampIso: last.updatedAtIso, lastId: last.entityId })
      : input.cursor ?? null;

    return { items, nextCursor, hasMore };
  },

  resolveConflict: async (input: {
    readonly operationId: string;
    readonly entityType: SyncEntityType;
    readonly entityId: string;
    readonly expectedRowVersionHex: string;
    readonly resolvedPayload: Readonly<Record<string, unknown>>;
    readonly principal: AuthenticatedPrincipal;
  }): Promise<{ readonly status: 'APLICADA'; readonly resultingRowVersionHex: string }> => {
    const module = resolveOperationModule({
      operationId: input.operationId,
      syncOrder: 2,
      entityType: input.entityType,
      entityId: input.entityId,
      baseRowVersionHex: input.expectedRowVersionHex,
      payloadSha256Hex: '',
      payload: input.resolvedPayload,
    });
    if (!hasModulePermission(input.principal.roleCode, module, 'CREATE')) {
      throw createDomainError(403, 'FORBIDDEN', 'Permiso insuficiente para conciliar conflicto.');
    }

    const result = await deps.repository.resolveEntityConflictAtomic({
      operationId: input.operationId,
      entityType: input.entityType,
      entityId: input.entityId,
      expectedRowVersionHex: input.expectedRowVersionHex,
      resolvedPayload: input.resolvedPayload,
      module,
      userId: input.principal.userId,
      resolvedAtIso: deps.nowIso(),
    });

    if (!result.ok) {
      throw createDomainError(
        409,
        'CONFLICT',
        'La version base del servidor cambio nuevamente. Recargue el snapshot antes de conciliar.',
        { conflictServerSnapshot: result.currentSnapshot },
      );
    }

    return { status: 'APLICADA', resultingRowVersionHex: result.resultingRowVersionHex };
  },
});

export type SyncService = ReturnType<typeof createSyncService>;
