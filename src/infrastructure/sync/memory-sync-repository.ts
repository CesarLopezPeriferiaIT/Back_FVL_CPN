/**
 * Deterministic in-memory SyncRepositoryPort implementation for unit,
 * Supertest, and property-based testing (and local dev without SQL Server).
 *
 * @author Arquitectura Software FVL
 * @version 1.1.0
 */

import type {
  StoredEntityState,
  StoredSyncOperation,
  SyncEntityType,
  SyncItemReceipt,
  SyncRepositoryPort,
} from '../../domain/sync-types.js';

/** Entities that only exist once an EVENTO_CLINICO created them; value is the rejection code. */
const MANAGED_BY_EVENT: Partial<Record<SyncEntityType, string>> = {
  ALERTA_GESTION: 'ALERTA_INEXISTENTE',
  SIVIGILA: 'SIVIGILA_INEXISTENTE',
};

export const createMemorySyncRepository = (): SyncRepositoryPort & {
  readonly getAuditLog: () => readonly { readonly action: string; readonly entityId: string; readonly userId: string }[];
} => {
  const operations = new Map<string, StoredSyncOperation>();
  const entities = new Map<string, StoredEntityState>();
  const auditLog: { readonly action: string; readonly entityId: string; readonly userId: string }[] = [];
  let rowVersionSeq = 0;

  const nextRowVersionHex = (): string => {
    rowVersionSeq += 1;
    return `0x${rowVersionSeq.toString(16).padStart(16, '0').toUpperCase()}`;
  };

  const entityKey = (type: SyncEntityType, id: string): string => `${type}:${id}`;

  return {
    getAuditLog: () => auditLog,

    findOperation: async (operationId) => operations.get(operationId) ?? null,

    getEntityState: async (entityType, entityId) =>
      entities.get(entityKey(entityType, entityId)) ?? null,

    applyOperationAtomic: async ({ operation, module, userId, serverReceivedAtIso }) => {
      // Igual que SQL Server: solo se gestiona lo que un evento ya creó en el servidor.
      const managed = MANAGED_BY_EVENT[operation.entityType];
      if (managed && !entities.has(entityKey(operation.entityType, operation.entityId))) {
        return {
          operationId: operation.operationId,
          entityId: operation.entityId,
          status: 'RECHAZADA_VALIDACION',
          resultingRowVersionHex: null,
          serverReceivedAtIso,
          errorCode: managed,
        };
      }

      const rv = nextRowVersionHex();
      const previous = entities.get(entityKey(operation.entityType, operation.entityId));
      entities.set(entityKey(operation.entityType, operation.entityId), {
        entityType: operation.entityType,
        entityId: operation.entityId,
        rowVersionHex: rv,
        updatedAtIso: serverReceivedAtIso,
        module,
        payload: { ...(previous?.payload ?? {}), ...operation.payload },
      });

      if (operation.entityType === 'EVENTO_CLINICO') {
        // El evento trae las alertas y obligaciones SIVIGILA que generó en el teléfono.
        for (const [type, key] of [
          ['ALERTA_GESTION', 'alertas'],
          ['SIVIGILA', 'notificaciones'],
        ] as const) {
          const items = operation.payload[key];
          for (const item of Array.isArray(items) ? items : []) {
            const id = typeof item === 'object' && item !== null ? (item as { id?: unknown }).id : null;
            if (typeof id === 'string' && !entities.has(entityKey(type, id))) {
              entities.set(entityKey(type, id), {
                entityType: type,
                entityId: id,
                rowVersionHex: nextRowVersionHex(),
                updatedAtIso: serverReceivedAtIso,
                module,
                payload: item as Readonly<Record<string, unknown>>,
              });
            }
          }
        }
      }

      const receipt: SyncItemReceipt = {
        operationId: operation.operationId,
        entityId: operation.entityId,
        status: 'APLICADA',
        resultingRowVersionHex: rv,
        serverReceivedAtIso,
      };
      operations.set(operation.operationId, {
        operationId: operation.operationId,
        payloadSha256Hex: operation.payloadSha256Hex,
        receipt,
      });
      auditLog.push({ action: `SYNC_${operation.entityType}`, entityId: operation.entityId, userId });
      return receipt;
    },

    recordConflictOperation: async ({ operation, serverSnapshot, serverReceivedAtIso }) => {
      const receipt: SyncItemReceipt = {
        operationId: operation.operationId,
        entityId: operation.entityId,
        status: 'CONFLICTO',
        resultingRowVersionHex: null,
        serverReceivedAtIso,
        conflictServerSnapshot: serverSnapshot,
        errorCode: 'ROWVERSION_MISMATCH',
      };
      operations.set(operation.operationId, {
        operationId: operation.operationId,
        payloadSha256Hex: operation.payloadSha256Hex,
        receipt,
      });
      return receipt;
    },

    listChangesSince: async ({ afterTimestampIso, afterEntityId, limit }) => {
      const sorted = [...entities.values()].sort((a, b) => {
        if (a.updatedAtIso !== b.updatedAtIso) {
          return a.updatedAtIso.localeCompare(b.updatedAtIso);
        }
        return a.entityId.localeCompare(b.entityId);
      });

      const filtered = afterTimestampIso
        ? sorted.filter(
            (item) =>
              item.updatedAtIso > afterTimestampIso ||
              (item.updatedAtIso === afterTimestampIso &&
                afterEntityId !== null &&
                item.entityId > afterEntityId),
          )
        : sorted;

      const slice = filtered.slice(0, limit);
      return { items: slice, hasMore: filtered.length > limit };
    },

    resolveEntityConflictAtomic: async ({
      entityType,
      entityId,
      expectedRowVersionHex,
      resolvedPayload,
      module,
      userId,
      resolvedAtIso,
    }) => {
      const key = entityKey(entityType, entityId);
      const current = entities.get(key);
      if (!current || current.rowVersionHex !== expectedRowVersionHex) {
        return { ok: false, currentSnapshot: current ? current.payload : null };
      }
      const nextRv = nextRowVersionHex();
      entities.set(key, {
        entityType,
        entityId,
        rowVersionHex: nextRv,
        updatedAtIso: resolvedAtIso,
        module,
        payload: resolvedPayload,
      });
      auditLog.push({ action: `RESOLVE_CONFLICT_${entityType}`, entityId, userId });
      return { ok: true, resultingRowVersionHex: nextRv };
    },
  };
};
