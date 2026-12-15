-- ============================================================================
-- 00-diagnostico-sync-cpn.sql
-- Diagnostico SOLO LECTURA: que le falta a BD_CONTROL_PRENATAL para que
-- Back_FVL_CPN guarde la sincronizacion. No modifica nada.
-- Ejecutar conectado a la base que usa Back_FVL_Login (RDS).
-- ============================================================================
SET NOCOUNT ON;

-- 1. Tablas que usa el servicio y no existen (esperado: ninguna fila).
SELECT v.tabla AS tabla_faltante
FROM (VALUES ('api_key'),('usuario'),('mat_alerta'),('mat_antecedente_obstetrico'),('mat_auditoria'),
             ('mat_contenido_version'),('mat_cpn_bienestar'),('mat_cpn_cierre_visita'),('mat_cpn_confirmacion'),
             ('mat_cpn_datacion'),('mat_cpn_ecografia'),('mat_cpn_evaluacion'),('mat_cpn_exposicion'),
             ('mat_cpn_nutricion'),('mat_cpn_riesgo'),('mat_cpn_sivigila'),('mat_cpn_vacuna'),('mat_desenlace'),
             ('mat_episodio'),('mat_evento'),('mat_gestacion'),('mat_monitoria_fetal'),('mat_opcion'),
             ('mat_paciente'),('mat_parametro_version'),('mat_reanimacion_fetal'),('mat_resultado_prueba'),
             ('mat_seleccion'),('mat_signos'),('mat_sync_operacion'),('mat_termino_aceptacion'),
             ('mat_termino_version'),('mat_visita')) AS v(tabla)
WHERE OBJECT_ID(N'dbo.' + v.tabla, N'U') IS NULL;

-- 2. Rol de la aplicacion y sus miembros (esperado: el rol existe y el usuario SQL del CPN es miembro).
SELECT r.name AS rol, m.name AS miembro
FROM sys.database_principals AS r
LEFT JOIN sys.database_role_members AS rm ON rm.role_principal_id = r.principal_id
LEFT JOIN sys.database_principals AS m ON m.principal_id = rm.member_principal_id
WHERE r.name = N'rl_cpn_app';

-- 3. Permisos que faltan al rol (esperado: ninguna fila tras 05 y 06).
SELECT n.tabla, n.permiso AS permiso_faltante
FROM (VALUES
  ('api_key','SELECT'),('api_key','UPDATE'),
  ('mat_auditoria','SELECT'),('mat_auditoria','INSERT'),
  ('mat_evento','SELECT'),('mat_evento','INSERT'),
  ('mat_sync_operacion','SELECT'),('mat_sync_operacion','INSERT'),
  ('mat_paciente','SELECT'),('mat_paciente','INSERT'),('mat_paciente','UPDATE'),
  ('mat_gestacion','SELECT'),('mat_gestacion','INSERT'),('mat_gestacion','UPDATE'),
  ('mat_episodio','SELECT'),('mat_episodio','INSERT'),('mat_episodio','UPDATE'),
  ('mat_visita','SELECT'),('mat_visita','INSERT'),('mat_visita','UPDATE'),
  ('mat_alerta','SELECT'),('mat_alerta','INSERT'),('mat_alerta','UPDATE'),
  ('mat_desenlace','SELECT'),('mat_desenlace','INSERT'),
  ('mat_cpn_sivigila','SELECT'),('mat_cpn_sivigila','INSERT'),('mat_cpn_sivigila','UPDATE'),
  ('mat_termino_aceptacion','SELECT'),('mat_termino_aceptacion','INSERT'),
  ('mat_termino_version','SELECT'),('mat_parametro_version','SELECT'),('mat_contenido_version','SELECT'),
  ('mat_opcion','SELECT'),('mat_seleccion','SELECT'),('mat_seleccion','INSERT'),
  ('mat_cpn_confirmacion','INSERT'),('mat_cpn_datacion','INSERT'),('mat_antecedente_obstetrico','INSERT'),
  ('mat_signos','INSERT'),('mat_cpn_riesgo','INSERT'),('mat_cpn_nutricion','INSERT'),
  ('mat_cpn_evaluacion','INSERT'),('mat_resultado_prueba','INSERT'),('mat_cpn_exposicion','INSERT'),
  ('mat_cpn_ecografia','INSERT'),('mat_cpn_vacuna','INSERT'),('mat_cpn_bienestar','INSERT'),
  ('mat_monitoria_fetal','INSERT'),('mat_reanimacion_fetal','INSERT'),('mat_cpn_cierre_visita','INSERT')
) AS n(tabla, permiso)
WHERE NOT EXISTS (
  SELECT 1
  FROM sys.database_permissions AS p
  JOIN sys.database_principals AS r ON r.principal_id = p.grantee_principal_id
  WHERE r.name = N'rl_cpn_app' AND p.state IN ('G','W')
    AND p.major_id = OBJECT_ID(N'dbo.' + n.tabla) AND p.permission_name = n.permiso);

-- 4. Semillas que el servicio necesita.
SELECT 'parametro_version_0002' AS semilla, COUNT(*) AS filas
FROM dbo.mat_parametro_version WHERE id = '00000000-0000-4000-8000-000000000002' AND app = 'CPN'
UNION ALL SELECT 'termino_version', COUNT(*) FROM dbo.mat_termino_version
UNION ALL SELECT 'api_key_activas', COUNT(*) FROM dbo.api_key WHERE revocado = 0
UNION ALL SELECT 'usuarios', COUNT(*) FROM dbo.usuario;

-- 5. Catalogos que usa el mapeo (esperado: todos con filas).
SELECT d.dominio, COUNT(o.codigo) AS opciones
FROM (VALUES ('CPN_DESENLACE'),('PRUEBA'),('VACUNA'),('CPN_CRONICAS'),('CPN_ANTECEDENTES'),
             ('CPN_COMPLICACIONES'),('CPN_EGB_RIESGO'),('CPN_HEPB_RIESGO'),('CPN_MALARIA_GRAVEDAD')) AS d(dominio)
LEFT JOIN dbo.mat_opcion AS o ON o.dominio = d.dominio
GROUP BY d.dominio
ORDER BY d.dominio;
