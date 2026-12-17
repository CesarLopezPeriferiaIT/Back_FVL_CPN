/**
 * Pure mapping of one CPN screen (P01–P25) to the clinical detail rows of
 * BD_CONTROL_PRENATAL: which event class heads the screen, which child events
 * it needs (one detail table per class), and which captured fields have no
 * column yet. Values are copied, never interpreted: a label becomes a catalog
 * code only when it names the same concept; anything else is reported as
 * omitted instead of guessed.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

export type ColumnKind =
  | 'uid'
  | 'date'
  | 'dto'
  | 'bit'
  | 'small'
  | 'tiny'
  | 'dec'
  | { readonly str: number };

export type DetailColumn = readonly [kind: ColumnKind, value: unknown];

/** An event of the screen: the header (suffix null, id = eventId) or a derived child. */
export type PlannedEvent = {
  readonly suffix: string | null;
  readonly clase: string;
  /** CK_mat_evento_10: the class needs a registered parameter version. */
  readonly needsParameterVersion: boolean;
  readonly detail: {
    readonly table: string;
    readonly columns: Readonly<Record<string, DetailColumn>>;
    /** Columns that point to another event of the same screen (by suffix; null = header). */
    readonly links?: Readonly<Record<string, string | null>>;
  } | null;
  readonly selections: readonly { readonly dominio: string; readonly codigo: string }[];
};

export type CpnDetailPlan = {
  readonly headerClass: string;
  readonly events: readonly PlannedEvent[];
  /** Captured fields with a value that this plan does not store (no column or no catalog code). */
  readonly omitted: readonly string[];
};

type Data = Readonly<Record<string, unknown>>;

const isSet = (value: unknown): boolean =>
  value !== null && value !== undefined && !(typeof value === 'string' && value.trim() === '');

const str = (value: unknown): string | null => (isSet(value) ? String(value) : null);
const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value)
    ? value
    : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))
      ? Number(value)
      : null;
const bool = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);
const cut = (value: string | null, max: number): string | null =>
  value === null ? null : value.slice(0, max);

/** Exact label → catalog code (dbo.mat_opcion). Labels absent here are reported as omitted. */
const SELECTION_CODES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  CPN_CRONICAS: {
    Ninguna: 'NINGUNA',
    Hipertensión: 'HIPERTENSION',
    Diabetes: 'DIABETES',
    Cardiopatía: 'CARDIOPATIA',
    'Enfermedad renal': 'ENFERMEDAD_RENAL',
    'Enfermedad autoinmune': 'AUTOINMUNE',
    Otra: 'OTRA',
  },
  CPN_ANTECEDENTES: {
    Ninguno: 'NINGUNO',
    'Parto pretérmino': 'PARTO_PRETERMINO',
    'Aborto recurrente': 'ABORTO_RECURRENTE',
    Macrosomía: 'MACROSOMIA',
    RCIU: 'RCIU',
    Otro: 'OTRO',
  },
  CPN_COMPLICACIONES: {
    Ninguna: 'NINGUNA',
    Preeclampsia: 'PREECLAMPSIA',
    'Placenta previa': 'PLACENTA_PREVIA',
    'Trabajo de parto pretérmino': 'TRABAJO_DE_PARTO_PRETERMINO',
    Otra: 'OTRA',
  },
  CPN_EGB_RIESGO: {
    'Hijo previo con enfermedad invasiva por EGB': 'RN_PREVIO_EGB',
    'Bacteriuria por EGB en embarazo actual': 'BACTERIURIA_EGB',
    'Parto pretérmino <37 semanas': 'PARTO_PRETERMINO',
    'RPM >=18 horas': 'RUPTURA_PROLONGADA_DE_MEMBRANAS',
    'Fiebre intraparto >=38°C': 'FIEBRE_INTRAPARTO',
  },
};

/** Labels that mean "nothing selected" in a domain whose catalog has no such code. */
const EMPTY_LABELS = new Set(['Ninguno', 'Ninguna']);

/** Test result fields: variable → [catalog test code, unit when numeric]. */
type TestSpec = readonly [variable: string, code: string, unit?: string];

