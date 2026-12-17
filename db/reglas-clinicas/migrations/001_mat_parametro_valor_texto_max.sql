-- ============================================================================
-- 001_mat_parametro_valor_texto_max.sql
-- Motor de reglas parametrico CPN · requisito de tabla (una vez por ambiente).
--
-- 1. Amplia mat_parametro_valor.texto de NVARCHAR(350) a NVARCHAR(MAX): el
--    motor CPN v1.2.0 ocupa cerca de 200 000 caracteres.
-- 2. Crea CK_mat_parametro_valor_2: el paquete CPN.REGLAS.PAQUETE debe ser JSON.
--    Si otra app ya creo la restriccion sin el codigo de CPN, el script se
--    detiene y pide sumarlo (lineamientos, seccion Almacenamiento).
--
-- Idempotente: se puede ejecutar varias veces. Base: BD_CONTROL_PRENATAL.
-- Ejecuta: DBA con un usuario administrador.
-- ============================================================================

SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF DB_NAME() <> N'BD_CONTROL_PRENATAL'
    THROW 51101, N'Conectese a BD_CONTROL_PRENATAL antes de ejecutar este script.', 1;
GO

IF OBJECT_ID(N'dbo.mat_parametro_valor', N'U') IS NULL
    THROW 51102, N'No existe dbo.mat_parametro_valor: ejecute primero el DDL de FVL.', 1;
GO

-- 1. texto -> NVARCHAR(MAX). CK_mat_parametro_valor_1 usa la columna, asi que se
--    retira y se vuelve a crear igual dentro de la misma transaccion.
IF EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.mat_parametro_valor') AND name = N'texto' AND max_length <> -1
)
BEGIN
    BEGIN TRANSACTION;

    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_mat_parametro_valor_1')
        ALTER TABLE dbo.mat_parametro_valor DROP CONSTRAINT CK_mat_parametro_valor_1;

    ALTER TABLE dbo.mat_parametro_valor ALTER COLUMN texto NVARCHAR(MAX) NULL;

    ALTER TABLE dbo.mat_parametro_valor WITH CHECK ADD CONSTRAINT CK_mat_parametro_valor_1
        CHECK ((numero IS NULL AND texto IS NOT NULL) OR (numero IS NOT NULL AND texto IS NULL));

    COMMIT TRANSACTION;
    PRINT N'texto ampliado a NVARCHAR(MAX).';
END
ELSE
    PRINT N'texto ya es NVARCHAR(MAX): sin cambios.';
GO

-- 2. Restriccion de JSON para el paquete del motor CPN.
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_mat_parametro_valor_2')
BEGIN
    ALTER TABLE dbo.mat_parametro_valor WITH CHECK ADD CONSTRAINT CK_mat_parametro_valor_2
        CHECK (codigo NOT IN ('CPN.REGLAS.PAQUETE') OR ISJSON(texto) = 1);
    PRINT N'CK_mat_parametro_valor_2 creada para CPN.REGLAS.PAQUETE.';
END
ELSE IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_mat_parametro_valor_2' AND definition LIKE N'%CPN.REGLAS.PAQUETE%'
)
    THROW 51103, N'CK_mat_parametro_valor_2 ya existe sin CPN.REGLAS.PAQUETE: recreela sumando ese codigo a la lista existente.', 1;
ELSE
    PRINT N'CK_mat_parametro_valor_2 ya incluye CPN.REGLAS.PAQUETE: sin cambios.';
GO

-- Verificacion
SELECT c.max_length AS texto_max_length,
       (SELECT COUNT(*) FROM sys.check_constraints
        WHERE parent_object_id = OBJECT_ID(N'dbo.mat_parametro_valor')) AS restricciones_check
FROM sys.columns c
WHERE c.object_id = OBJECT_ID(N'dbo.mat_parametro_valor') AND c.name = N'texto';
GO
