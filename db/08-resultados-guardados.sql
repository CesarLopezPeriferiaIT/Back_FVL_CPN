/*
 * Resultados clinicos guardados por la sincronizacion (solo lectura).
 * Una fila por evento clinico: gestante -> episodio -> visita -> evento, con el
 * detalle de cada pantalla resumido en una columna y las alertas del evento.
 * Horas en hora de Colombia.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

USE BD_CONTROL_PRENATAL;
GO

SELECT
    pa.id                                                                       AS paciente_id,
    pa.nacimiento_fecha,
    pa.municipio_codigo,
    ep.id                                                                       AS episodio_id,
    vi.id                                                                       AS visita_id,
    vi.inicio_en  AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time'    AS visita_inicio_col,
    vi.paso_actual,
    ev.clase                                                                    AS evento,
    ev.sucedido_en AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time'   AS evento_col,
    CONCAT_WS(' | ',
        IIF(si.evento_id IS NULL, NULL, CONCAT('Signos: TA ', si.tas, '/', si.tad, ' FC ', si.fc,
            ' FR ', si.fr, ' T ', si.temperatura, ' SpO2 ', si.spo2,
            ' Peso ', si.peso_kg, ' kg Talla ', si.talla_cm, ' cm')),
        IIF(ao.evento_id IS NULL, NULL, CONCAT('Antecedentes: G', ao.gestaciones, ' P', ao.partos,
            ' C', ao.cesareas, ' A', ao.abortos, ' NV', ao.nacidos_vivos)),
        IIF(rg.evento_id IS NULL, NULL, CONCAT('Riesgo: ', rg.riesgo, ' ruta ', rg.ruta,
            ' controles ', rg.controles_previstos)),
        IIF(da.evento_id IS NULL, NULL, CONCAT('Datacion: EG ', da.eg_total_dias / 7, 's ',
            da.eg_total_dias % 7, 'd FPP ', da.fpp, ' (', da.metodo, ')')),
        IIF(nu.evento_id IS NULL, NULL, CONCAT('Nutricion: IMC ', nu.imc, ' ', nu.clasificacion,
            ' meta ', nu.meta_total_kg, ' kg')),
        IIF(ex.evento_id IS NULL, NULL, CONCAT('Exposicion: ABO ', ex.grupo_abo, ex.rh,
            IIF(ex.alergia_penicilina = 1, ' alergia penicilina', ''))),
        IIF(cv.evento_id IS NULL, NULL, CONCAT('Evaluacion ', cv.modulo, ': ', cv.clasificacion,
            IIF(cv.conducta IS NULL, '', CONCAT(' / conducta: ', cv.conducta)))),
        IIF(bi.evento_id IS NULL, NULL, CONCAT('Bienestar: AU ', bi.altura_uterina_cm, ' cm FCF ',
            bi.fcf_lpm, ' presentacion ', bi.presentacion)),
        IIF(co.evento_id IS NULL, NULL, CONCAT('Confirmacion: ', co.confirmado, ' ', co.intencion)),
        IIF(ci.evento_id IS NULL, NULL, CONCAT('Cierre: proxima cita ', ci.proxima_cita_fecha)),
        sel.opciones
    )                                                                           AS detalle,
    al.alertas
FROM dbo.mat_paciente AS pa
JOIN dbo.mat_episodio AS ep ON ep.paciente_id = pa.id
JOIN dbo.mat_visita   AS vi ON vi.episodio_id = ep.id
JOIN dbo.mat_evento   AS ev ON ev.visita_id   = vi.id
LEFT JOIN dbo.mat_signos                 AS si ON si.evento_id = ev.id
LEFT JOIN dbo.mat_antecedente_obstetrico AS ao ON ao.evento_id = ev.id
LEFT JOIN dbo.mat_cpn_riesgo             AS rg ON rg.evento_id = ev.id
LEFT JOIN dbo.mat_cpn_datacion           AS da ON da.evento_id = ev.id
LEFT JOIN dbo.mat_cpn_nutricion          AS nu ON nu.evento_id = ev.id
LEFT JOIN dbo.mat_cpn_exposicion         AS ex ON ex.evento_id = ev.id
LEFT JOIN dbo.mat_cpn_evaluacion         AS cv ON cv.evento_id = ev.id
LEFT JOIN dbo.mat_cpn_bienestar          AS bi ON bi.evento_id = ev.id
LEFT JOIN dbo.mat_cpn_confirmacion       AS co ON co.evento_id = ev.id
LEFT JOIN dbo.mat_cpn_cierre_visita      AS ci ON ci.evento_id = ev.id
OUTER APPLY (
    SELECT STRING_AGG(CONCAT(s.dominio, '=', s.opcion_codigo, IIF(s.respuesta = 0, ' (no)', '')), ', ')
           AS opciones
    FROM dbo.mat_seleccion AS s
    WHERE s.evento_id = ev.id
) AS sel
OUTER APPLY (
    SELECT STRING_AGG(CONCAT(a.codigo, ' (', a.gravedad, ')'), ', ') AS alertas
    FROM dbo.mat_alerta AS a
    WHERE a.evento_id = ev.id
) AS al
ORDER BY pa.creado_en DESC, vi.inicio_en, ev.sucedido_en;