const TESTS_BY_SCREEN: Readonly<Record<string, readonly TestSpec[]>> = {
  P07: [
    ['sifilis_prueba_rapida', 'TREPONEMICA_RAPIDA'],
    ['sifilis_vdrl', 'PRUEBA_NO_TREP'],
    ['sifilis_titulo', 'TITULO_VDRL_RPR'],
    ['sifilis_segunda_treponemica', 'TREPONEMICA_DE_ANTIGENOS_DIFERENTES'],
  ],
  P08: [
    ['vih_prueba1', 'VIH_RAPIDA'],
    ['vih_prueba2_resultado', 'VIH_CONFIRMATORIA'],
  ],
  P09: [
    ['glucosa_ayunas', 'GLUCOSA_EN_AYUNAS', 'mg/dL'],
    ['ptog_ayunas', 'PTOG_0H', 'mg/dL'],
    ['ptog_1h', 'PTOG_1H', 'mg/dL'],
    ['ptog_2h', 'PTOG_2H', 'mg/dL'],
  ],
  P10: [
    ['tsh', 'TSH', 'mUI/L'],
    ['t4_libre', 'T4_LIBRE'],
    ['anti_tpo', 'ANTI_TPO'],
  ],
  P11: [
    ['hemoglobina', 'HEMOGLOBINA', 'g/dL'],
    ['ferritina', 'FERRITINA', 'ng/mL'],
  ],
  P12: [['urocultivo_resultado', 'UROCULTIVO']],
  P13: [
    ['coombs_indirecto', 'COOMBS_INDIRECTO_CUALITATIVO'],
    ['doppler_acm_mom', 'DOPPLER_ACM', 'MoM'],
  ],
  P14: [
    ['toxo_igg', 'TOXOPLASMA_IGG'],
    ['toxo_igm', 'TOXOPLASMA_IGM'],
    ['toxo_avidez', 'AVIDEZ_TOXOPLASMA'],
    ['toxo_iga', 'TOXOPLASMA_IGA'],
    ['rubeola_igg', 'RUBEOLA_IGG'],
    ['rubeola_igm', 'RUBEOLA_IGM'],
    ['cmv_igg', 'CMV_IGG'],
    ['cmv_igm', 'CMV_IGM'],
    ['cmv_avidez', 'AVIDEZ_CMV'],
  ],
  P15: [
    ['chagas_igg', 'CHAGAS_IGG'],
    ['chagas_segunda_prueba', 'CHAGAS_CONFIRMATORIA'],
  ],
  P16: [
    ['hbsag', 'HBSAG'],
    ['anti_hbs', 'ANTI_HBS'],
    ['hbv_dna', 'HBV_DNA', 'UI/mL'],
    ['alt_ul', 'ALT', 'U/L'],
    ['ast_ul', 'AST', 'U/L'],
  ],
  P17: [
    ['proteinuria', 'PROTEINURIA'],
    ['citologia_resultado', 'CITOLOGIA'],
    ['vph_adn', 'ADN_VPH'],
    ['vph_16_18', 'VPH_16_18'],
  ],
  P22: [['egb_cultivo', 'CULTIVO_VAGINORRECTAL_EGB']],
};

/** mat_cpn_evaluacion.modulo for each screening screen (CK_mat_cpn_evaluacion_2). */
const EVALUATION_MODULE: Readonly<Record<string, string>> = {
  P06: 'PARACLINICOS',
  P07: 'SIFILIS',
  P08: 'VIH',
  P09: 'GLUCOSA',
  P10: 'TIROIDES',
  P11: 'ANEMIA',
  P12: 'UROCULTIVO',
  P13: 'RH',
  P14: 'TOXOPLASMA',
  P15: 'CHAGAS',
  P16: 'HEPATITIS_B',
  P17: 'HTA',
  P18: 'MICRONUTRIENTES',
  P22: 'EGB',
};

const VACCINES: readonly (readonly [variable: string, code: string])[] = [
  ['vacuna_tdap_estado', 'TDAP'],
  ['vacuna_influenza_estado', 'INFLUENZA'],
  ['vacuna_vrs_estado', 'VSR'],
];

