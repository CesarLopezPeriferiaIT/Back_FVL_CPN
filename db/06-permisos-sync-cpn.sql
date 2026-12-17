-- ============================================================================
-- 06-permisos-sync-cpn.sql
-- Permisos que necesita rl_cpn_app para guardar la sincronizacion en las tablas
-- clinicas (detalle de pantallas P01-P25). Complementa 05-semilla-cpn.sql.
-- Idempotente: GRANT repetido no falla. Solo SELECT e INSERT (sin UPDATE ni
-- DELETE) en tablas de detalle: son hechos clinicos inmutables.
-- Base de datos: BD_CONTROL_PRENATAL.dbo (SQL Server 2022)
-- Orden: ejecutar despues de 05-semilla-cpn.sql.
-- ============================================================================

SET NOCOUNT ON;
GO

IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'rl_cpn_app' AND type = 'R')
    THROW 51061, N'Ejecute primero 05-semilla-cpn.sql (crea el rol rl_cpn_app).', 1;
GO

-- Catalogo de opciones: el servicio solo guarda selecciones con codigo existente.
GRANT SELECT ON [dbo].[mat_opcion] TO [rl_cpn_app];

-- Selecciones de casillas (crónicas, antecedentes, complicaciones, EGB, hepatitis B, malaria).
GRANT SELECT, INSERT ON [dbo].[mat_seleccion] TO [rl_cpn_app];

-- Detalle clinico por pantalla.
GRANT SELECT, INSERT ON [dbo].[mat_cpn_confirmacion] TO [rl_cpn_app];        -- P01
GRANT SELECT, INSERT ON [dbo].[mat_cpn_datacion] TO [rl_cpn_app];            -- P01
GRANT SELECT, INSERT ON [dbo].[mat_antecedente_obstetrico] TO [rl_cpn_app];  -- P02
GRANT SELECT, INSERT ON [dbo].[mat_signos] TO [rl_cpn_app];                  -- P02, P05, P17
GRANT SELECT, INSERT ON [dbo].[mat_cpn_riesgo] TO [rl_cpn_app];              -- P03
GRANT SELECT, INSERT ON [dbo].[mat_cpn_nutricion] TO [rl_cpn_app];           -- P05
GRANT SELECT, INSERT ON [dbo].[mat_cpn_evaluacion] TO [rl_cpn_app];          -- P06-P18, P22
GRANT SELECT, INSERT ON [dbo].[mat_resultado_prueba] TO [rl_cpn_app];        -- P07-P17, P22
GRANT SELECT, INSERT ON [dbo].[mat_cpn_exposicion] TO [rl_cpn_app];          -- P07, P09, P12, P13, P15
GRANT SELECT, INSERT ON [dbo].[mat_cpn_ecografia] TO [rl_cpn_app];           -- P19
GRANT SELECT, INSERT ON [dbo].[mat_cpn_vacuna] TO [rl_cpn_app];              -- P20
GRANT SELECT, INSERT ON [dbo].[mat_cpn_bienestar] TO [rl_cpn_app];           -- P21
GRANT SELECT, INSERT ON [dbo].[mat_monitoria_fetal] TO [rl_cpn_app];         -- P21, P23
GRANT SELECT, INSERT ON [dbo].[mat_reanimacion_fetal] TO [rl_cpn_app];       -- P23
GRANT SELECT, INSERT ON [dbo].[mat_cpn_cierre_visita] TO [rl_cpn_app];       -- P25
GO

-- Verificacion: debe listar 17 tablas con permisos nuevos.
SELECT o.name AS tabla, STRING_AGG(p.permission_name, '/') AS permisos
FROM sys.database_permissions AS p
JOIN sys.database_principals AS r ON r.principal_id = p.grantee_principal_id
JOIN sys.objects AS o ON o.object_id = p.major_id
WHERE r.name = N'rl_cpn_app'
  AND o.name IN (N'mat_opcion', N'mat_seleccion', N'mat_cpn_confirmacion', N'mat_cpn_datacion',
                 N'mat_antecedente_obstetrico', N'mat_signos', N'mat_cpn_riesgo', N'mat_cpn_nutricion',
                 N'mat_cpn_evaluacion', N'mat_resultado_prueba', N'mat_cpn_exposicion',
                 N'mat_cpn_ecografia', N'mat_cpn_vacuna', N'mat_cpn_bienestar',
                 N'mat_monitoria_fetal', N'mat_reanimacion_fetal', N'mat_cpn_cierre_visita')
GROUP BY o.name
ORDER BY o.name;
GO
