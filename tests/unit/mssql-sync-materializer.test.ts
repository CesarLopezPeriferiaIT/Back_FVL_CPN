/**
 * Unit tests of the clinical materialization of synced operations: which table
 * each entity type writes, the principal as author, row versions and the
 * rejection (without retry) of operations that can never be written.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import sql from 'mssql';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SyncOperationInput } from '../../src/domain/sync-types.js';
import { childEventId } from '../../src/infrastructure/sync/mssql-sync-materializer.js';
import { createMssqlSyncRepository } from '../../src/infrastructure/sync/mssql-sync-repository.js';

const RV = Buffer.from('00000000000007d1', 'hex');
const DBTS = Buffer.from('0000000000000abc', 'hex');
const USER = '11111111-1111-4111-8111-111111111111';
const RECEIVED = '2026-12-14T15:00:00.000Z';

type Recorded = { readonly sql: string; readonly inputs: Record<string, unknown> };

const setup = (answer: (sqlText: string) => { recordset: unknown[] } | Error) => {
  const recorded: Recorded[] = [];
  let pending: Record<string, unknown> = {};
  vi.spyOn(sql.Transaction.prototype, 'begin').mockResolvedValue({} as never);
  const commit = vi.spyOn(sql.Transaction.prototype, 'commit').mockResolvedValue(undefined);
  const rollback = vi.spyOn(sql.Transaction.prototype, 'rollback').mockResolvedValue(undefined);
  vi.spyOn(sql.Request.prototype, 'input').mockImplementation(function (
    this: sql.Request,
    name: string,
    _type: unknown,
    value?: unknown,
  ) {
    pending[name] = value;
    return this;
  } as never);
  vi.spyOn(sql.Request.prototype, 'query').mockImplementation((async (sqlText: string) => {
    recorded.push({ sql: sqlText, inputs: pending });
    pending = {};
    const result = answer(sqlText);
    if (result instanceof Error) {
      throw result;
    }
    return result;
  }) as never);
  const repo = createMssqlSyncRepository({} as sql.ConnectionPool);
  const apply = (operation: Partial<SyncOperationInput> & Pick<SyncOperationInput, 'entityType'>) =>
    repo.applyOperationAtomic({
      operation: {
        operationId: '22222222-2222-4222-8222-222222222222',
        syncOrder: 1,
        entityId: '33333333-3333-4333-8333-333333333333',
        baseRowVersionHex: null,
        payloadSha256Hex: 'a'.repeat(64),
        payload: {},
        ...operation,
      },
      module: 'INGRESO_RIESGO',
      userId: USER,
      serverReceivedAtIso: RECEIVED,
    });
  const written = (fragment: string) => recorded.filter((r) => r.sql.includes(fragment));
  return { apply, recorded, written, commit, rollback };
};

const rows = (sqlText: string) => {
  if (sqlText.includes('@@DBTS')) {
    return { recordset: [{ rv: DBTS }] };
  }
  if (sqlText.includes('OUTPUT inserted.version_fila')) {
    return { recordset: [{ version_fila: RV }] };
  }
  if (sqlText.includes('OUTPUT inserted.evento_id')) {
    return { recordset: [{ evento_id: 'x' }] };
  }
  if (sqlText.includes('SELECT TOP (1) id FROM dbo.mat_visita')) {
    return { recordset: [{ id: 'visita-ultima' }] };
  }
  return { recordset: [] };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('mssql sync materializer', () => {
  it('writes the patient, its pregnancy and its CPN episode authored by the principal', async () => {
    const s = setup(rows);
    const receipt = await s.apply({
      entityType: 'PACIENTE',
      payload: {
        nacimientoFecha: '1998-04-10',
        municipioCodigo: '76001',
        gestacionId: 'ges-1',
        episodioId: 'epi-1',
        creadoEn: '2026-12-14T10:00:00.000Z',
      },
    });
    expect(receipt).toMatchObject({ status: 'APLICADA', resultingRowVersionHex: '0x00000000000007D1' });
    expect(s.written('MERGE dbo.mat_paciente')).toHaveLength(1);
    expect(s.written('INSERT INTO dbo.mat_gestacion')[0]?.inputs.id).toBe('ges-1');
    expect(s.written('INSERT INTO dbo.mat_episodio')[0]?.inputs).toMatchObject({
      id: 'epi-1',
      gestacionId: 'ges-1',
      usuarioId: USER,
    });
    expect(s.written('INSERT INTO dbo.mat_sync_operacion')[0]?.inputs.versionResultado).toBe(RV);
    expect(s.commit).toHaveBeenCalled();
  });

  it('creates the visit and later closes it (P25) returning its row version', async () => {
    const s = setup(rows);
    await s.apply({
      entityType: 'VISITA',
      payload: { visitId: 'v-1', episodeId: 'epi-1', startedAtIso: '2026-12-14T10:05:00.000Z' },
    });
    await s.apply({ entityType: 'VISITA', payload: { visitId: 'v-1', finEn: '2026-12-14T11:00:00.000Z' } });
    const merges = s.written('MERGE dbo.mat_visita');
    expect(merges[0]?.inputs).toMatchObject({ episodioId: 'epi-1', usuarioId: USER, finEn: null });
    expect(merges[1]?.inputs.finEn).toEqual(new Date('2026-12-14T11:00:00.000Z'));
  });

  it('writes the event header with its alerts and SIVIGILA obligations; immutable rows use @@DBTS', async () => {
    const s = setup(rows);
    const receipt = await s.apply({
      entityType: 'EVENTO_CLINICO',
      visitId: 'v-1',
      payload: {
        eventId: 'e-1',
        visitId: 'v-1',
        eventClass: 'EVALUACION',
        occurredAtIso: '2026-12-14T10:10:00.000Z',
        alertas: [{ id: 'a-1', codigo: 'HTA_SEVERA', gravedad: 'critica' }],
        notificaciones: [{ id: 'n-1', condicion: 'Sifilis gestacional', nota: 'SIVIGILA' }],
      },
    });
    const headers = s.written('INSERT INTO dbo.mat_evento');
    expect(headers.map((h) => h.inputs.clase)).toEqual(['CPN_EVALUACION', 'CPN_SIVIGILA']);
    expect(s.written('INSERT INTO dbo.mat_alerta')[0]?.inputs).toMatchObject({
      id: 'a-1',
      codigo: 'HTA_SEVERA',
      visitaId: 'v-1',
    });
    expect(s.written('INSERT INTO dbo.mat_cpn_sivigila')[0]?.inputs).toMatchObject({
      id: 'n-1',
      condicion: 'Sifilis gestacional',
    });
    expect(receipt.resultingRowVersionHex).toBe('0x0000000000000ABC');
  });

  it('records alert management, SIVIGILA status, terms acceptance and the outcome', async () => {
    const s = setup(rows);
    await s.apply({ entityType: 'ALERTA_GESTION', payload: { alertId: 'a-1', resolucion: 'Remitida' } });
    expect(s.written('UPDATE dbo.mat_alerta')[0]?.inputs).toMatchObject({
      usuarioId: USER,
      resolucion: 'Remitida',
    });

    await s.apply({ entityType: 'SIVIGILA', payload: { sivigilaId: 'n-1', estado: 'NOTIFICADA' } });
    expect(s.written('UPDATE dbo.mat_cpn_sivigila')[0]?.inputs.estado).toBe('NOTIFICADA');

    await s.apply({
      entityType: 'TERMINO_ACEPTACION',
      payload: { usuarioId: 'otro-usuario', terminoVersionId: 'tv-1', aceptadoEn: RECEIVED },
    });
    // El autor es siempre el usuario autenticado, no el que venga en el payload.
    expect(s.written('INSERT INTO dbo.mat_termino_aceptacion')[0]?.inputs.usuarioId).toBe(USER);

    await s.apply({
      entityType: 'DESENLACE',
      payload: { outcomeId: 'd-1', episodeId: 'epi-1', codigo: 'PARTO_VAGINAL', pesoNacerG: 3200 },
    });
    expect(s.written('INSERT INTO dbo.mat_evento').at(-1)?.inputs).toMatchObject({
      clase: 'DESENLACE',
      visitaId: 'visita-ultima',
    });
    expect(s.written('INSERT INTO dbo.mat_desenlace')[0]?.inputs).toMatchObject({
      codigo: 'PARTO_VAGINAL',
      detalle: 'peso_nacer_g=3200',
    });
    expect(s.written('UPDATE dbo.mat_episodio SET cerrado_en')).toHaveLength(1);
  });

  it('rejects without retry an operation that can never be written and rolls it back', async () => {
    const missingAlert = setup((sqlText) =>
      sqlText.includes('UPDATE dbo.mat_alerta') ? { recordset: [] } : rows(sqlText),
    );
    expect(
      await missingAlert.apply({ entityType: 'ALERTA_GESTION', payload: { alertId: 'nope' } }),
    ).toMatchObject({ status: 'RECHAZADA_VALIDACION', errorCode: 'ALERTA_INEXISTENTE' });
    expect(missingAlert.rollback).toHaveBeenCalled();
    expect(missingAlert.written('INSERT INTO dbo.mat_sync_operacion')).toHaveLength(0);
    vi.restoreAllMocks();

    const fkError = Object.assign(new Error('FK'), { number: 547 });
    const badCode = setup((sqlText) =>
      sqlText.includes('INSERT INTO dbo.mat_desenlace') ? fkError : rows(sqlText),
    );
    expect(
      await badCode.apply({
        entityType: 'DESENLACE',
        payload: { outcomeId: 'd-2', episodeId: 'epi-1', codigo: 'NO_EXISTE' },
      }),
    ).toMatchObject({ status: 'RECHAZADA_VALIDACION', errorCode: 'REFERENCIA_O_REGLA_INVALIDA' });
    vi.restoreAllMocks();

    const outage = setup(() => new Error('connection lost'));
    await expect(outage.apply({ entityType: 'PACIENTE', payload: {} })).rejects.toThrow(
      'connection lost',
    );
    expect(outage.rollback).toHaveBeenCalled();
  });

  it('writes the screen detail: header detail, child events, selections and skipped rows', async () => {
    const PARAM = '44444444-4444-4444-8444-444444444444';
    const s = setup((sqlText) =>
      sqlText.includes('FROM dbo.mat_parametro_version')
        ? { recordset: [{ parametro: PARAM, contenido: null }] }
        : rows(sqlText),
    );
    const eventId = '55555555-5555-4555-8555-555555555555';
    await s.apply({
      entityType: 'EVENTO_CLINICO',
      entityId: eventId,
      payload: {
        eventId,
        visitId: 'v-1',
        screenId: 'P03',
        occurredAtIso: '2026-12-14T10:10:00.000Z',
        parametroVersionId: PARAM,
        stepData: {
          embarazo_multiple: false,
          enfermedad_cronica: ['Hipertensión', 'Epilepsia'],
          antecedentes_obstetricos_adversos: ['Parto pretérmino'],
          puntaje_biopsicosocial: 2,
        },
        derivadas: { tiene_factor_riesgo_obstetrico: true, meta_controles: 10, edad_materna: 28 },
      },
    });
    const headers = s.written('INSERT INTO dbo.mat_evento');
    expect(headers.map((h) => [h.inputs.id, h.inputs.clase])).toEqual([
      [eventId, 'ANTECEDENTE'],
      [childEventId(eventId, 'riesgo'), 'CPN_RIESGO'],
    ]);
    expect(headers[1]?.inputs.parametroVersionId).toBe(PARAM);
    expect(s.written('INSERT INTO dbo.mat_cpn_riesgo')[0]?.inputs).toMatchObject({
      evento_id: childEventId(eventId, 'riesgo'),
      riesgo: 'ALTO',
      controles_previstos: 10,
      edad_evaluada: 28,
    });
    const selections = s.written('INSERT INTO dbo.mat_seleccion').map((r) => [r.inputs.dominio, r.inputs.codigo]);
    expect(selections).toEqual([
      ['CPN_ANTECEDENTES', 'PARTO_PRETERMINO'],
      ['CPN_CRONICAS', 'HIPERTENSION'],
    ]);
    expect(s.written('SAVE TRANSACTION').length).toBe(2);
  });

  it('skips only the broken detail (savepoint) and audits it; without parameter version skips dating', async () => {
    const ruleError = Object.assign(new Error('CHECK tas > tad'), { number: 547 });
    const s = setup((sqlText) => (sqlText.includes('INSERT INTO dbo.mat_signos') ? ruleError : rows(sqlText)));
    const receipt = await s.apply({
      entityType: 'EVENTO_CLINICO',
      payload: {
        visitId: 'v-1',
        screenId: 'P02',
        stepData: { gestaciones: 2, partos: 1, tension_sistolica: 80, tension_diastolica: 90 },
      },
    });
    expect(receipt.status).toBe('APLICADA');
    expect(s.written('INSERT INTO dbo.mat_antecedente_obstetrico')[0]?.inputs).toMatchObject({
      gestaciones: 2,
      partos: 1,
    });
    expect(s.written('ROLLBACK TRANSACTION det2')).toHaveLength(1);
    expect(s.written("'SYNC_DETALLE_OMITIDO'")[0]?.inputs.objetoTipo).toBe('mat_signos');

    const noParam = setup(rows);
    await noParam.apply({
      entityType: 'EVENTO_CLINICO',
      payload: { visitId: 'v-1', screenId: 'P01', stepData: { sospecha_embarazo_confirmada: true } },
    });
    expect(noParam.written('INSERT INTO dbo.mat_cpn_confirmacion')[0]?.inputs.confirmado).toBe(true);
    expect(noParam.written('INSERT INTO dbo.mat_cpn_datacion')).toHaveLength(0);
    expect(noParam.written("'SYNC_DETALLE_OMITIDO'")[0]?.inputs.objetoTipo).toBe('SIN_PARAMETRO_CPN_DATACION');
  });

  it('derives stable child ids in UUID layout', () => {
    const id = childEventId('55555555-5555-4555-8555-555555555555', 'signos');
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(childEventId('55555555-5555-4555-8555-555555555555', 'signos')).toBe(id);
    expect(childEventId('55555555-5555-4555-8555-555555555555', 'nutricion')).not.toBe(id);
  });
});

describe('memory sync repository parity', () => {
  it('creates alerts and SIVIGILA from the event and rejects managing unknown ones', async () => {
    const { createMemorySyncRepository } = await import(
      '../../src/infrastructure/sync/memory-sync-repository.js'
    );
    const repo = createMemorySyncRepository();
    const base = {
      syncOrder: 3 as const,
      baseRowVersionHex: null,
      payloadSha256Hex: 'c'.repeat(64),
    };
    const apply = (operation: Omit<SyncOperationInput, keyof typeof base>) =>
      repo.applyOperationAtomic({
        operation: { ...base, ...operation },
        module: 'INGRESO_RIESGO',
        userId: USER,
        serverReceivedAtIso: RECEIVED,
      });

    expect(
      await apply({ operationId: 'op-0', entityType: 'ALERTA_GESTION', entityId: 'a-1', payload: {} }),
    ).toMatchObject({ status: 'RECHAZADA_VALIDACION', errorCode: 'ALERTA_INEXISTENTE' });

    await apply({
      operationId: 'op-1',
      entityType: 'EVENTO_CLINICO',
      entityId: 'e-1',
      payload: {
        alertas: [{ id: 'a-1', codigo: 'HTA_SEVERA' }],
        notificaciones: [{ id: 'n-1', condicion: 'Sifilis' }],
      },
    });
    expect(
      await apply({
        operationId: 'op-2',
        entityType: 'ALERTA_GESTION',
        entityId: 'a-1',
        payload: { resolucion: 'Remitida' },
      }),
    ).toMatchObject({ status: 'APLICADA' });
    expect((await repo.getEntityState('ALERTA_GESTION', 'a-1'))?.payload).toMatchObject({
      codigo: 'HTA_SEVERA',
      resolucion: 'Remitida',
    });
    expect(
      await apply({
        operationId: 'op-3',
        entityType: 'SIVIGILA',
        entityId: 'n-1',
        payload: { estado: 'NOTIFICADA' },
      }),
    ).toMatchObject({ status: 'APLICADA' });
  });
});
