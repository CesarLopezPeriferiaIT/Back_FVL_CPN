/**
 * Application service for versioned Terms & Conditions, online pseudonymized
 * patient search/history with RBAC masking, export registration, SIVIGILA
 * status updates, and append-only audit logging backed by GovernanceRepositoryPort.
 *
 * @author Arquitectura Software FVL
 * @version 1.1.0
 */

import { randomUUID } from 'node:crypto';

import { createDomainError } from '../domain/errors.js';
import type { AuthenticatedPrincipal } from '../domain/ports.js';
import {
  hasModulePermission,
  isSensitiveModule,
  type CpnModule,
} from '../domain/rbac-policy.js';

export type ActiveTermsRecord = {
  readonly id: string;
  readonly version: string;
  readonly vigenteDesde: string;
  readonly documentoUri: string;
  readonly huellaSha256: string;
};

export type OnlinePatientRecord = {
  readonly id: string;
  readonly codigoCorto: string;
  readonly nacimientoFecha: string;
  readonly municipioCodigo: string | null;
  readonly events: readonly {
    readonly eventId: string;
    readonly module: CpnModule;
    readonly screenId: string;
    readonly summary: string;
    readonly occurredAtIso: string;
  }[];
};

export type AuditRecord = {
  readonly id: string;
  readonly userId: string;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string;
  readonly occurredAtIso: string;
  readonly success: boolean;
};

export type SivigilaNotification = {
  readonly id: string;
  readonly visitId: string;
  readonly condition: string;
  readonly status: 'PENDIENTE' | 'NOTIFICADA' | 'DESCARTADA';
  readonly note: string | null;
  readonly updatedAtIso: string;
};

export type ExportRegistration = {
  readonly id: string;
  readonly visitId: string;
  readonly documentType: 'TARJETA_ALARMAS' | 'RESUMEN_REMISION';
  readonly sha256Hex: string;
  readonly userId: string;
  readonly registeredAtIso: string;
};

export type GovernanceRepositoryPort = {
  readonly getActiveTerms: () => Promise<ActiveTermsRecord | null>;
  readonly hasUserAcceptedTerms: (userId: string, versionId: string) => Promise<boolean>;
  readonly recordTermsAcceptance: (input: {
    readonly userId: string;
    readonly versionId: string;
    readonly acceptedAtIso: string;
  }) => Promise<void>;
  readonly searchPatients: (query: string) => Promise<readonly OnlinePatientRecord[]>;
  readonly getPatientWithEvents: (patientId: string) => Promise<OnlinePatientRecord | null>;
  readonly recordExport: (record: ExportRegistration) => Promise<ExportRegistration>;
  readonly listAuditEntries: (limit: number) => Promise<readonly AuditRecord[]>;
  readonly appendAuditEntry: (entry: AuditRecord) => Promise<void>;
  readonly updateSivigilaStatus: (input: {
    readonly sivigilaId: string;
    readonly status: 'NOTIFICADA' | 'DESCARTADA';
    readonly note: string | null;
    readonly updatedAtIso: string;
  }) => Promise<SivigilaNotification | null>;
};

