/**
 * Domain types and repository port for idempotent offline synchronization,
 * optimistic ROWVERSION conflict detection, and RBAC-filtered delta pull.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import type { CpnModule } from './rbac-policy.js';

export type SyncEntityType =
  | 'PACIENTE'
  | 'GESTACION'
  | 'EPISODIO'
  | 'VISITA'
  | 'ESTADO_VISITA'
  | 'EVENTO_CLINICO'
  | 'ALERTA_GESTION'
  | 'DESENLACE'
  | 'SIVIGILA'
  | 'TERMINO_ACEPTACION';

export type SyncOperationInput = {
  readonly operationId: string;
  readonly syncOrder: 1 | 2 | 3 | 4 | 5;
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly visitId?: string | null;
  readonly baseRowVersionHex: string | null;
  readonly payloadSha256Hex: string;
  readonly payload: Readonly<Record<string, unknown>>;
};

export type SyncItemReceipt = {
  readonly operationId: string;
  readonly entityId: string;
  readonly status:
    | 'APLICADA'
    | 'DUPLICADA_IDEMPOTENTE'
    | 'CONFLICTO'
    | 'RECHAZADA_VALIDACION';
  readonly resultingRowVersionHex: string | null;
  readonly serverReceivedAtIso: string;
  readonly conflictServerSnapshot?: Readonly<Record<string, unknown>>;
  readonly errorCode?: string;
};

export type StoredSyncOperation = {
  readonly operationId: string;
  readonly payloadSha256Hex: string;
  readonly receipt: SyncItemReceipt;
};

export type StoredEntityState = {
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly rowVersionHex: string;
  readonly updatedAtIso: string;
  readonly module: CpnModule;
  readonly payload: Readonly<Record<string, unknown>>;
};

export type PullChangeItem = {
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly rowVersionHex: string;
  readonly updatedAtIso: string;
  readonly module: CpnModule;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly masked: boolean;
};

export type SyncRepositoryPort = {
  readonly findOperation: (operationId: string) => Promise<StoredSyncOperation | null>;
  readonly getEntityState: (
    entityType: SyncEntityType,
    entityId: string,
  ) => Promise<StoredEntityState | null>;
  readonly applyOperationAtomic: (input: {
    readonly operation: SyncOperationInput;
    readonly module: CpnModule;
    readonly userId: string;
    readonly serverReceivedAtIso: string;
  }) => Promise<SyncItemReceipt>;
  readonly recordConflictOperation: (input: {
    readonly operation: SyncOperationInput;
    readonly serverSnapshot: Readonly<Record<string, unknown>>;
    /** Authenticated principal that sent the operation (FK dbo.usuario). */
    readonly userId: string;
    readonly serverReceivedAtIso: string;
  }) => Promise<SyncItemReceipt>;
  readonly listChangesSince: (input: {
    readonly afterTimestampIso: string | null;
    readonly afterEntityId: string | null;
    readonly limit: number;
  }) => Promise<{ readonly items: readonly StoredEntityState[]; readonly hasMore: boolean }>;
  readonly resolveEntityConflictAtomic: (input: {
    readonly operationId: string;
    readonly entityType: SyncEntityType;
    readonly entityId: string;
    readonly expectedRowVersionHex: string;
    readonly resolvedPayload: Readonly<Record<string, unknown>>;
    readonly module: CpnModule;
    readonly userId: string;
    readonly resolvedAtIso: string;
  }) => Promise<
    | { readonly ok: true; readonly resultingRowVersionHex: string }
    | { readonly ok: false; readonly currentSnapshot: Readonly<Record<string, unknown>> | null }
  >;
};
