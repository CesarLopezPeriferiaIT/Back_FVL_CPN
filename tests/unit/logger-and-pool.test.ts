/**
 * Unit tests for structured JSON logger (secret/PII redaction) and SQL Server
 * connection pool factory.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.1
 */

import sql from 'mssql';
import { describe, expect, it, vi } from 'vitest';

import { createMssqlPool } from '../../src/infrastructure/db/mssql-pool.js';
import { createLogger } from '../../src/shared/logger.js';

describe('Structured JSON Logger', () => {
  it('writes info/warn to stdout and error to stderr while redacting sensitive keys', () => {
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    try {
      const logger = createLogger('cpn-test');
      logger.info('Boot', {
        port: 3002,
        password: 'secret-value',
        token: 'jwt-value',
        privateKey: 'priv-key',
      });
      logger.warn('Warning without meta');
      logger.error('Failure', { armoredCiphertext: 'PGP', code: 'ERR' });

      expect(stdoutSpy).toHaveBeenCalledTimes(2);
      expect(stderrSpy).toHaveBeenCalledTimes(1);

      const infoLine = String(stdoutSpy.mock.calls[0]?.[0]);
      expect(infoLine).toContain('[REDACTED]');
      expect(infoLine).not.toContain('secret-value');
      expect(infoLine).not.toContain('jwt-value');

      const errLine = String(stderrSpy.mock.calls[0]?.[0]);
      expect(errLine).toContain('[REDACTED]');
      expect(errLine).not.toContain('"PGP"');
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
    }
  });
});

describe('createMssqlPool', () => {
  it('constructs and connects an encrypted mssql ConnectionPool', async () => {
    const connectSpy = vi
      .spyOn(sql.ConnectionPool.prototype, 'connect')
      // Los tipos de mssql exponen también connect(callback): void, que es la sobrecarga que
      // toma spyOn; `never` encaja en ambas firmas sin alterar el comportamiento de la prueba.
      .mockResolvedValue({} as never);

    try {
      const pool = await createMssqlPool({
        server: 'localhost',
        port: 1433,
        database: 'BD_CONTROL_PRENATAL',
        user: 'usr_cpn_api',
        password: 'fictional-password',
        encrypt: true,
        trustServerCertificate: false,
      });
      expect(pool).toBeInstanceOf(sql.ConnectionPool);
      expect(connectSpy).toHaveBeenCalledTimes(1);
    } finally {
      connectSpy.mockRestore();
    }
  });
});
