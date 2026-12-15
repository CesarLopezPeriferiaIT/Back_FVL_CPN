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

describe('planCpnDetail · every screen and value branch', () => {
  const tables = (events: readonly PlannedEvent[]) => events.map((e) => e.detail?.table ?? `-${e.clase}`);

  it('P01: IVE requested, complete ultrasound dating, unconfirmed or undecided pregnancy', () => {
    const ive = planCpnDetail(
      'P01',
      { sospecha_embarazo_confirmada: true, solicita_ive: true, eg_eco_semanas: '12', eg_eco_dias: 3, fecha_ecografia_datacion: '2026-12-01' },
      {},
      AT,
    );
    expect(value(byTable(ive.events, 'mat_cpn_confirmacion'), 'intencion')).toBe('IVE');
    const dating = byTable(ive.events, 'mat_cpn_datacion');
    expect([value(dating, 'eco_eg_semanas'), value(dating, 'eco_eg_dias')]).toEqual([12, 3]);
    // Sin fecha de consulta la referencia es la fecha del evento.
    expect(value(dating, 'referencia_fecha')).toBe('2026-12-14');

    const undecided = planCpnDetail('P01', { sospecha_embarazo_confirmada: false }, {}, AT);
    expect(value(byTable(undecided.events, 'mat_cpn_confirmacion'), 'intencion')).toBeNull();
    expect(planCpnDetail('P01', {}, {}, AT).events[0]?.detail).toBeNull();
    expect(value(byTable(undecided.events, 'mat_cpn_datacion'), 'eco_eg_semanas')).toBeNull();
  });

  it('P02: obstetric history in the header, vital signs as child event', () => {
    const plan = planCpnDetail('P02', { gestaciones: 3, tension_sistolica: 118, tension_diastolica: 76, temperatura_c: 36.8, spo2: 'no-numero' }, {}, AT);
    expect(tables(plan.events)).toEqual(['mat_antecedente_obstetrico', 'mat_signos']);
    const signs = byTable(plan.events, 'mat_signos');
    expect([value(signs, 'tas'), value(signs, 'temperatura'), value(signs, 'spo2')]).toEqual([118, 36.8, null]);
  });

  it('P03: low risk, unknown risk and single selected label', () => {
    const low = planCpnDetail('P03', { antecedentes_obstetricos_adversos: 'Macrosomía' }, { tiene_factor_riesgo_obstetrico: false }, AT);
    expect(value(byTable(low.events, 'mat_cpn_riesgo'), 'riesgo')).toBe('BAJO');
    expect(low.events[0]?.selections).toEqual([{ dominio: 'CPN_ANTECEDENTES', codigo: 'MACROSOMIA' }]);
    const unknown = planCpnDetail('P03', {}, {}, AT);
    expect(value(byTable(unknown.events, 'mat_cpn_riesgo'), 'riesgo')).toBeNull();
    expect(unknown.events[0]?.selections).toEqual([]);
  });

  it('P04, P06, P10, P11, P14, P18 and P24: header and evaluation module per screen', () => {
    expect(tables(planCpnDetail('P04', {}, {}, AT).events)).toEqual(['-CPN_CITA']);
    expect(value(byTable(planCpnDetail('P06', { modulo_checklist_seleccionado: 'P07' }, {}, AT).events, 'mat_cpn_evaluacion'), 'observaciones')).toBe('P07');
    for (const [screen, modulo] of [['P10', 'TIROIDES'], ['P11', 'ANEMIA'], ['P14', 'TOXOPLASMA'], ['P18', 'MICRONUTRIENTES']] as const) {
      expect(value(byTable(planCpnDetail(screen, {}, {}, AT).events, 'mat_cpn_evaluacion'), 'modulo')).toBe(modulo);
    }
    const p24 = planCpnDetail('P24', { remision_gestionada: true }, {}, AT);
    expect(tables(p24.events)).toEqual(['-CPN_EVALUACION']);
    expect(p24.omitted).toEqual(['remision_gestionada']);
  });

  it('P07: syphilis stage, penicillin allergy exposure and coded results', () => {
    const plan = planCpnDetail('P07', { sifilis_estadio: 'Temprana', sifilis_alergia_penicilina: true, sifilis_prueba_rapida: 'Reactiva', sifilis_titulo: '1:8' }, {}, AT);
    expect(value(byTable(plan.events, 'mat_cpn_evaluacion'), 'clasificacion')).toBe('Temprana');
    expect(value(byTable(plan.events, 'mat_cpn_exposicion'), 'alergia_penicilina')).toBe(true);
    const results = plan.events.filter((e) => e.clase === 'RESULTADO_PRUEBA');
    expect(results.map((e) => [value(e, 'prueba_codigo'), value(e, 'resultado_cod'), value(e, 'unidad')])).toEqual([
      ['TREPONEMICA_RAPIDA', 'Reactiva', null],
      ['TITULO_VDRL_RPR', '1:8', null],
    ]);
    // Sin datos de exposición no se crea el evento de exposición.
    expect(byTable(planCpnDetail('P07', {}, {}, AT).events, 'mat_cpn_exposicion')).toBeUndefined();
  });

  it('P08: viral load with copies, only qualitative, or absent', () => {
    const load = (data: Record<string, unknown>) =>
      planCpnDetail('P08', data, {}, AT).events.find((e) => e.suffix === 'prueba:CARGA_VIRAL_VIH');
    expect([value(load({ vih_carga_viral_copias: 1500, vih_carga_viral_resultado: 'Detectable' }), 'unidad'), value(load({ vih_carga_viral_copias: 1500 }), 'resultado_num')]).toEqual(['copias/mL', 1500]);
    expect([value(load({ vih_carga_viral_resultado: 'Indetectable' }), 'resultado_num'), value(load({ vih_carga_viral_resultado: 'Indetectable' }), 'unidad')]).toEqual([null, null]);
    expect(load({})).toBeUndefined();
  });

  it('P09, P12 and P13: exposure fields and numeric results with non-numeric input', () => {
    expect(value(byTable(planCpnDetail('P09', { glucometrias_fuera_meta_30: true }, {}, AT).events, 'mat_cpn_exposicion'), 'control_glucemico_fuera_meta')).toBe(true);
    const nonNumeric = planCpnDetail('P09', { glucosa_ayunas: 'pendiente' }, {}, AT).events.find((e) => e.clase === 'RESULTADO_PRUEBA');
    expect([value(nonNumeric, 'resultado_num'), value(nonNumeric, 'resultado_cod'), value(nonNumeric, 'unidad')]).toEqual([null, 'pendiente', null]);
    expect(value(byTable(planCpnDetail('P12', { urocultivo_cuadro_clinico: 'Cistitis' }, {}, AT).events, 'mat_cpn_exposicion'), 'sindrome_urinario')).toBe('Cistitis');
    const rh = byTable(planCpnDetail('P13', { factor_rh: 'Positivo', rh_paterno: 'Negativo' }, {}, AT).events, 'mat_cpn_exposicion');
    expect([value(rh, 'rh'), value(rh, 'rh_padre')]).toEqual(['+', '-']);
  });

  it('P15: malaria by thick smear or rapid test, severity sign, unknown access', () => {
    const smear = planCpnDetail('P15', { malaria_acceso: 'Gota gruesa', malaria_resultado: 'Positivo', malaria_signos_gravedad: true, malaria_especie: 'P. vivax', municipio_dane: '76001' }, {}, AT);
    expect(smear.events.some((e) => e.suffix === 'prueba:GOTA_GRUESA')).toBe(true);
    expect(smear.events[0]?.selections).toEqual([{ dominio: 'CPN_MALARIA_GRAVEDAD', codigo: 'SIGNOS_DE_GRAVEDAD' }]);
    expect(value(byTable(smear.events, 'mat_cpn_exposicion'), 'especie_malaria')).toBe('P. vivax');
    expect(smear.omitted).toEqual([]);

    const rapid = planCpnDetail('P15', { malaria_acceso: 'Prueba rapida', malaria_resultado: 'Negativo', malaria_signos_gravedad: false }, {}, AT);
    expect(rapid.events.some((e) => e.suffix === 'prueba:PRUEBA_RAPIDA_DE_MALARIA')).toBe(true);
    expect(rapid.events[0]?.selections).toEqual([]);

    const noAccess = planCpnDetail('P15', { malaria_resultado: 'Positivo' }, {}, AT);
    expect(noAccess.omitted).toEqual(['malaria_resultado']);
    expect(planCpnDetail('P15', { malaria_acceso: 'Gota gruesa' }, {}, AT).omitted).toEqual([]);
  });

  it('P16: hepatitis B risk yes, no and unknown; numeric results with units', () => {
    expect(planCpnDetail('P16', { hepb_alto_riesgo: true }, {}, AT).events[0]?.selections).toEqual([{ dominio: 'CPN_HEPB_RIESGO', codigo: 'FACTORES_DE_ALTO_RIESGO' }]);
    expect(planCpnDetail('P16', { hepb_alto_riesgo: false }, {}, AT).events[0]?.selections).toEqual([{ dominio: 'CPN_HEPB_RIESGO', codigo: 'NINGUNO' }]);
    const plan = planCpnDetail('P16', { alt_ul: 45 }, {}, AT);
    expect(plan.events[0]?.selections).toEqual([]);
    expect(value(plan.events.find((e) => e.suffix === 'prueba:ALT'), 'unidad')).toBe('U/L');
  });

  it('P17: blood pressure as signs and yes/no HPV 16/18 result', () => {
    const plan = planCpnDetail('P17', { tension_sistolica: 150, tension_diastolica: 95, vph_16_18: false, citologia_resultado: 'Normal' }, {}, AT);
    expect(tables(plan.events).slice(0, 2)).toEqual(['mat_cpn_evaluacion', 'mat_signos']);
    expect(value(plan.events.find((e) => e.suffix === 'prueba:VPH_16_18'), 'resultado_cod')).toBe('NO');
    expect(value(planCpnDetail('P17', { vph_16_18: true }, {}, AT).events.find((e) => e.suffix === 'prueba:VPH_16_18'), 'resultado_cod')).toBe('SI');
  });

  it('P19: ultrasound with trimester and findings, or without both', () => {
    const full = byTable(planCpnDetail('P19', { eco_cervicometria_mm: 28, eco_doppler_uterinas: 'Normal' }, { trimestre: 2 }, AT).events, 'mat_cpn_ecografia');
    expect([value(full, 'tipo'), value(full, 'evaluacion')]).toEqual(['Trimestre 2', 'cervicometria_mm=28; doppler_uterinas=Normal']);
    const empty = byTable(planCpnDetail('P19', {}, {}, AT).events, 'mat_cpn_ecografia');
    expect([value(empty, 'tipo'), value(empty, 'evaluacion')]).toEqual(['Sin trimestre', null]);
  });

  it('P20: unexpected vaccine state is reported', () => {
    expect(planCpnDetail('P20', { vacuna_tdap_estado: 'Rechazada' }, {}, AT).omitted).toEqual(['vacuna_tdap_estado=Rechazada']);
  });

  it('P21: present and absent movements, CTG not performed', () => {
    const present = planCpnDetail('P21', { movimientos_fetales: 'Presentes', ctg_cpn: 'Normal' }, {}, AT);
    expect(value(byTable(present.events, 'mat_cpn_bienestar'), 'movimientos')).toBe(true);
    expect(value(byTable(present.events, 'mat_cpn_bienestar'), 'hallazgos_examen')).toBeNull();
    expect(value(byTable(present.events, 'mat_monitoria_fetal'), 'trazado_cpn')).toBe('NORMAL');
    const absent = planCpnDetail('P21', { movimientos_fetales: 'Ausentes', ctg_cpn: 'No realizada' }, {}, AT);
    expect(value(byTable(absent.events, 'mat_cpn_bienestar'), 'movimientos')).toBe(false);
    expect(byTable(absent.events, 'mat_monitoria_fetal')).toBeUndefined();
  });

  it('P23: category not applicable and no resuscitation data', () => {
    const plan = planCpnDetail('P23', { ctg_categoria_intraparto: 'No aplica' }, {}, AT);
    expect(value(byTable(plan.events, 'mat_monitoria_fetal'), 'categoria_profesional')).toBeNull();
    expect(byTable(plan.events, 'mat_reanimacion_fetal')).toBeUndefined();
  });

  it('P25: closure without next appointment or without education answer', () => {
    expect(value(byTable(planCpnDetail('P25', { educacion_signos_alarma_entregada: false }, {}, AT).events, 'mat_cpn_cierre_visita'), 'proxima_cita_fecha')).toBeNull();
    expect(planCpnDetail('P25', {}, {}, AT).events[0]?.detail).toBeNull();
  });

  it('unknown screen: bare evaluation header', () => {
    const plan = planCpnDetail('P99', { campo_nuevo: 1 }, {}, AT);
    expect(plan.headerClass).toBe('CPN_EVALUACION');
    expect(plan.omitted).toEqual(['campo_nuevo']);
  });
});
