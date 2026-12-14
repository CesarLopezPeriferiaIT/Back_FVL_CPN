/**
 * Full SQL Server 2022 (mssql) adapter for SyncRepositoryPort matching the exact
 * BD_CONTROL_PRENATAL.dbo schema: each operation is written into its clinical
 * table (mssql-sync-materializer), then traced in dbo.mat_sync_operacion and the
 * append-only dbo.mat_auditoria, all in one transaction.
 *
 * @author Arquitectura Software FVL
 * @version 1.2.0
 */

import sql from 'mssql';

import type { CpnModule } from '../../domain/rbac-policy.js';
import { createMssqlSyncMaterializer, rejectionCodeOf } from './mssql-sync-materializer.js';
import type {
  StoredEntityState,
  StoredSyncOperation,
  SyncEntityType,
  SyncItemReceipt,
  SyncRepositoryPort,
} from '../../domain/sync-types.js';

const hexToBuffer = (hex: string): Buffer =>
  Buffer.from(hex.replace(/^0x/i, ''), 'hex');

const bufferToRowVersionHex = (buf: Buffer | null | undefined): string | null =>
  buf ? `0x${buf.toString('hex').toUpperCase()}` : null;

const DEFAULT_INSTALLATION_ID = '00000000-0000-4000-8000-000000000000';