export const createMemoryGovernanceRepository = (seed?: {
  readonly seedPatients?: readonly OnlinePatientRecord[];
  readonly seedSivigila?: readonly SivigilaNotification[];
}): GovernanceRepositoryPort => {
  const activeTerms: ActiveTermsRecord = {
    id: 'tyc-cpn-v1.0.0',
    version: '1.0.0',
    vigenteDesde: '2026-01-01T00:00:00.000Z',
    documentoUri: 'https://fvl.org.co/cpn/terminos/v1.0.0',
    huellaSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  };
  const acceptedTerms = new Set<string>();
  const patients = new Map<string, OnlinePatientRecord>();
  for (const p of seed?.seedPatients ?? []) {
    patients.set(p.id, p);
  }
  const sivigila = new Map<string, SivigilaNotification>();
  for (const s of seed?.seedSivigila ?? []) {
    sivigila.set(s.id, s);
  }
  const auditEntries: AuditRecord[] = [];

  return {
    getActiveTerms: async () => activeTerms,
    hasUserAcceptedTerms: async (userId, versionId) => acceptedTerms.has(`${userId}:${versionId}`),
    recordTermsAcceptance: async ({ userId, versionId }) => {
      acceptedTerms.add(`${userId}:${versionId}`);
    },
    searchPatients: async (query) => {
      const q = query.trim().toUpperCase();
      return [...patients.values()].filter(
        (p) =>
          !q ||
          p.codigoCorto.toUpperCase().includes(q) ||
          p.nacimientoFecha.includes(query.trim()) ||
          (p.municipioCodigo ?? '').includes(query.trim()),
      );
    },
    getPatientWithEvents: async (patientId) => patients.get(patientId) ?? null,
    recordExport: async (record) => record,
    listAuditEntries: async (limit) => auditEntries.slice(0, limit),
    appendAuditEntry: async (entry) => {
      auditEntries.push(entry);
    },
    updateSivigilaStatus: async ({ sivigilaId, status, note, updatedAtIso }) => {
      const existing = sivigila.get(sivigilaId);
      if (!existing) {
        return null;
      }
      const updated: SivigilaNotification = { ...existing, status, note, updatedAtIso };
      sivigila.set(sivigilaId, updated);
      return updated;
    },
  };
};

