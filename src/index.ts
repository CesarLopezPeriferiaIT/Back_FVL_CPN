/**
 * Process entrypoint booting Back_FVL_CPN from validated environment variables,
 * automatically connecting to SQL Server 2022 when DB_PASSWORD is provided or
 * using in-memory repositories for local development without a database.
 *
 * @author Arquitectura Software FVL
 * @version 1.3.0
 */

import 'dotenv/config';
import { readFileSync } from 'node:fs';

import { createApp } from './app.js';
import { createCryptoKeysService } from './application/crypto-keys-service.js';
import { createGovernanceService } from './application/governance-service.js';
import { createRulesService } from './application/rules-service.js';
import { createSyncService } from './application/sync-service.js';
import { loadConfig } from './config/env.js';
import { resolveServerKeys } from './config/pgp-key-source.js';
import { createJwksKeySource } from './infrastructure/auth/jwks-key-source.js';
import { createJwtTokenVerifier } from './infrastructure/auth/jwt-token-verifier.js';
import { createMssqlApiKeyVerifier } from './infrastructure/auth/mssql-api-key-verifier.js';
import { createMssqlUserRoleResolver } from './infrastructure/auth/mssql-user-role-resolver.js';
import { createOpenPgpPayloadCrypto } from './infrastructure/crypto/openpgp-payload-crypto.js';
import { createMssqlPool } from './infrastructure/db/mssql-pool.js';
import { createMssqlGovernanceRepository } from './infrastructure/governance/mssql-governance-repository.js';
import {
  createMssqlRulesTextSource,
  createRulesCatalogRepository,
} from './infrastructure/rules/mssql-rules-catalog-repository.js';
import { createMemorySyncRepository } from './infrastructure/sync/memory-sync-repository.js';
import { createMssqlSyncRepository } from './infrastructure/sync/mssql-sync-repository.js';
import { createLogger } from './shared/logger.js';

const bootstrap = async (): Promise<void> => {
  const config = loadConfig();
  const logger = createLogger();

  const keys = resolveServerKeys(config, (path) => readFileSync(path, 'utf8'));
  if (keys.length === 0) {
    logger.warn('Sin llave OpenPGP configurada: /sync/push-batch rechazara los lotes cifrados.');
  }

  const useSqlServer = Boolean(config.db.password);
  const pool = useSqlServer ? await createMssqlPool(config.db) : null;

  const payloadCrypto = createOpenPgpPayloadCrypto(keys);
  // Motor de reglas: la base es la única fuente. Usuario de solo lectura si está configurado.
  const rulesPool =
    pool && config.rulesDb ? await createMssqlPool({ ...config.db, ...config.rulesDb }) : pool;
  if (!rulesPool) {
    logger.warn(
      'Sin base de datos: /rules respondera "motor no disponible" y la app usara su version local.',
    );
  } else if (!config.rulesDb) {
    logger.warn(
      'CPN_RULES_SQL_USER no configurado: el motor de reglas se lee con el usuario general.',
    );
  }
  const rulesRepo = createRulesCatalogRepository({
    readText: rulesPool ? createMssqlRulesTextSource(rulesPool) : async () => null,
    onUnavailable: (reason) => logger.warn('Motor de reglas CPN no disponible', { reason }),
  });
  const syncService = createSyncService({
    repository: pool ? createMssqlSyncRepository(pool) : createMemorySyncRepository(),
    nowIso: () => new Date().toISOString(),
  });
  const governanceService = createGovernanceService({
    nowIso: () => new Date().toISOString(),
    ...(pool ? { repository: createMssqlGovernanceRepository(pool) } : {}),
  });

  if (config.jwtSecret) {
    logger.warn(
      config.jwtJwksUrl
        ? 'JWT_SECRET sigue definido: retirelo cuando el Login firme solo con RS256.'
        : 'JWT_JWKS_URL no configurado: los tokens RS256 del Login se rechazaran.',
    );
  }

  const app = createApp({
    config,
    logger,
    apiKeyVerifier: pool
      ? createMssqlApiKeyVerifier(pool)
      : {
          verifyApiKey: async (rawKey) =>
            Boolean(config.devStaticApiKey) && rawKey === config.devStaticApiKey,
        },
    tokenVerifier: createJwtTokenVerifier({
      ...(config.jwtJwksUrl
        ? {
            jwks: createJwksKeySource({
              url: config.jwtJwksUrl,
              onUnavailable: (reason) => logger.warn('JWKS del Login no disponible', { reason }),
            }),
          }
        : {}),
      ...(config.jwtSecret ? { secret: config.jwtSecret } : {}),
      issuer: config.jwtIssuer,
      audience: config.jwtAudience,
      // Los tokens del Login no traen el rol: se lee de dbo.usuario.codigo_rol.
      ...(pool ? { roleResolver: createMssqlUserRoleResolver(pool) } : {}),
    }),
    payloadCrypto,
    cryptoKeysService: createCryptoKeysService({ payloadCrypto }),
    rulesService: createRulesService({ repository: rulesRepo }),
    syncService,
    governanceService,
  });

  app.listen(config.port, '0.0.0.0', () => {
    logger.info('Back_FVL_CPN listening', {
      host: '0.0.0.0',
      port: config.port,
      ambiente: config.ambiente,
      apiVersion: config.apiVersion,
      persistence: pool ? 'mssql' : 'memory',
    });
  });
};

void bootstrap().catch((error: unknown) => {
  process.stderr.write(
    `${JSON.stringify({ level: 'error', message: 'Fatal startup error', error: error instanceof Error ? error.message : String(error) })}\n`,
  );
  process.exit(1);
});