const VACCINE_STATE: Readonly<Record<string, string>> = {
  Aplicada: 'APLICADA',
  Pendiente: 'PENDIENTE',
};

const RH: Readonly<Record<string, string>> = { Positivo: '+', Negativo: '-' };

const event = (
  suffix: string | null,
  clase: string,
  detail: PlannedEvent['detail'],
  selections: PlannedEvent['selections'] = [],
  needsParameterVersion = false,
): PlannedEvent => ({ suffix, clase, needsParameterVersion, detail, selections });

const addDays = (isoDate: string, days: number): string => {
  const date = new Date(`${isoDate.slice(0, 10)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/**
 * Builds the plan of one screen. `data` is the step data the professional
 * entered; `derived` holds the engine values computed from it (EG, FPP, IMC…).
 */
export const planCpnDetail = (
  screenId: string,
  data: Data,
  derived: Data,
  occurredAtIso: string,
): CpnDetailPlan => {
  const used = new Set<string>();
  const take = (key: string): unknown => {
    used.add(key);
    return data[key];
  };
  const omittedLabels: string[] = [];
  const select = (dominio: string, key: string) => {
    const raw = take(key);
    const labels = Array.isArray(raw) ? raw : isSet(raw) ? [raw] : [];
    const codes: { dominio: string; codigo: string }[] = [];
    for (const label of labels) {
      const codigo = SELECTION_CODES[dominio]?.[String(label)];
      if (codigo) {
        codes.push({ dominio, codigo });
      } else if (!EMPTY_LABELS.has(String(label))) {
        omittedLabels.push(`${key}=${String(label)}`);
      }
    }
    return codes;
  };
  const tests = (specs: readonly TestSpec[]): PlannedEvent[] =>
    specs.flatMap(([variable, code, unit]) => {
      const value = take(variable);
      if (!isSet(value)) {
        return [];
      }
      const numeric = unit ? num(value) : null;
      const coded =
        typeof value === 'boolean' ? (value ? 'SI' : 'NO') : numeric === null ? str(value) : null;
      return [
        event(`prueba:${code}`, 'RESULTADO_PRUEBA', {
          table: 'mat_resultado_prueba',
          columns: {
            prueba_codigo: [{ str: 40 }, code],
            resultado_num: ['dec', numeric],
            resultado_cod: [{ str: 80 }, cut(coded, 80)],
            unidad: [{ str: 30 }, numeric === null ? null : unit],
          },
        }),
      ];
    });
  const signs = (suffix: string | null): PlannedEvent =>
    event(suffix, 'SIGNOS', {
      table: 'mat_signos',
      columns: {
        tas: ['small', num(take('tension_sistolica'))],
        tad: ['small', num(take('tension_diastolica'))],
        fc: ['small', num(take('fc_materna'))],
        fr: ['small', num(take('fr_materna'))],
        temperatura: ['dec', num(take('temperatura_c'))],
        spo2: ['dec', num(take('spo2'))],
        peso_kg: ['dec', num(take('peso_kg'))],
        talla_cm: ['dec', num(take('talla_cm'))],
      },
    });
  const evaluation = (columns: Readonly<Record<string, DetailColumn>> = {}): PlannedEvent =>
    event(null, 'CPN_EVALUACION', {
      table: 'mat_cpn_evaluacion',
      columns: { modulo: [{ str: 40 }, EVALUATION_MODULE[screenId]], ...columns },
    });
  const exposure = (columns: Readonly<Record<string, DetailColumn>>): PlannedEvent[] =>
    Object.values(columns).some(([, value]) => value !== null)
      ? [
          event('exposicion', 'CPN_EXPOSICION', {
            table: 'mat_cpn_exposicion',
            columns,
            links: { evaluacion_id: null },
          }),
        ]
      : [];

  let events: PlannedEvent[];
  switch (screenId) {
    case 'P01': {
      const ecoWeeks = num(take('eg_eco_semanas'));
      const ecoDays = num(take('eg_eco_dias'));
      const ecoDate = str(take('fecha_ecografia_datacion'));
      const ecoComplete = ecoWeeks !== null && ecoDays !== null && ecoDate !== null;
      const ive = bool(take('solicita_ive'));
      take('fecha_nacimiento');
      take('municipio_dane'); // Ya viaja con la gestante (mat_paciente).
      const confirmed = bool(take('sospecha_embarazo_confirmada'));
      events = [
        event(
          null,
          'CPN_CONFIRMACION',
          confirmed === null
            ? null
            : {
                table: 'mat_cpn_confirmacion',
                columns: {
                  confirmado: ['bit', confirmed],
                  intencion: [{ str: 40 }, ive === null ? null : ive ? 'IVE' : 'CONTINUAR'],
                },
              },
        ),
        event(
          'datacion',
          'CPN_DATACION',
          {
            table: 'mat_cpn_datacion',
            columns: {
              referencia_fecha: ['date', str(take('fecha_consulta')) ?? occurredAtIso.slice(0, 10)],
              fum: ['date', str(take('fum'))],
              fum_confiable: ['bit', bool(take('fum_confiable'))],
              eco_fecha: ['date', ecoDate],
              eco_eg_semanas: ['small', ecoComplete ? ecoWeeks : null],
              eco_eg_dias: ['tiny', ecoComplete ? ecoDays : null],
              metodo: [{ str: 50 }, str(derived.fuente_eg)],
              eg_total_dias: ['small', num(derived.eg_total_dias)],
              fpp: ['date', str(derived.fpp)],
              trimestre: ['tiny', num(derived.trimestre)],
            },
          },
          [],
          true,
        ),
      ];
      break;
    }
    case 'P02':
      events = [
        event(null, 'ANTECEDENTE', {
          table: 'mat_antecedente_obstetrico',
          columns: {
            gestaciones: ['small', num(take('gestaciones'))],
            partos: ['small', num(take('partos'))],
            cesareas: ['small', num(take('cesareas'))],
            abortos: ['small', num(take('abortos'))],
          },
        }),
        signs('signos'),
      ];
      break;
    case 'P03': {
      const multiple = bool(take('embarazo_multiple'));
      const risk = bool(derived.tiene_factor_riesgo_obstetrico);
      events = [
        event(null, 'ANTECEDENTE', null, select('CPN_ANTECEDENTES', 'antecedentes_obstetricos_adversos')),
        event(
          'riesgo',
          'CPN_RIESGO',
          {
            table: 'mat_cpn_riesgo',
            columns: {
              embarazo_multiple: ['bit', multiple],
              riesgo: [{ str: 40 }, risk === null ? null : risk ? 'ALTO' : 'BAJO'],
              controles_previstos: ['small', num(derived.meta_controles)],
              edad_evaluada: ['small', num(derived.edad_materna)],
            },
          },
          [
            ...select('CPN_CRONICAS', 'enfermedad_cronica'),
            ...select('CPN_COMPLICACIONES', 'complicaciones_gestacion'),
          ],
          true,
        ),
      ];
      break;
    }
    case 'P04':
      events = [event(null, 'CPN_CITA', null)];
      break;
    case 'P05':
      events = [
        signs(null),
        event('nutricion', 'CPN_NUTRICION', {
          table: 'mat_cpn_nutricion',
          columns: {
            peso_ref_kg: ['dec', num(data.peso_kg)],
            imc: ['dec', num(derived.imc)],
            clasificacion: [{ str: 70 }, str(derived.clasificacion_imc_adulto)],
          },
          links: { signos_id: null },
        }),
      ];
      break;
    case 'P06':
      events = [
        evaluation({
          observaciones: [{ str: 600 }, str(take('modulo_checklist_seleccionado'))],
        }),
      ];
      break;
    case 'P07':
      events = [
        evaluation({ clasificacion: [{ str: 100 }, str(take('sifilis_estadio'))] }),
        ...exposure({ alergia_penicilina: ['bit', bool(take('sifilis_alergia_penicilina'))] }),
      ];
      break;
    case 'P08': {
      const copies = num(take('vih_carga_viral_copias'));
      const detectable = str(take('vih_carga_viral_resultado'));
      events = [evaluation()];
      if (copies !== null || detectable !== null) {
        events.push(
          event('prueba:CARGA_VIRAL_VIH', 'RESULTADO_PRUEBA', {
            table: 'mat_resultado_prueba',
            columns: {
              prueba_codigo: [{ str: 40 }, 'CARGA_VIRAL_VIH'],
              resultado_num: ['dec', copies],
              resultado_cod: [{ str: 80 }, detectable],
              unidad: [{ str: 30 }, copies === null ? null : 'copias/mL'],
            },
          }),
        );
      }
      break;
    }
    case 'P09':
      events = [
        evaluation(),
        ...exposure({
          control_glucemico_fuera_meta: ['bit', bool(take('glucometrias_fuera_meta_30'))],
        }),
      ];
      break;
    case 'P12':
      events = [
        evaluation(),
        ...exposure({ sindrome_urinario: [{ str: 70 }, str(take('urocultivo_cuadro_clinico'))] }),
      ];
      break;
    case 'P13':
      events = [
        evaluation(),
        ...exposure({
          grupo_abo: [{ str: 2 }, str(take('grupo_sanguineo'))],
          rh: [{ str: 1 }, RH[String(take('factor_rh'))] ?? null],
          rh_padre: [{ str: 1 }, RH[String(take('rh_paterno'))] ?? null],
        }),
      ];
      break;
    case 'P15': {
      take('municipio_dane'); // Ya viaja con la gestante (mat_paciente).
      const access = str(take('malaria_acceso'));
      const result = take('malaria_resultado');
      const malariaCode =
        access === 'Gota gruesa' ? 'GOTA_GRUESA' : access === 'Prueba rapida' ? 'PRUEBA_RAPIDA_DE_MALARIA' : null;
      events = [
        event(
          null,
          'CPN_EVALUACION',
          { table: 'mat_cpn_evaluacion', columns: { modulo: [{ str: 40 }, 'CHAGAS'] } },
          bool(take('malaria_signos_gravedad')) === true
            ? [{ dominio: 'CPN_MALARIA_GRAVEDAD', codigo: 'SIGNOS_DE_GRAVEDAD' }]
            : [],
        ),
        ...exposure({ especie_malaria: [{ str: 70 }, str(take('malaria_especie'))] }),
      ];
      if (malariaCode && isSet(result)) {
        events.push(
          event(`prueba:${malariaCode}`, 'RESULTADO_PRUEBA', {
            table: 'mat_resultado_prueba',
            columns: {
              prueba_codigo: [{ str: 40 }, malariaCode],
              resultado_num: ['dec', null],
              resultado_cod: [{ str: 80 }, str(result)],
              unidad: [{ str: 30 }, null],
            },
          }),
        );
      } else if (isSet(result)) {
        used.delete('malaria_resultado');
      }
      break;
    }
    case 'P16': {
      const highRisk = bool(take('hepb_alto_riesgo'));
      events = [
        event(
          null,
          'CPN_EVALUACION',
          { table: 'mat_cpn_evaluacion', columns: { modulo: [{ str: 40 }, 'HEPATITIS_B'] } },
          highRisk === null
            ? []
            : [{ dominio: 'CPN_HEPB_RIESGO', codigo: highRisk ? 'FACTORES_DE_ALTO_RIESGO' : 'NINGUNO' }],
        ),
      ];
      break;
    }
    case 'P17':
      events = [evaluation(), signs('signos')];
      break;
    case 'P19': {
      const findings = (
        [
          ['cervicometria_mm', take('eco_cervicometria_mm')],
          ['doppler_uterinas', take('eco_doppler_uterinas')],
          ['pfe_percentil', take('eco_pfe_percentil')],
        ] as const
      )
        .filter(([, value]) => isSet(value))
        .map(([name, value]) => `${name}=${String(value)}`)
        .join('; ');
      const trimester = num(derived.trimestre);
      events = [
        event(null, 'CPN_ECOGRAFIA', {
          table: 'mat_cpn_ecografia',
          columns: {
            tipo: [{ str: 70 }, trimester === null ? 'Sin trimestre' : `Trimestre ${trimester}`],
            evaluacion: [{ str: 300 }, cut(findings || null, 300)],
          },
        }),
      ];
      break;
    }
    case 'P20':
      events = [event(null, 'CPN_VACUNA', null)];
      for (const [variable, code] of VACCINES) {
        const raw = take(variable);
        const estado = VACCINE_STATE[String(raw)];
        if (estado) {
          events.push(
            event(`vacuna:${code}`, 'CPN_VACUNA', {
              table: 'mat_cpn_vacuna',
              columns: { vacuna_codigo: [{ str: 40 }, code], estado: [{ str: 40 }, estado] },
            }),
          );
        } else if (isSet(raw) && raw !== 'No indicada') {
          omittedLabels.push(`${variable}=${String(raw)}`);
        }
      }
      break;
    case 'P21': {
      const movements = str(take('movimientos_fetales'));
      const ctg = str(take('ctg_cpn'));
      events = [
        event(null, 'CPN_BIENESTAR', {
          table: 'mat_cpn_bienestar',
          columns: {
            altura_uterina_cm: ['dec', num(take('altura_uterina_cm'))],
            metodo_auscultacion: [{ str: 60 }, str(take('metodo_auscultacion_fcf'))],
            fcf_lpm: ['dec', num(take('fcf_lpm'))],
            movimientos: ['bit', movements === 'Presentes' ? true : movements === 'Ausentes' ? false : null],
            presentacion: [{ str: 60 }, str(take('presentacion_fetal'))],
            // "Disminuidos" no es sí/no: se guarda literal para no perder el dato.
            hallazgos_examen: [
              { str: 700 },
              movements === 'Disminuidos' ? 'movimientos_fetales=Disminuidos' : null,
            ],
          },
        }),
      ];
      if (ctg === 'Normal' || ctg === 'Anormal') {
        events.push(
          event('monitoria', 'MONITORIA', {
            table: 'mat_monitoria_fetal',
            columns: { trazado_cpn: [{ str: 40 }, ctg.toUpperCase()] },
          }),
        );
      }
      break;
    }
    case 'P22':
      events = [
        event(
          null,
          'CPN_EVALUACION',
          { table: 'mat_cpn_evaluacion', columns: { modulo: [{ str: 40 }, 'EGB'] } },
          select('CPN_EGB_RIESGO', 'egb_factores_riesgo'),
        ),
      ];
      break;
    case 'P23': {
      const category = { 'Categoria I': 1, 'Categoria II': 2, 'Categoria III': 3 }[
        String(take('ctg_categoria_intraparto'))
      ];
      const failed = bool(take('reanimacion_fallida_30m'));
      events = [
        event(null, 'MONITORIA', {
          table: 'mat_monitoria_fetal',
          columns: { categoria_profesional: ['tiny', category ?? null] },
        }),
      ];
      if (failed !== null) {
        events.push(
          event('reanimacion', 'REANIMACION_FETAL', {
            table: 'mat_reanimacion_fetal',
            columns: { fallo: ['bit', failed] },
            links: { monitoria_inicial_id: null },
          }),
        );
      }
      break;
    }
    case 'P25': {
      const education = bool(take('educacion_signos_alarma_entregada'));
      const weeks = num(derived.proxima_cita_semanas);
      events = [
        event(
          null,
          'CPN_CIERRE_VISITA',
          education === null
            ? null
            : {
                table: 'mat_cpn_cierre_visita',
                columns: {
                  educacion_alarmas: ['bit', education],
                  proxima_cita_fecha: [
                    'date',
                    weeks === null ? null : addDays(occurredAtIso, weeks * 7),
                  ],
                },
              },
        ),
      ];
      break;
    }
    default:
      // P10, P11, P14, P18, P24 y pantallas futuras: evaluación con sus pruebas, si las hay.
      events = EVALUATION_MODULE[screenId] ? [evaluation()] : [event(null, 'CPN_EVALUACION', null)];
  }

  events.push(...tests(TESTS_BY_SCREEN[screenId] ?? []));

  const omitted = [
    ...Object.keys(data).filter((key) => !used.has(key) && isSet(data[key])),
    ...omittedLabels,
  ];
  return { headerClass: events[0]?.clase ?? 'CPN_EVALUACION', events, omitted };
};
