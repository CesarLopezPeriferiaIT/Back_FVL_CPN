/**
 * SQL Server 2022 (mssql) adapter for GovernanceRepositoryPort matching
 * BD_CONTROL_PRENATAL.dbo (mat_termino_version, mat_termino_aceptacion,
 * mat_paciente, mat_cpn_sivigila, mat_auditoria).
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { randomUUID } from 'node:crypto';
import sql from 'mssql';

import type {
  ActiveTermsRecord,
  AuditRecord,
  ExportRegistration,
  GovernanceRepositoryPort,
  OnlinePatientRecord,
  SivigilaNotification,
} from '../../application/governance-service.js';

export const createMssqlGovernanceRepository = (
  pool: sql.ConnectionPool,
): GovernanceRepositoryPort => ({
  getActiveTerms: async (): Promise<ActiveTermsRecord | null> => {
    const res = await pool.request().query<{
      readonly id: string;
      readonly version: string;
      readonly vigente_desde: Date;
      readonly documento_uri: string;
      readonly huella: Buffer;
    }>(
      `SELECT TOP 1 id, version, vigente_desde, documento_uri, huella
       FROM dbo.mat_termino_version
       ORDER BY vigente_desde DESC`,
    );
    const row = res.recordset[0];
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      version: row.version,
      vigenteDesde: row.vigente_desde.toISOString(),
      documentoUri: row.documento_uri,
      huellaSha256: row.huella.toString('hex'),
    };
  },

  hasUserAcceptedTerms: async (userId, versionId): Promise<boolean> => {
    const res = await pool
      .request()
      .input('userId', sql.UniqueIdentifier, userId)
      .input('versionId', sql.UniqueIdentifier, versionId)
      .query<{ readonly total: number }>(
        `SELECT COUNT(1) AS total
         FROM dbo.mat_termino_aceptacion
         WHERE usuario_id = @userId AND termino_version_id = @versionId`,
      );
    return (res.recordset[0]?.total ?? 0) > 0;
  },

  recordTermsAcceptance: async ({ userId, versionId, acceptedAtIso }) => {
    await pool
      .request()
      .input('userId', sql.UniqueIdentifier, userId)
      .input('versionId', sql.UniqueIdentifier, versionId)
      .input('acceptedAt', sql.DateTimeOffset(3), new Date(acceptedAtIso))
      .query(
        `IF NOT EXISTS (
           SELECT 1 FROM dbo.mat_termino_aceptacion
           WHERE usuario_id = @userId AND termino_version_id = @versionId
         )
         INSERT INTO dbo.mat_termino_aceptacion (usuario_id, termino_version_id, aceptado_en)
         VALUES (@userId, @versionId, @acceptedAt)`,
      );
  },

  searchPatients: async (query): Promise<readonly OnlinePatientRecord[]> => {
    const like = `%${query.trim()}%`;
    const res = await pool
      .request()
      .input('like', sql.NVarChar(80), like)
      .query<{
        readonly id: string;
        readonly nacimiento_fecha: Date | null;
        readonly municipio_codigo: string | null;
      }>(
        `SELECT TOP 50 id, nacimiento_fecha, municipio_codigo
         FROM dbo.mat_paciente
         WHERE CONVERT(varchar(36), id) LIKE @like
            OR CONVERT(varchar(10), nacimiento_fecha, 23) LIKE @like
            OR ISNULL(municipio_codigo, '') LIKE @like
         ORDER BY creado_en DESC`,
      );

    return res.recordset.map((r) => ({
      id: r.id,
      codigoCorto: `CPN-${r.id.replace(/-/g, '').slice(0, 6).toUpperCase()}`,
      nacimientoFecha: r.nacimiento_fecha ? r.nacimiento_fecha.toISOString().slice(0, 10) : '',
      municipioCodigo: r.municipio_codigo,
      events: [],
    }));
  },

  getPatientWithEvents: async (patientId): Promise<OnlinePatientRecord | null> => {
    const res = await pool
      .request()
      .input('id', sql.UniqueIdentifier, patientId)
      .query<{
        readonly id: string;
        readonly nacimiento_fecha: Date | null;
        readonly municipio_codigo: string | null;
      }>(
        `SELECT id, nacimiento_fecha, municipio_codigo
         FROM dbo.mat_paciente WHERE id = @id`,
      );
    const row = res.recordset[0];
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      codigoCorto: `CPN-${row.id.replace(/-/g, '').slice(0, 6).toUpperCase()}`,
      nacimientoFecha: row.nacimiento_fecha ? row.nacimiento_fecha.toISOString().slice(0, 10) : '',
      municipioCodigo: row.municipio_codigo,
      events: [],
    };
  },

  recordExport: async (record): Promise<ExportRegistration> => record,

  listAuditEntries: async (limit): Promise<readonly AuditRecord[]> => {
    const res = await pool
      .request()
      .input('limit', sql.Int, limit)
      .query<{
        readonly id: string | number;
        readonly usuario_id: string | null;
        readonly accion: string;
        readonly objeto_tipo: string;
        readonly objeto_id: string | null;
        readonly ocurrido_en: Date;
        readonly exito: boolean;
      }>(
        `SELECT TOP (@limit) id, usuario_id, accion, objeto_tipo, objeto_id, ocurrido_en, exito
         FROM dbo.mat_auditoria
         WHERE app = 'CPN'
         ORDER BY ocurrido_en DESC`,
      );
    return res.recordset.map((r) => ({
      id: String(r.id),
      userId: r.usuario_id ?? '',
      action: r.accion,
      targetType: r.objeto_tipo,
      targetId: r.objeto_id ?? '',
      occurredAtIso: r.ocurrido_en.toISOString(),
      success: Boolean(r.exito),
    }));
  },

  appendAuditEntry: async (entry) => {
    await pool
      .request()
      .input('usuarioId', sql.UniqueIdentifier, entry.userId || null)
      .input('ocurridoEn', sql.DateTimeOffset(3), new Date(entry.occurredAtIso))
      .input('accion', sql.VarChar(40), entry.action.slice(0, 40))
      .input('objetoTipo', sql.VarChar(40), entry.targetType.slice(0, 40))
      .input('objetoId', sql.UniqueIdentifier, entry.targetId || randomUUID())
      .input('exito', sql.Bit, entry.success ? 1 : 0)
      .query(
        `INSERT INTO dbo.mat_auditoria
          (app, usuario_id, ocurrido_en, accion, objeto_tipo, objeto_id, exito)
         VALUES ('CPN', @usuarioId, @ocurridoEn, @accion, @objetoTipo, @objetoId, @exito)`,
      );
  },

  updateSivigilaStatus: async ({
    sivigilaId,
    status,
    note,
    updatedAtIso,
  }): Promise<SivigilaNotification | null> => {
    const res = await pool
      .request()
      .input('eventoId', sql.UniqueIdentifier, sivigilaId)
      .input('estado', sql.VarChar(40), status)
      .input('nota', sql.NVarChar(350), note)
      .query<{ readonly evento_id: string; readonly condicion: string }>(
        `UPDATE dbo.mat_cpn_sivigila
         SET estado = @estado, nota = @nota
         OUTPUT inserted.evento_id, inserted.condicion
         WHERE evento_id = @eventoId`,
      );
    const row = res.recordset[0];
    if (!row) {
      return null;
    }
    return {
      id: row.evento_id,
      visitId: '',
      condition: row.condicion,
      status,
      note,
      updatedAtIso,
    };
  },
});
