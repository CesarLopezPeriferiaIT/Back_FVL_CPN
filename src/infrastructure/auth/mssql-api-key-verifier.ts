/**
 * SQL Server implementation of ApiKeyVerifierPort validating SHA-256 key hashes
 * against dbo.api_key (revocado = 0) and updating ultimo_uso.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { createHash } from 'node:crypto';
import sql from 'mssql';

import type { ApiKeyVerifierPort } from '../../domain/ports.js';

export const createMssqlApiKeyVerifier = (pool: sql.ConnectionPool): ApiKeyVerifierPort => ({
  verifyApiKey: async (rawKey: string): Promise<boolean> => {
    const keyHash = createHash('sha256').update(rawKey, 'utf8').digest('hex');
    const result = await pool
      .request()
      .input('keyHash', sql.Char(64), keyHash)
      .query<{ readonly uuid: string }>(
        `SELECT uuid
         FROM dbo.api_key
         WHERE key_hash = @keyHash AND revocado = 0`,
      );
    const row = result.recordset[0];
    if (!row) {
      return false;
    }
    await pool
      .request()
      .input('uuid', sql.UniqueIdentifier, row.uuid)
      .query(`UPDATE dbo.api_key SET ultimo_uso = SYSUTCDATETIME() WHERE uuid = @uuid`)
      .catch(() => undefined);
    return true;
  },
});