export const createMssqlSyncRepository = (pool: sql.ConnectionPool): SyncRepositoryPort => ({
  findOperation: async (operationId): Promise<StoredSyncOperation | null> => {
    const result = await pool
      .request()
      .input('operationId', sql.UniqueIdentifier, operationId)
      .query<{
        readonly id: string;
        readonly objeto_id: string;
        readonly huella: Buffer;
        readonly version_resultado: Buffer | null;
        readonly estado: 'APLICADA' | 'CONFLICTO';
        readonly recibido_en: Date;
      }>(
        `SELECT id, objeto_id, huella, version_resultado, estado, recibido_en
         FROM dbo.mat_sync_operacion
         WHERE id = @operationId`,
      );
    const row = result.recordset[0];
    if (!row) {
      return null;
    }
    return {
      operationId: row.id,
      payloadSha256Hex: row.huella.toString('hex'),
      receipt: {
        operationId: row.id,
        entityId: row.objeto_id,
        status: row.estado,
        resultingRowVersionHex: bufferToRowVersionHex(row.version_resultado),
        serverReceivedAtIso: row.recibido_en.toISOString(),
      },
    };
  },

  getEntityState: async (entityType, entityId): Promise<StoredEntityState | null> => {
    if (entityType === 'VISITA' || entityType === 'ALERTA_GESTION') {
      const table = entityType === 'VISITA' ? 'dbo.mat_visita' : 'dbo.mat_alerta';
      const state = await pool
        .request()
        .input('id', sql.UniqueIdentifier, entityId)
        .query<{ readonly id: string; readonly version_fila: Buffer }>(
          `SELECT id, version_fila FROM ${table} WHERE id = @id`,
        );
      const found = state.recordset[0];
      return found
        ? {
            entityType,
            entityId: found.id,
            rowVersionHex: bufferToRowVersionHex(found.version_fila) ?? '0x0000000000000000',
            updatedAtIso: new Date(0).toISOString(),
            module: entityType === 'VISITA' ? 'INGRESO_RIESGO' : 'BIENESTAR_PARTO_CIERRE',
            payload: {},
          }
        : null;
    }
    if (entityType !== 'PACIENTE') {
      return null;
    }
    const result = await pool
      .request()
      .input('id', sql.UniqueIdentifier, entityId)
      .query<{
        readonly id: string;
        readonly nacimiento_fecha: Date | null;
        readonly municipio_codigo: string | null;
        readonly creado_en: Date;
        readonly version_fila: Buffer;
      }>(
        `SELECT id, nacimiento_fecha, municipio_codigo, creado_en, version_fila
         FROM dbo.mat_paciente
         WHERE id = @id`,
      );
    const row = result.recordset[0];
    if (!row) {
      return null;
    }
    return {
      entityType: 'PACIENTE',
      entityId: row.id,
      rowVersionHex: bufferToRowVersionHex(row.version_fila) ?? '0x0000000000000000',
      updatedAtIso: row.creado_en.toISOString(),
      module: 'PACIENTE_EPISODIO',
      payload: {
        nacimientoFecha: row.nacimiento_fecha
          ? row.nacimiento_fecha.toISOString().slice(0, 10)
          : null,
        municipioCodigo: row.municipio_codigo,
      },
    };
  },

  applyOperationAtomic: async ({ operation, userId, serverReceivedAtIso }) => {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      let resultingRv: Buffer;
      try {
        resultingRv = await createMssqlSyncMaterializer(tx).apply(
          operation,
          userId,
          serverReceivedAtIso,
        );
      } catch (error) {
        const code = rejectionCodeOf(error);
        if (!code) {
          throw error;
        }
        // No se puede escribir nunca (referencia inexistente, dato faltante): se rechaza sin reintento.
        await tx.rollback();
        return {
          operationId: operation.operationId,
          entityId: operation.entityId,
          status: 'RECHAZADA_VALIDACION',
          resultingRowVersionHex: null,
          serverReceivedAtIso,
          errorCode: code,
        };
      }

      const huellaBuf = hexToBuffer(operation.payloadSha256Hex);
      const baseRvBuf = operation.baseRowVersionHex ? hexToBuffer(operation.baseRowVersionHex) : null;

      await new sql.Request(tx)
        .input('id', sql.UniqueIdentifier, operation.operationId)
        .input('instalacionId', sql.UniqueIdentifier, DEFAULT_INSTALLATION_ID)
        .input('usuarioId', sql.UniqueIdentifier, userId)
        .input('visitaId', sql.UniqueIdentifier, operation.visitId ?? null)
        .input('objetoId', sql.UniqueIdentifier, operation.entityId)
        .input('tipoObjeto', sql.VarChar(40), operation.entityType)
        .input('huella', sql.Binary, huellaBuf)
        .input('versionBase', sql.Binary, baseRvBuf)
        .input('versionResultado', sql.Binary, resultingRv)
        .input('estado', sql.VarChar(40), 'APLICADA')
        .query(
          `INSERT INTO dbo.mat_sync_operacion
            (id, instalacion_id, usuario_id, app, visita_id, objeto_id, tipo_objeto,
             huella, version_base, version_resultado, estado)
           VALUES
            (@id, @instalacionId, @usuarioId, 'CPN', @visitaId, @objetoId, @tipoObjeto,
             @huella, @versionBase, @versionResultado, @estado)`,
        );

      await new sql.Request(tx)
        .input('usuarioId', sql.UniqueIdentifier, userId)
        .input('visitaId', sql.UniqueIdentifier, operation.visitId ?? null)
        .input('ocurridoEn', sql.DateTimeOffset(3), new Date(serverReceivedAtIso))
        .input('accion', sql.VarChar(40), `SYNC_${operation.entityType}`.slice(0, 40))
        .input('objetoTipo', sql.VarChar(40), operation.entityType)
        .input('objetoId', sql.UniqueIdentifier, operation.entityId)
        .query(
          `INSERT INTO dbo.mat_auditoria
            (app, usuario_id, visita_id, ocurrido_en, accion, objeto_tipo, objeto_id, exito)
           VALUES
            ('CPN', @usuarioId, @visitaId, @ocurridoEn, @accion, @objetoTipo, @objetoId, 1)`,
        );

      await tx.commit();
      return {
        operationId: operation.operationId,
        entityId: operation.entityId,
        status: 'APLICADA',
        resultingRowVersionHex: bufferToRowVersionHex(resultingRv),
        serverReceivedAtIso,
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  },

  recordConflictOperation: async ({ operation, serverSnapshot, serverReceivedAtIso }) => {
    const huellaBuf = hexToBuffer(operation.payloadSha256Hex);
    const baseRvBuf = operation.baseRowVersionHex ? hexToBuffer(operation.baseRowVersionHex) : null;
    await pool
      .request()
      .input('id', sql.UniqueIdentifier, operation.operationId)
      .input('instalacionId', sql.UniqueIdentifier, DEFAULT_INSTALLATION_ID)
      .input('usuarioId', sql.UniqueIdentifier, DEFAULT_INSTALLATION_ID)
      .input('visitaId', sql.UniqueIdentifier, operation.visitId ?? null)
      .input('objetoId', sql.UniqueIdentifier, operation.entityId)
      .input('tipoObjeto', sql.VarChar(40), operation.entityType)
      .input('huella', sql.Binary, huellaBuf)
      .input('versionBase', sql.Binary, baseRvBuf)
      .query(
        `INSERT INTO dbo.mat_sync_operacion
          (id, instalacion_id, usuario_id, app, visita_id, objeto_id, tipo_objeto,
           huella, version_base, estado)
         VALUES
          (@id, @instalacionId, @usuarioId, 'CPN', @visitaId, @objetoId, @tipoObjeto,
           @huella, @versionBase, 'CONFLICTO')`,
      );
    return {
      operationId: operation.operationId,
      entityId: operation.entityId,
      status: 'CONFLICTO',
      resultingRowVersionHex: null,
      serverReceivedAtIso,
      conflictServerSnapshot: serverSnapshot,
      errorCode: 'ROWVERSION_MISMATCH',
    };
  },

  listChangesSince: async ({ afterTimestampIso, afterEntityId, limit }) => {
    const req = pool
      .request()
      .input('limitPlusOne', sql.Int, limit + 1)
      .input('afterTs', sql.DateTime2(3), afterTimestampIso ? new Date(afterTimestampIso) : null)
      .input('afterId', sql.UniqueIdentifier, afterEntityId);

    const result = await req.query<{
      readonly tipo_objeto: SyncEntityType;
      readonly objeto_id: string;
      readonly version_resultado: Buffer | null;
      readonly recibido_en: Date;
    }>(
      `SELECT TOP (@limitPlusOne) tipo_objeto, objeto_id, version_resultado, recibido_en
       FROM dbo.mat_sync_operacion
       WHERE app = 'CPN' AND estado = 'APLICADA'
         AND (@afterTs IS NULL OR recibido_en > @afterTs OR (recibido_en = @afterTs AND objeto_id > @afterId))
       ORDER BY recibido_en ASC, objeto_id ASC`,
    );

    const hasMore = result.recordset.length > limit;
    const rows = hasMore ? result.recordset.slice(0, limit) : result.recordset;
    const items: StoredEntityState[] = rows.map((row) => ({
      entityType: row.tipo_objeto,
      entityId: row.objeto_id,
      rowVersionHex: bufferToRowVersionHex(row.version_resultado) ?? '0x0000000000000000',
      updatedAtIso: row.recibido_en.toISOString(),
      module: (row.tipo_objeto === 'PACIENTE' ? 'PACIENTE_EPISODIO' : 'INGRESO_RIESGO') as CpnModule,
      payload: {},
    }));
    return { items, hasMore };
  },

  resolveEntityConflictAtomic: async ({
    entityType,
    entityId,
    expectedRowVersionHex,
    resolvedPayload,
    userId,
    resolvedAtIso,
  }) => {
    if (entityType !== 'PACIENTE') {
      return { ok: false, currentSnapshot: null };
    }
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const nacimientoFecha =
        typeof resolvedPayload.nacimientoFecha === 'string'
          ? resolvedPayload.nacimientoFecha
          : null;
      const municipioCodigo =
        typeof resolvedPayload.municipioCodigo === 'string'
          ? resolvedPayload.municipioCodigo
          : null;

      const updateRes = await new sql.Request(tx)
        .input('id', sql.UniqueIdentifier, entityId)
        .input('expectedRv', sql.Binary, hexToBuffer(expectedRowVersionHex))
        .input('nacimientoFecha', sql.Date, nacimientoFecha ? new Date(nacimientoFecha) : null)
        .input('municipioCodigo', sql.VarChar(5), municipioCodigo)
        .query<{ readonly version_fila: Buffer }>(
          `UPDATE dbo.mat_paciente
           SET nacimiento_fecha = @nacimientoFecha, municipio_codigo = @municipioCodigo
           OUTPUT inserted.version_fila
           WHERE id = @id AND version_fila = @expectedRv`,
        );

      const updated = updateRes.recordset[0];
      if (!updated) {
        await tx.rollback();
        return { ok: false, currentSnapshot: null };
      }

      await new sql.Request(tx)
        .input('usuarioId', sql.UniqueIdentifier, userId)
        .input('ocurridoEn', sql.DateTimeOffset(3), new Date(resolvedAtIso))
        .input('objetoId', sql.UniqueIdentifier, entityId)
        .query(
          `INSERT INTO dbo.mat_auditoria
            (app, usuario_id, ocurrido_en, accion, objeto_tipo, objeto_id, exito)
           VALUES ('CPN', @usuarioId, @ocurridoEn, 'RESOLVE_CONFLICT_PACIENTE', 'PACIENTE', @objetoId, 1)`,
        );

      await tx.commit();
      return {
        ok: true,
        resultingRowVersionHex: bufferToRowVersionHex(updated.version_fila) ?? '0x0000000000000000',
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  },
});