export const createGovernanceService = (deps: {
  readonly nowIso: () => string;
  readonly repository?: GovernanceRepositoryPort;
  readonly seedPatients?: readonly OnlinePatientRecord[];
  readonly seedSivigila?: readonly SivigilaNotification[];
}) => {
  const repo =
    deps.repository ??
    createMemoryGovernanceRepository({
      ...(deps.seedPatients ? { seedPatients: deps.seedPatients } : {}),
      ...(deps.seedSivigila ? { seedSivigila: deps.seedSivigila } : {}),
    });

  const appendAudit = async (entry: Omit<AuditRecord, 'id' | 'occurredAtIso'>): Promise<void> => {
    await repo.appendAuditEntry({
      id: randomUUID(),
      occurredAtIso: deps.nowIso(),
      ...entry,
    });
  };

  return {
    getActiveTerms: async (principal: AuthenticatedPrincipal) => {
      const active = await repo.getActiveTerms();
      if (!active) {
        throw createDomainError(404, 'NOT_FOUND', 'No existe una version activa de terminos.');
      }
      const acceptedByUser = await repo.hasUserAcceptedTerms(principal.userId, active.id);
      return { ...active, acceptedByUser };
    },

    acceptTerms: async (versionId: string, principal: AuthenticatedPrincipal) => {
      const active = await repo.getActiveTerms();
      if (!active || versionId !== active.id) {
        throw createDomainError(404, 'NOT_FOUND', 'Version de terminos no encontrada.');
      }
      const alreadyAccepted = await repo.hasUserAcceptedTerms(principal.userId, versionId);
      const now = deps.nowIso();
      if (!alreadyAccepted) {
        await repo.recordTermsAcceptance({
          userId: principal.userId,
          versionId,
          acceptedAtIso: now,
        });
        await appendAudit({
          userId: principal.userId,
          action: 'ACCEPT_TERMS',
          targetType: 'mat_termino_version',
          targetId: versionId,
          success: true,
        });
      }
      return {
        versionId,
        acceptedAtIso: now,
        idempotentReplay: alreadyAccepted,
      };
    },

    searchPatients: async (query: string, principal: AuthenticatedPrincipal) => {
      if (!hasModulePermission(principal.roleCode, 'PACIENTE_EPISODIO', 'READ')) {
        throw createDomainError(403, 'FORBIDDEN', 'Permiso insuficiente.');
      }
      const rows = await repo.searchPatients(query);
      return rows.map((p) => ({
        id: p.id,
        codigoCorto: p.codigoCorto,
        nacimientoFecha: p.nacimientoFecha,
        municipioCodigo: p.municipioCodigo,
      }));
    },

    getClinicalHistory: async (patientId: string, principal: AuthenticatedPrincipal) => {
      if (!hasModulePermission(principal.roleCode, 'PACIENTE_EPISODIO', 'READ')) {
        throw createDomainError(403, 'FORBIDDEN', 'Permiso insuficiente.');
      }
      const patient = await repo.getPatientWithEvents(patientId);
      if (!patient) {
        throw createDomainError(404, 'NOT_FOUND', 'Gestante no encontrada.');
      }

      let maskedSensitiveCount = 0;
      let accessedSensitive = false;
      const events = patient.events.map((ev) => {
        const sensitive = isSensitiveModule(ev.module);
        const allowed = hasModulePermission(principal.roleCode, ev.module, 'READ');
        if (sensitive && !allowed) {
          maskedSensitiveCount += 1;
          return {
            eventId: ev.eventId,
            module: ev.module,
            screenId: ev.screenId,
            summary: 'Registro clinico confidencial (restringido por RBAC)',
            occurredAtIso: ev.occurredAtIso,
            masked: true,
          };
        }
        if (sensitive && allowed) {
          accessedSensitive = true;
        }
        return { ...ev, masked: false };
      });

      if (accessedSensitive) {
        await appendAudit({
          userId: principal.userId,
          action: 'READ_SENSITIVE_HISTORY',
          targetType: 'mat_paciente',
          targetId: patientId,
          success: true,
        });
      }

      return {
        patient: {
          id: patient.id,
          codigoCorto: patient.codigoCorto,
          nacimientoFecha: patient.nacimientoFecha,
          municipioCodigo: patient.municipioCodigo,
        },
        maskedSensitiveCount,
        events,
      };
    },

    registerExport: async (
      input: {
        readonly visitId: string;
        readonly documentType: 'TARJETA_ALARMAS' | 'RESUMEN_REMISION';
        readonly sha256Hex: string;
      },
      principal: AuthenticatedPrincipal,
    ): Promise<ExportRegistration> => {
      if (!hasModulePermission(principal.roleCode, 'AUDITORIA_PARAMETROS', 'REFER_EXPORT')) {
        throw createDomainError(403, 'FORBIDDEN', 'Permiso insuficiente para registrar exportacion.');
      }
      const record = await repo.recordExport({
        id: randomUUID(),
        visitId: input.visitId,
        documentType: input.documentType,
        sha256Hex: input.sha256Hex,
        userId: principal.userId,
        registeredAtIso: deps.nowIso(),
      });
      await appendAudit({
        userId: principal.userId,
        action: `REGISTER_EXPORT_${input.documentType}`,
        targetType: 'mat_cpn_exportacion',
        targetId: record.id,
        success: true,
      });
      return record;
    },

    listAuditEntries: async (principal: AuthenticatedPrincipal): Promise<readonly AuditRecord[]> => {
      if (!hasModulePermission(principal.roleCode, 'AUDITORIA_PARAMETROS', 'READ')) {
        throw createDomainError(403, 'FORBIDDEN', 'Permiso insuficiente para consultar auditoria.');
      }
      return repo.listAuditEntries(100);
    },

    updateSivigilaStatus: async (
      input: {
        readonly sivigilaId: string;
        readonly status: 'NOTIFICADA' | 'DESCARTADA';
        readonly note: string | null;
      },
      principal: AuthenticatedPrincipal,
    ): Promise<SivigilaNotification> => {
      if (!hasModulePermission(principal.roleCode, 'AUDITORIA_PARAMETROS', 'READ')) {
        throw createDomainError(403, 'FORBIDDEN', 'Permiso insuficiente para gestionar SIVIGILA.');
      }
      const updated = await repo.updateSivigilaStatus({
        sivigilaId: input.sivigilaId,
        status: input.status,
        note: input.note,
        updatedAtIso: deps.nowIso(),
      });
      if (!updated) {
        throw createDomainError(404, 'NOT_FOUND', 'Notificacion SIVIGILA no encontrada.');
      }
      await appendAudit({
        userId: principal.userId,
        action: `UPDATE_SIVIGILA_${input.status}`,
        targetType: 'mat_cpn_sivigila',
        targetId: input.sivigilaId,
        success: true,
      });
      return updated;
    },
  };
};

export type GovernanceService = ReturnType<typeof createGovernanceService>;
