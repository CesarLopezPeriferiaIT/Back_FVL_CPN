/**
 * SQL Server implementation of UserRoleResolverPort reading the role of an
 * active user (estado = 'A') from dbo.usuario.codigo_rol, the table owned by
 * Back_FVL_Login in the shared BD_CONTROL_PRENATAL database.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import sql from 'mssql';

import type { UserRoleResolverPort } from '../../domain/ports.js';

const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const createMssqlUserRoleResolver = (pool: sql.ConnectionPool): UserRoleResolverPort => ({
  resolveRoleCode: async (userId: string): Promise<number | null> => {
    // El Login emite el sub como UNIQUEIDENTIFIER; otro formato no corresponde a ningún usuario.
    if (!GUID_PATTERN.test(userId)) {
      return null;
    }
    const result = await pool
      .request()
      .input('uuid', sql.UniqueIdentifier, userId)
      .query<{ readonly codigo_rol: number }>(
        `SELECT codigo_rol
         FROM dbo.usuario
         WHERE uuid = @uuid AND estado = 'A'`,
      );
    const row = result.recordset[0];
    return row ? row.codigo_rol : null;
  },
});
