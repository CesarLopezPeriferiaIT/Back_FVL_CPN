/**
 * Writes each synced operation into its clinical table of BD_CONTROL_PRENATAL
 * (patient bundle, visit, event header with its alerts and SIVIGILA records,
 * alert management, SIVIGILA status, outcome and terms acceptance) inside the
 * caller's transaction. Returns the row version that identifies the result.
 *
 * The user of every row is the authenticated principal, never the payload.
 * Screen detail (`stepData`) is not mapped yet to the mat_cpn_* detail tables.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import sql from 'mssql';

import { createHash } from 'node:crypto';

import type { SyncOperationInput } from '../../domain/sync-types.js';
import { planCpnDetail, type ColumnKind, type PlannedEvent } from './cpn-detail-plan.js';

/** Operation that cannot be written (unknown reference, missing data): rejected, not retried. */
export class SyncMaterializationError extends Error {
  public readonly code: string;

  public constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

type Input = readonly [name: string, type: sql.ISqlType | (() => sql.ISqlType), value: unknown];
type RvRow = { readonly version_fila: Buffer };

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null;

const date = (value: unknown, fallbackIso: string): Date => {
  const raw = text(value);
  const parsed = raw ? new Date(raw) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : new Date(fallbackIso);
};

const list = (value: unknown): readonly Readonly<Record<string, unknown>>[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is Readonly<Record<string, unknown>> =>
          typeof item === 'object' && item !== null,
      )
    : [];

const cut = (value: string | null, max: number): string | null =>
  value === null ? null : value.slice(0, max);

const need = (value: string | null, code: string): string => {
  if (!value) {
    throw new SyncMaterializationError(code, `Dato requerido ausente: ${code}`);
  }
  return value;
};

/** Stable id of a derived event of a screen, so retries never duplicate it (UUID v5 layout). */
export const childEventId = (eventId: string, suffix: string): string => {
  const hex = createHash('sha1').update(`${eventId.toLowerCase()}:${suffix}`).digest('hex');
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
};

const sqlTypeOf = (kind: ColumnKind): sql.ISqlType | (() => sql.ISqlType) => {
  if (typeof kind === 'object') {
    return sql.NVarChar(kind.str);
  }
  switch (kind) {
    case 'uid':
      return sql.UniqueIdentifier;
    case 'date':
      return sql.Date;
    case 'dto':
      return sql.DateTimeOffset(3);
    case 'bit':
      return sql.Bit;
    case 'small':
      return sql.SmallInt;
    case 'tiny':
      return sql.TinyInt;
    default:
      return sql.Decimal(12, 3);
  }
};

const sqlValueOf = (kind: ColumnKind, value: unknown): unknown =>
  value === null || value === undefined
    ? null
    : kind === 'date'
      ? new Date(`${String(value).slice(0, 10)}T00:00:00.000Z`)
      : value;

/** Detail tables that repeat the visit (composite FK with mat_evento). */
const TABLES_WITH_VISIT = new Set([
  'mat_signos',
  'mat_cpn_evaluacion',
  'mat_cpn_nutricion',
  'mat_monitoria_fetal',
  'mat_reanimacion_fetal',
  'mat_cpn_exposicion',
]);

/** SQL errors that reject one statement and leave the transaction usable. */
const STATEMENT_ERRORS = new Set([547, 2627, 2601, 220, 8115, 245, 241, 242, 8114, 515]);

export const createMssqlSyncMaterializer = (tx: sql.Transaction) => {
  const run = async <T>(query: string, inputs: readonly Input[]): Promise<readonly T[]> => {
    const request = new sql.Request(tx);
    for (const [name, type, value] of inputs) {
      request.input(name, type, value);
    }
    const result = await request.query<T>(query);
    return result.recordset ?? [];
  };

  const versionOf = (rows: readonly RvRow[]): Buffer | null => rows[0]?.version_fila ?? null;

  const patient = async (op: SyncOperationInput, userId: string, receivedIso: string) => {
    const p = op.payload;
    const rows = await run<RvRow>(
      `MERGE dbo.mat_paciente AS tgt
       USING (SELECT @id AS id) AS src ON tgt.id = src.id
       WHEN MATCHED THEN
         UPDATE SET nacimiento_fecha = @nacimientoFecha, municipio_codigo = @municipioCodigo
       WHEN NOT MATCHED THEN
         INSERT (id, nacimiento_fecha, municipio_codigo)
         VALUES (@id, @nacimientoFecha, @municipioCodigo)
       OUTPUT inserted.version_fila;`,
      [
        ['id', sql.UniqueIdentifier, op.entityId],
        ['nacimientoFecha', sql.Date, text(p.nacimientoFecha) ? new Date(String(p.nacimientoFecha)) : null],
        ['municipioCodigo', sql.VarChar(5), text(p.municipioCodigo)],
      ],
    );
    const gestacionId = text(p.gestacionId);
    const episodioId = text(p.episodioId);
    const abierta = date(p.creadoEn, receivedIso);
    if (gestacionId) {
      await run(
        `IF NOT EXISTS (SELECT 1 FROM dbo.mat_gestacion WHERE id = @id)
           INSERT INTO dbo.mat_gestacion (id, paciente_id, abierta_en)
           VALUES (@id, @pacienteId, @abiertaEn)`,
        [
          ['id', sql.UniqueIdentifier, gestacionId],
          ['pacienteId', sql.UniqueIdentifier, op.entityId],
          ['abiertaEn', sql.DateTimeOffset(3), abierta],
        ],
      );
    }
    if (gestacionId && episodioId) {
      await run(
        `IF NOT EXISTS (SELECT 1 FROM dbo.mat_episodio WHERE id = @id)
           INSERT INTO dbo.mat_episodio (id, app, paciente_id, gestacion_id, usuario_id, abierto_en)
           VALUES (@id, 'CPN', @pacienteId, @gestacionId, @usuarioId, @abiertoEn)`,
        [
          ['id', sql.UniqueIdentifier, episodioId],
          ['pacienteId', sql.UniqueIdentifier, op.entityId],
          ['gestacionId', sql.UniqueIdentifier, gestacionId],
          ['usuarioId', sql.UniqueIdentifier, userId],
          ['abiertoEn', sql.DateTimeOffset(3), abierta],
        ],
      );
    }
    return versionOf(rows);
  };

  const visit = async (op: SyncOperationInput, userId: string, receivedIso: string) => {
    const p = op.payload;
    const finEn = text(p.finEn);
    const rows = await run<RvRow>(
      `MERGE dbo.mat_visita AS tgt
       USING (SELECT @id AS id) AS src ON tgt.id = src.id
       WHEN MATCHED THEN
         UPDATE SET fin_en = COALESCE(@finEn, tgt.fin_en),
                    paso_actual = CASE WHEN @finEn IS NULL THEN tgt.paso_actual ELSE 'P25' END
       WHEN NOT MATCHED AND @episodioId IS NOT NULL THEN
         INSERT (id, episodio_id, app, usuario_id, inicio_en, fin_en, paso_actual)
         VALUES (@id, @episodioId, 'CPN', @usuarioId, @inicioEn, @finEn, 'P01')
       OUTPUT inserted.version_fila;`,
      [
        ['id', sql.UniqueIdentifier, op.entityId],
        ['episodioId', sql.UniqueIdentifier, text(p.episodeId)],
        ['usuarioId', sql.UniqueIdentifier, userId],
        ['inicioEn', sql.DateTimeOffset(3), date(p.startedAtIso, receivedIso)],
        ['finEn', sql.DateTimeOffset(3), finEn ? new Date(finEn) : null],
      ],
    );
    if (rows.length === 0) {
      throw new SyncMaterializationError('VISITA_INEXISTENTE', 'La visita no existe y no trae episodio.');
    }
    return versionOf(rows);
  };

  const insertEventHeader = async (
    id: string,
    visitaId: string,
    clase: string,
    sucedidoEn: Date,
    userId: string,
    versions: { readonly parametro: string | null; readonly contenido: string | null } = {
      parametro: null,
      contenido: null,
    },
  ) => {
    await run(
      `IF NOT EXISTS (SELECT 1 FROM dbo.mat_evento WHERE id = @id)
         INSERT INTO dbo.mat_evento
           (id, visita_id, app, clase, sucedido_en, usuario_id, parametro_version_id, contenido_version_id)
         VALUES (@id, @visitaId, 'CPN', @clase, @sucedidoEn, @usuarioId, @parametroVersionId, @contenidoVersionId)`,
      [
        ['id', sql.UniqueIdentifier, id],
        ['visitaId', sql.UniqueIdentifier, visitaId],
        ['clase', sql.VarChar(40), clase],
        ['sucedidoEn', sql.DateTimeOffset(3), sucedidoEn],
        ['usuarioId', sql.UniqueIdentifier, userId],
        ['parametroVersionId', sql.UniqueIdentifier, versions.parametro],
        ['contenidoVersionId', sql.UniqueIdentifier, versions.contenido],
      ],
    );
  };

  /** Only versions registered on the server are referenced (FK_mat_evento_3/4). */
  const registeredVersions = async (p: Readonly<Record<string, unknown>>) => {
    const rows = await run<{ readonly parametro: string | null; readonly contenido: string | null }>(
      `SELECT
         (SELECT id FROM dbo.mat_parametro_version
          WHERE app = 'CPN' AND id = TRY_CONVERT(uniqueidentifier, @parametroVersionId)) AS parametro,
         (SELECT id FROM dbo.mat_contenido_version
          WHERE app = 'CPN' AND id = TRY_CONVERT(uniqueidentifier, @contenidoVersionId)) AS contenido`,
      [
        ['parametroVersionId', sql.VarChar(64), text(p.parametroVersionId)],
        ['contenidoVersionId', sql.VarChar(64), text(p.contenidoVersionId)],
      ],
    );
    return { parametro: rows[0]?.parametro ?? null, contenido: rows[0]?.contenido ?? null };
  };

  const auditSkipped = async (
    userId: string,
    visitaId: string,
    eventId: string,
    objeto: string,
    at: Date,
  ) => {
    await run(
      `INSERT INTO dbo.mat_auditoria
         (app, usuario_id, visita_id, ocurrido_en, accion, objeto_tipo, objeto_id, exito)
       VALUES ('CPN', @usuarioId, @visitaId, @ocurridoEn, 'SYNC_DETALLE_OMITIDO', @objetoTipo, @objetoId, 0)`,
      [
        ['usuarioId', sql.UniqueIdentifier, userId],
        ['visitaId', sql.UniqueIdentifier, visitaId],
        ['ocurridoEn', sql.DateTimeOffset(3), at],
        ['objetoTipo', sql.VarChar(40), objeto.slice(0, 40)],
        ['objetoId', sql.UniqueIdentifier, eventId],
      ],
    );
  };

  /** Runs a write that may break a table rule; on such an error only that write is undone. */
  let savepoints = 0;
  const guarded = async (write: () => Promise<void>): Promise<boolean> => {
    savepoints += 1;
    const name = `det${savepoints}`;
    await run(`SAVE TRANSACTION ${name}`, []);
    try {
      await write();
      return true;
    } catch (error) {
      const number =
        typeof error === 'object' && error !== null && 'number' in error ? error.number : null;
      if (typeof number !== 'number' || !STATEMENT_ERRORS.has(number)) {
        throw error;
      }
      await run(`ROLLBACK TRANSACTION ${name}`, []);
      return false;
    }
  };

  const writeDetail = async (
    planned: PlannedEvent,
    ids: { readonly own: string; readonly of: (suffix: string | null) => string },
    visitaId: string,
  ) => {
    const detail = planned.detail;
    if (detail) {
      const columns: [string, ColumnKind, unknown][] = Object.entries(detail.columns).map(
        ([name, [kind, value]]) => [name, kind, sqlValueOf(kind, value)],
      );
      for (const [name, target] of Object.entries(detail.links ?? {})) {
        columns.push([name, 'uid', ids.of(target)]);
      }
      if (TABLES_WITH_VISIT.has(detail.table)) {
        columns.push(['visita_id', 'uid', visitaId]);
      }
      const names = columns.map(([name]) => name);
      await run(
        `IF NOT EXISTS (SELECT 1 FROM dbo.${detail.table} WHERE evento_id = @evento_id)
           INSERT INTO dbo.${detail.table} (evento_id, ${names.join(', ')})
           VALUES (@evento_id, ${names.map((name) => `@${name}`).join(', ')})`,
        [
          ['evento_id', sql.UniqueIdentifier, ids.own],
          ...columns.map(([name, kind, value]): Input => [name, sqlTypeOf(kind), value]),
        ],
      );
    }
    for (const { dominio, codigo } of planned.selections) {
      // Solo códigos del catálogo: un código ausente no rompe el evento.
      await run(
        `INSERT INTO dbo.mat_seleccion (evento_id, dominio, opcion_codigo, respuesta, clase, app)
         SELECT @eventoId, @dominio, @codigo, 1, @clase, 'CPN'
         WHERE EXISTS (SELECT 1 FROM dbo.mat_opcion WHERE dominio = @dominio AND codigo = @codigo)
           AND NOT EXISTS (
             SELECT 1 FROM dbo.mat_seleccion
             WHERE evento_id = @eventoId AND dominio = @dominio AND opcion_codigo = @codigo)`,
        [
          ['eventoId', sql.UniqueIdentifier, ids.own],
          ['dominio', sql.VarChar(40), dominio],
          ['codigo', sql.VarChar(40), codigo],
          ['clase', sql.VarChar(40), planned.clase],
        ],
      );
    }
  };

  const event = async (op: SyncOperationInput, userId: string, receivedIso: string) => {
    const p = op.payload;
    const visitaId = need(text(p.visitId) ?? op.visitId ?? null, 'VISITA_REQUERIDA');
    const sucedido = date(p.occurredAtIso, receivedIso);
    const screenId = text(p.screenId) ?? text(p.pantalla) ?? '';
    const stepData =
      typeof p.stepData === 'object' && p.stepData !== null
        ? (p.stepData as Readonly<Record<string, unknown>>)
        : {};
    const derived =
      typeof p.derivadas === 'object' && p.derivadas !== null
        ? (p.derivadas as Readonly<Record<string, unknown>>)
        : {};
    const plan = planCpnDetail(screenId, stepData, derived, sucedido.toISOString());
    const versions = await registeredVersions(p);
    const idOf = (suffix: string | null) =>
      suffix === null ? op.entityId : childEventId(op.entityId, suffix);

    await insertEventHeader(op.entityId, visitaId, plan.headerClass, sucedido, userId, versions);

    for (const planned of plan.events) {
      const own = idOf(planned.suffix);
      if (planned.needsParameterVersion && versions.parametro === null) {
        // CK_mat_evento_10: sin versión de parámetros registrada no se puede guardar este detalle.
        await auditSkipped(userId, visitaId, own, `SIN_PARAMETRO_${planned.clase}`, sucedido);
        continue;
      }
      const ok = await guarded(async () => {
        if (planned.suffix !== null) {
          await insertEventHeader(own, visitaId, planned.clase, sucedido, userId, versions);
        }
        await writeDetail(planned, { own, of: idOf }, visitaId);
      });
      if (!ok) {
        await auditSkipped(
          userId,
          visitaId,
          own,
          planned.detail?.table ?? planned.clase,
          sucedido,
        );
      }
    }

    for (const alerta of list(p.alertas)) {
      const id = text(alerta.id);
      const codigo = cut(text(alerta.codigo), 70);
      if (!id || !codigo) {
        continue;
      }
      await run(
        `IF NOT EXISTS (SELECT 1 FROM dbo.mat_alerta WHERE id = @id OR (evento_id = @eventoId AND codigo = @codigo))
           INSERT INTO dbo.mat_alerta (id, evento_id, codigo, gravedad, visita_id)
           VALUES (@id, @eventoId, @codigo, @gravedad, @visitaId)`,
        [
          ['id', sql.UniqueIdentifier, id],
          ['eventoId', sql.UniqueIdentifier, op.entityId],
          ['codigo', sql.VarChar(70), codigo],
          ['gravedad', sql.VarChar(40), cut(text(alerta.gravedad), 40)],
          ['visitaId', sql.UniqueIdentifier, visitaId],
        ],
      );
    }

    for (const notificacion of list(p.notificaciones)) {
      const id = text(notificacion.id);
      const condicion = cut(text(notificacion.condicion), 80);
      if (!id || !condicion) {
        continue;
      }
      // Cada obligación SIVIGILA es un evento propio de clase CPN_SIVIGILA en la misma visita.
      await insertEventHeader(id, visitaId, 'CPN_SIVIGILA', sucedido, userId);
      await run(
        `IF NOT EXISTS (SELECT 1 FROM dbo.mat_cpn_sivigila WHERE evento_id = @id)
           INSERT INTO dbo.mat_cpn_sivigila (evento_id, condicion, estado, nota)
           VALUES (@id, @condicion, 'PENDIENTE', @nota)`,
        [
          ['id', sql.UniqueIdentifier, id],
          ['condicion', sql.NVarChar(80), condicion],
          ['nota', sql.NVarChar(350), cut(text(notificacion.nota), 350)],
        ],
      );
    }
    return null;
  };

  const alertManagement = async (op: SyncOperationInput, userId: string, receivedIso: string) => {
    const p = op.payload;
    const rows = await run<RvRow>(
      `UPDATE dbo.mat_alerta
       SET gestionada_en = @gestionadaEn, gestionada_por = @usuarioId, resolucion = @resolucion
       OUTPUT inserted.version_fila
       WHERE id = @id`,
      [
        ['id', sql.UniqueIdentifier, op.entityId],
        ['gestionadaEn', sql.DateTimeOffset(3), date(p.resolvedAtIso, receivedIso)],
        ['usuarioId', sql.UniqueIdentifier, userId],
        ['resolucion', sql.NVarChar(400), cut(text(p.resolucion), 400)],
      ],
    );
    if (rows.length === 0) {
      throw new SyncMaterializationError('ALERTA_INEXISTENTE', 'La alerta no existe en el servidor.');
    }
    return versionOf(rows);
  };

  const sivigila = async (op: SyncOperationInput) => {
    const p = op.payload;
    const rows = await run<{ readonly evento_id: string }>(
      `UPDATE dbo.mat_cpn_sivigila
       SET estado = @estado, nota = COALESCE(@nota, nota)
       OUTPUT inserted.evento_id
       WHERE evento_id = @id`,
      [
        ['id', sql.UniqueIdentifier, op.entityId],
        ['estado', sql.VarChar(40), need(text(p.estado), 'ESTADO_REQUERIDO')],
        ['nota', sql.NVarChar(350), cut(text(p.nota), 350)],
      ],
    );
    if (rows.length === 0) {
      throw new SyncMaterializationError('SIVIGILA_INEXISTENTE', 'La notificación no existe en el servidor.');
    }
    return null;
  };

  const outcome = async (op: SyncOperationInput, userId: string, receivedIso: string) => {
    const p = op.payload;
    const episodioId = need(text(p.episodeId), 'EPISODIO_REQUERIDO');
    const codigo = need(cut(text(p.codigo), 40), 'CODIGO_REQUERIDO');
    const registrado = date(p.recordedAtIso, receivedIso);
    // El desenlace se registra como evento de la última visita del episodio.
    const visits = await run<{ readonly id: string }>(
      `SELECT TOP (1) id FROM dbo.mat_visita
       WHERE episodio_id = @episodioId AND app = 'CPN'
       ORDER BY inicio_en DESC`,
      [['episodioId', sql.UniqueIdentifier, episodioId]],
    );
    const visitaId = need(visits[0]?.id ?? null, 'SIN_VISITA_EN_EPISODIO');
    await insertEventHeader(op.entityId, visitaId, 'DESENLACE', registrado, userId);
    await run(
      `IF NOT EXISTS (SELECT 1 FROM dbo.mat_desenlace WHERE evento_id = @id)
         INSERT INTO dbo.mat_desenlace (evento_id, dominio, codigo, estado_materno, detalle, app)
         VALUES (@id, 'CPN_DESENLACE', @codigo, @estadoMaterno, @detalle, 'CPN')`,
      [
        ['id', sql.UniqueIdentifier, op.entityId],
        ['codigo', sql.VarChar(40), codigo],
        ['estadoMaterno', sql.NVarChar(100), cut(text(p.estadoMaterno), 100)],
        [
          'detalle',
          sql.NVarChar(500),
          typeof p.pesoNacerG === 'number' ? `peso_nacer_g=${p.pesoNacerG}` : null,
        ],
      ],
    );
    // El desenlace cierra el episodio y su gestación (si siguen abiertos).
    const closed = await run<RvRow>(
      `UPDATE dbo.mat_episodio SET cerrado_en = @cerradoEn
       OUTPUT inserted.version_fila
       WHERE id = @episodioId AND cerrado_en IS NULL AND abierto_en <= @cerradoEn`,
      [
        ['episodioId', sql.UniqueIdentifier, episodioId],
        ['cerradoEn', sql.DateTimeOffset(3), registrado],
      ],
    );
    await run(
      `UPDATE g SET cerrada_en = @cerradaEn
       FROM dbo.mat_gestacion AS g
       JOIN dbo.mat_episodio AS e ON e.gestacion_id = g.id
       WHERE e.id = @episodioId AND g.cerrada_en IS NULL AND g.abierta_en <= @cerradaEn`,
      [
        ['episodioId', sql.UniqueIdentifier, episodioId],
        ['cerradaEn', sql.DateTimeOffset(3), registrado],
      ],
    );
    return versionOf(closed);
  };

  const terms = async (op: SyncOperationInput, userId: string, receivedIso: string) => {
    const p = op.payload;
    await run(
      `IF NOT EXISTS (
         SELECT 1 FROM dbo.mat_termino_aceptacion
         WHERE usuario_id = @usuarioId AND termino_version_id = @terminoVersionId)
         INSERT INTO dbo.mat_termino_aceptacion (usuario_id, termino_version_id, aceptado_en)
         VALUES (@usuarioId, @terminoVersionId, @aceptadoEn)`,
      [
        ['usuarioId', sql.UniqueIdentifier, userId],
        ['terminoVersionId', sql.UniqueIdentifier, need(text(p.terminoVersionId), 'TERMINO_REQUERIDO')],
        ['aceptadoEn', sql.DateTimeOffset(3), date(p.aceptadoEn, receivedIso)],
      ],
    );
    return null;
  };

  /** Current database row version, used when the written table has no rowversion column. */
  const databaseVersion = async (): Promise<Buffer> => {
    const rows = await run<{ readonly rv: Buffer }>('SELECT CAST(@@DBTS AS binary(8)) AS rv', []);
    const rv = rows[0]?.rv;
    return rv ?? Buffer.alloc(8);
  };

  return {
    /** Writes the operation; returns the resulting row version (never null: CK_mat_sync_operacion_3). */
    apply: async (op: SyncOperationInput, userId: string, receivedIso: string): Promise<Buffer> => {
      let rv: Buffer | null;
      switch (op.entityType) {
        case 'PACIENTE':
          rv = await patient(op, userId, receivedIso);
          break;
        case 'VISITA':
          rv = await visit(op, userId, receivedIso);
          break;
        case 'EVENTO_CLINICO':
          rv = await event(op, userId, receivedIso);
          break;
        case 'ALERTA_GESTION':
          rv = await alertManagement(op, userId, receivedIso);
          break;
        case 'SIVIGILA':
          rv = await sivigila(op);
          break;
        case 'DESENLACE':
          rv = await outcome(op, userId, receivedIso);
          break;
        case 'TERMINO_ACEPTACION':
          rv = await terms(op, userId, receivedIso);
          break;
        default:
          // GESTACION, EPISODIO y ESTADO_VISITA llegan dentro de la gestante y de la visita.
          throw new SyncMaterializationError(
            'TIPO_NO_SOPORTADO',
            `Tipo de entidad sin escritura directa: ${op.entityType}`,
          );
      }
      return rv ?? (await databaseVersion());
    },
  };
};

/** SQL Server errors that mean "this operation can never be written" (FK/CHECK or duplicate key). */
export const rejectionCodeOf = (error: unknown): string | null => {
  if (error instanceof SyncMaterializationError) {
    return error.code;
  }
  const number =
    typeof error === 'object' && error !== null && 'number' in error ? error.number : null;
  if (number === 547) {
    return 'REFERENCIA_O_REGLA_INVALIDA';
  }
  if (number === 2627 || number === 2601) {
    return 'DUPLICADO';
  }
  return null;
};
