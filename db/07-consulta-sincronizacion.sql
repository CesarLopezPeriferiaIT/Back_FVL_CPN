/*
 * Consulta de la informacion sincronizada desde AppMobile_FVL_CPN (solo lectura).
 * Las horas se guardan en UTC; aqui se muestran tambien en hora de Colombia.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

USE BD_CONTROL_PRENATAL;
GO

-- 1. Resumen: operaciones recibidas por tipo y estado
SELECT
    tipo_objeto,
    estado,
    COUNT(*) AS operaciones,
    MIN(recibido_en AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time') AS primera_col,
    MAX(recibido_en AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time') AS ultima_col
FROM dbo.mat_sync_operacion
GROUP BY tipo_objeto, estado
ORDER BY ultima_col DESC;

-- 2. Ultimas 50 operaciones (que llego, de quien y con que resultado)
SELECT TOP 50
    recibido_en AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time' AS recibido_col,
    tipo_objeto,
    objeto_id,
    estado,
    visita_id,
    usuario_id,
    instalacion_id,
    CONVERT(VARCHAR(16), version_resultado, 2) AS version_resultado_hex
FROM dbo.mat_sync_operacion
ORDER BY recibido_en DESC;

-- 3. Filas por tabla materializada (incluye las tablas de detalle por pantalla)
SELECT
    t.name AS tabla,
    SUM(p.rows) AS filas
FROM sys.tables AS t
JOIN sys.partitions AS p ON p.object_id = t.object_id AND p.index_id IN (0, 1)
WHERE t.name LIKE 'mat[_]%'
GROUP BY t.name
HAVING SUM(p.rows) > 0
ORDER BY t.name;

-- 4. Gestantes sincronizadas con su episodio y numero de visitas
SELECT
    pa.id AS paciente_id,
    pa.nacimiento_fecha,
    pa.municipio_codigo,
    pa.creado_en AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time' AS creado_col,
    ep.id AS episodio_id,
    ep.abierto_en AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time' AS episodio_abierto_col,
    ep.cerrado_en AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time' AS episodio_cerrado_col,
    COUNT(vi.id) AS visitas
FROM dbo.mat_paciente AS pa
LEFT JOIN dbo.mat_episodio AS ep ON ep.paciente_id = pa.id
LEFT JOIN dbo.mat_visita AS vi ON vi.episodio_id = ep.id
GROUP BY pa.id, pa.nacimiento_fecha, pa.municipio_codigo, pa.creado_en, ep.id, ep.abierto_en, ep.cerrado_en
ORDER BY pa.creado_en DESC;

-- 5. Visitas con sus eventos clinicos, signos vitales y alertas
SELECT
    vi.id AS visita_id,
    vi.inicio_en AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time' AS visita_inicio_col,
    vi.paso_actual,
    ev.clase AS evento,
    ev.sucedido_en AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time' AS evento_col,
    si.tas, si.tad, si.fc, si.fr, si.temperatura, si.spo2, si.peso_kg, si.talla_cm,
    al.codigo AS alerta,
    al.gravedad AS alerta_gravedad
FROM dbo.mat_visita AS vi
LEFT JOIN dbo.mat_evento AS ev ON ev.visita_id = vi.id
LEFT JOIN dbo.mat_signos AS si ON si.evento_id = ev.id
LEFT JOIN dbo.mat_alerta AS al ON al.evento_id = ev.id
ORDER BY vi.inicio_en DESC, ev.sucedido_en;

-- 6. Auditoria de la sincronizacion (ultimas 50 acciones)
SELECT TOP 50
    recibido_en AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time' AS recibido_col,
    accion,
    objeto_tipo,
    objeto_id,
    exito,
    usuario_id,
    visita_id
FROM dbo.mat_auditoria
ORDER BY recibido_en DESC;
