/**
 * SQL Server 2022 connection pool factory with encrypted TDS transport and
 * least-privilege application credentials.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import sql from 'mssql';

import type { AppConfig } from '../../config/env.js';

export const createMssqlPool = async (dbConfig: AppConfig['db']): Promise<sql.ConnectionPool> => {
  const pool = new sql.ConnectionPool({
    server: dbConfig.server,
    port: dbConfig.port,
    database: dbConfig.database,
    user: dbConfig.user,
    password: dbConfig.password,
    options: {
      encrypt: dbConfig.encrypt,
      trustServerCertificate: dbConfig.trustServerCertificate,
      enableArithAbort: true,
    },
    pool: {
      max: 10,
      min: 1,
      idleTimeoutMillis: 30_000,
    },
    connectionTimeout: 10_000,
    requestTimeout: 15_000,
  });

  await pool.connect();
  return pool;
};
