/**
 * Unit tests of the screen → clinical table plan: copied values, catalog
 * codes, child events and the fields reported as not stored.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { describe, expect, it } from 'vitest';

import { planCpnDetail, type PlannedEvent } from '../../src/infrastructure/sync/cpn-detail-plan.js';

const AT = '2026-12-14T10:00:00.000Z';
const byTable = (events: readonly PlannedEvent[], table: string) =>
  events.find((e) => e.detail?.table === table);
const value = (event: PlannedEvent | undefined, column: string) => event?.detail?.columns[column]?.[1];

describe('planCpnDetail', () => {
  it('P01: confirmation in the header and dating as a child that needs the parameter version', () => {
    const plan = planCpnDetail(
      'P01',
      {
        sospecha_embarazo_confirmada: true,
        solicita_ive: false,
        fecha_consulta: '2026-12-14',
        fum: '2026-09-01',
        eg_eco_semanas: 14,
        fecha_nacimiento: '1998-04-10',
      },
      { eg_total_dias: 104, fpp: '2027-06-08', trimestre: 2, fuente_eg: 'FUM' },
      AT,
    );
    expect(plan.headerClass).toBe('CPN_CONFIRMACION');
    expect(value(byTable(plan.events, 'mat_cpn_confirmacion'), 'intencion')).toBe('CONTINUAR');
    const dating = byTable(plan.events, 'mat_cpn_datacion');
    expect(dating?.needsParameterVersion).toBe(true);
    // CK_mat_cpn_datacion_6: semanas sin días ni fecha de eco no se guardan a medias.
    expect(value(dating, 'eco_eg_semanas')).toBeNull();
    expect(value(dating, 'fpp')).toBe('2027-06-08');
    expect(plan.omitted).toEqual([]);
  });

  it('P05: signs in the header, nutrition linked to them', () => {
    const plan = planCpnDetail('P05', { peso_kg: 62.5, talla_cm: 160 }, { imc: 24.4, clasificacion_imc_adulto: 'Normal' }, AT);
    expect(plan.headerClass).toBe('SIGNOS');
    const nutrition = byTable(plan.events, 'mat_cpn_nutricion');
    expect(nutrition?.detail?.links).toEqual({ signos_id: null });
    expect(value(nutrition, 'imc')).toBe(24.4);
  });

  it('screening screens: evaluation module plus one result per captured test', () => {
    const plan = planCpnDetail('P09', { glucosa_ayunas: 95, ptog_1h: '' , dm_pregestacional: false }, {}, AT);
    expect(value(byTable(plan.events, 'mat_cpn_evaluacion'), 'modulo')).toBe('GLUCOSA');
    const results = plan.events.filter((e) => e.clase === 'RESULTADO_PRUEBA');
    expect(results.map((e) => [value(e, 'prueba_codigo'), value(e, 'resultado_num'), value(e, 'unidad')])).toEqual([
      ['GLUCOSA_EN_AYUNAS', 95, 'mg/dL'],
    ]);
    expect(plan.omitted).toEqual(['dm_pregestacional']);
  });

  it('P13: ABO and Rh to exposure, unknown father Rh left empty', () => {
    const plan = planCpnDetail('P13', { grupo_sanguineo: 'O', factor_rh: 'Negativo', rh_paterno: 'Desconocido' }, {}, AT);
    const exposure = byTable(plan.events, 'mat_cpn_exposicion');
    expect([value(exposure, 'grupo_abo'), value(exposure, 'rh'), value(exposure, 'rh_padre')]).toEqual(['O', '-', null]);
    expect(exposure?.detail?.links).toEqual({ evaluacion_id: null });
  });

  it('P20: one vaccine event per applied or pending vaccine; "No indicada" is not a state', () => {
    const plan = planCpnDetail(
      'P20',
      { vacuna_tdap_estado: 'Aplicada', vacuna_influenza_estado: 'No indicada', vacuna_vrs_estado: 'Pendiente' },
      {},
      AT,
    );
    expect(plan.events.filter((e) => e.detail?.table === 'mat_cpn_vacuna').map((e) => [e.suffix, value(e, 'estado')])).toEqual([
      ['vacuna:TDAP', 'APLICADA'],
      ['vacuna:VSR', 'PENDIENTE'],
    ]);
  });

  it('P22 and P03: labels without catalog code are reported, never guessed', () => {
    const egb = planCpnDetail('P22', { egb_cultivo: 'Positivo', egb_factores_riesgo: ['RPM >=18 horas', 'Prueba rápida NAAT positiva'] }, {}, AT);
    expect(egb.events[0]?.selections).toEqual([{ dominio: 'CPN_EGB_RIESGO', codigo: 'RUPTURA_PROLONGADA_DE_MEMBRANAS' }]);
    expect(egb.omitted).toEqual(['egb_factores_riesgo=Prueba rápida NAAT positiva']);

    const risk = planCpnDetail('P03', { complicaciones_gestacion: ['Ninguna'], factores_psicosociales_mayores: ['Violencia'] }, {}, AT);
    expect(risk.omitted).toEqual(['factores_psicosociales_mayores']);
  });

  it('P21, P23 and P25: well-being, intrapartum monitoring and visit closure', () => {
    const wellBeing = planCpnDetail('P21', { movimientos_fetales: 'Disminuidos', ctg_cpn: 'Anormal', fcf_lpm: 140 }, {}, AT);
    expect(value(byTable(wellBeing.events, 'mat_cpn_bienestar'), 'movimientos')).toBeNull();
    expect(value(byTable(wellBeing.events, 'mat_cpn_bienestar'), 'hallazgos_examen')).toBe('movimientos_fetales=Disminuidos');
    expect(value(byTable(wellBeing.events, 'mat_monitoria_fetal'), 'trazado_cpn')).toBe('ANORMAL');

    const monitoring = planCpnDetail('P23', { ctg_categoria_intraparto: 'Categoria II', reanimacion_fallida_30m: true }, {}, AT);
    expect(value(byTable(monitoring.events, 'mat_monitoria_fetal'), 'categoria_profesional')).toBe(2);
    expect(byTable(monitoring.events, 'mat_reanimacion_fetal')?.detail?.links).toEqual({ monitoria_inicial_id: null });

    const closure = planCpnDetail('P25', { educacion_signos_alarma_entregada: true }, { proxima_cita_semanas: 4 }, AT);
    expect(value(byTable(closure.events, 'mat_cpn_cierre_visita'), 'proxima_cita_fecha')).toBe('2027-01-11');
  });
});
