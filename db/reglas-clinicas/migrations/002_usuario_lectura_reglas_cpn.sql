-- ============================================================================
-- 002_usuario_lectura_reglas_cpn.sql
-- Usuario SQL del backend de reglas CPN: solo SELECT sobre mat_parametro_valor
-- (lineamientos, seccion Seguridad y permisos). La carga del motor la hace el
-- DBA con un usuario administrador; este usuario no puede escribir.
--
-- ANTES DE EJECUTAR: reemplace <CONTRASENA_SEGURA> por una contrasena nueva
-- (no use $(VAR): muchos clientes SQL no reemplazan variables). Guardela en el
-- gestor de secretos y en CPN_RULES_SQL_PASSWORD del backend; nunca en git.
--
-- Dos partes: la PARTE A en master y la PARTE B en BD_CONTROL_PRENATAL.
-- Idempotente. Ejecuta: DBA.
-- ============================================================================

-- ---------------------------------------------------------------- PARTE A
USE master;
GO

IF N'<CONTRASENA_SEGURA>' = N'<CONTRASENA' + N'_SEGURA>'
    THROW 51201, N'Reemplace <CONTRASENA_SEGURA> por la contrasena del usuario de reglas antes de ejecutar.', 1;
GO

IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'usr_cpn_reglas_lectura')
    CREATE LOGIN [usr_cpn_reglas_lectura] WITH PASSWORD = N'<CONTRASENA_SEGURA>',
        DEFAULT_DATABASE = [BD_CONTROL_PRENATAL], CHECK_POLICY = ON;
GO

-- ---------------------------------------------------------------- PARTE B
USE BD_CONTROL_PRENATAL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'usr_cpn_reglas_lectura')
    CREATE USER [usr_cpn_reglas_lectura] FOR LOGIN [usr_cpn_reglas_lectura];
GO

-- Unico permiso: leer la fila del paquete.
GRANT SELECT ON [dbo].[mat_parametro_valor] TO [usr_cpn_reglas_lectura];
GO

-- Verificacion: debe mostrar solo SELECT sobre mat_parametro_valor.
SELECT pr.name AS usuario, pe.permission_name, OBJECT_NAME(pe.major_id) AS objeto
FROM sys.database_permissions pe
JOIN sys.database_principals pr ON pr.principal_id = pe.grantee_principal_id
WHERE pr.name = N'usr_cpn_reglas_lectura' AND pe.class = 1;
GO
