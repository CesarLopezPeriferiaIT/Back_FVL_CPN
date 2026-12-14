-- ============================================================================
-- 05-semilla-cpn.sql
-- Semilla complementaria idempotente 100% alineada con General_creacion_base_datos.sql
-- Base de datos: BD_CONTROL_PRENATAL.dbo (SQL Server 2022)
-- Orden canonico:
--   1. General_creacion_base_datos.sql (@legadas = 0)
--   2. 02-catalogos-geograficos.sql
--   3. 03-catalogo-rol.sql
--   4. 04-usuario-catalogos.sql
--   5. General_catalogos_iniciales.sql
--   6. 05-semilla-cpn.sql
-- ============================================================================

SET NOCOUNT ON;
GO

-- 1. Dominio CPN_DESENLACE en dbo.mat_opcion ([dominio], [codigo], [etiqueta], [fuente])
MERGE [dbo].[mat_opcion] AS tgt
USING (
  VALUES
    ('CPN_DESENLACE', 'PARTO_VAGINAL',        N'Parto vaginal',        N'PRD_CPN_2026'),
    ('CPN_DESENLACE', 'CESAREA',              N'Cesarea',              N'PRD_CPN_2026'),
    ('CPN_DESENLACE', 'ABORTO',               N'Aborto',               N'PRD_CPN_2026'),
    ('CPN_DESENLACE', 'MORTINATO',            N'Mortinato',            N'PRD_CPN_2026'),
    ('CPN_DESENLACE', 'REMISION_EXTERNA',     N'Remision externa',     N'PRD_CPN_2026'),
    ('CPN_DESENLACE', 'PERDIDA_SEGUIMIENTO',  N'Perdida seguimiento',  N'PRD_CPN_2026')
) AS src ([dominio], [codigo], [etiqueta], [fuente])
ON tgt.[dominio] = src.[dominio] AND tgt.[codigo] = src.[codigo]
WHEN NOT MATCHED THEN
  INSERT ([dominio], [codigo], [etiqueta], [fuente])
  VALUES (src.[dominio], src.[codigo], src.[etiqueta], src.[fuente]);
GO

-- 2. Version inicial de terminos y condiciones (Ley 1581 de 2012, huella binary(32))
IF NOT EXISTS (SELECT 1 FROM [dbo].[mat_termino_version] WHERE [version] = N'1.0.0')
BEGIN
  INSERT INTO [dbo].[mat_termino_version] ([id], [version], [vigente_desde], [documento_uri], [huella])
  VALUES (
    NEWID(),
    N'1.0.0',
    SYSDATETIMEOFFSET(),
    N'https://fvl.org.co/cpn/terminos/v1.0.0',
    0xE3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855
  );
END;
GO

-- 3. Rol de minimo privilegio rl_cpn_app (sin ALTER/DROP/TRUNCATE; mat_auditoria y mat_evento solo SELECT/INSERT)
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'rl_cpn_app' AND type = 'R')
BEGIN
  CREATE ROLE [rl_cpn_app];
END;
GO

GRANT SELECT, UPDATE ON [dbo].[api_key] TO [rl_cpn_app];
GRANT SELECT, INSERT ON [dbo].[mat_auditoria] TO [rl_cpn_app];
GRANT SELECT, INSERT ON [dbo].[mat_evento] TO [rl_cpn_app];
GRANT SELECT, INSERT, UPDATE ON [dbo].[mat_sync_operacion] TO [rl_cpn_app];
GRANT SELECT, INSERT, UPDATE ON [dbo].[mat_paciente] TO [rl_cpn_app];
GRANT SELECT, INSERT, UPDATE ON [dbo].[mat_gestacion] TO [rl_cpn_app];
GRANT SELECT, INSERT, UPDATE ON [dbo].[mat_episodio] TO [rl_cpn_app];
GRANT SELECT, INSERT, UPDATE ON [dbo].[mat_visita] TO [rl_cpn_app];
GRANT SELECT, INSERT, UPDATE ON [dbo].[mat_alerta] TO [rl_cpn_app];
GRANT SELECT, INSERT, UPDATE ON [dbo].[mat_remision] TO [rl_cpn_app];
GRANT SELECT, INSERT, UPDATE ON [dbo].[mat_desenlace] TO [rl_cpn_app];
GRANT SELECT, INSERT, UPDATE ON [dbo].[mat_cpn_sivigila] TO [rl_cpn_app];
GRANT SELECT, INSERT ON [dbo].[mat_cpn_exportacion] TO [rl_cpn_app];
GRANT SELECT, INSERT ON [dbo].[mat_termino_aceptacion] TO [rl_cpn_app];
GRANT SELECT ON [dbo].[mat_termino_version] TO [rl_cpn_app];
GRANT SELECT ON [dbo].[mat_parametro_version] TO [rl_cpn_app];
GRANT SELECT ON [dbo].[mat_parametro_valor] TO [rl_cpn_app];
GRANT SELECT ON [dbo].[mat_municipio_endemia] TO [rl_cpn_app];
GRANT SELECT ON [dbo].[mat_contenido_version] TO [rl_cpn_app];
GRANT SELECT ON [dbo].[mat_permiso_rol] TO [rl_cpn_app];
GO
