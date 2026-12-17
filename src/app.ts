/**
 * Express 5 application factory for Back_FVL_CPN with injected hexagonal
 * dependencies, security headers, health probe, and centralized error handling.
 *
 * @author Arquitectura Software FVL
 * @version 1.1.0
 */

import express, { type Express } from 'express';

import type { CryptoKeysService } from './application/crypto-keys-service.js';
import type { GovernanceService } from './application/governance-service.js';
import type { RulesService } from './application/rules-service.js';
import type { SyncService } from './application/sync-service.js';
import type { AppConfig } from './config/env.js';
import type {
  ApiKeyVerifierPort,
  PayloadCryptoPort,
  TokenVerifierPort,
} from './domain/ports.js';
import { responderError, responderOk } from './http/http-response.js';
import { createOpenApiDocsRouter } from './http/middlewares/openapi-docs.js';
import {
  createErrorHandler,
  createSecurityMiddlewares,
} from './http/middlewares/security.js';
import { createRequestLogger } from './http/middlewares/request-logger.js';
import { createApiRoutes } from './http/routes/index.js';
import type { Logger } from './shared/logger.js';

export type AppDeps = {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly apiKeyVerifier: ApiKeyVerifierPort;
  readonly tokenVerifier: TokenVerifierPort;
  readonly payloadCrypto: PayloadCryptoPort;
  readonly cryptoKeysService: CryptoKeysService;
  readonly rulesService: RulesService;
  readonly syncService?: SyncService;
  readonly governanceService?: GovernanceService;
};

export const createApp = (deps: AppDeps): Express => {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', deps.config.trustedProxyCidrs);

  for (const middleware of createSecurityMiddlewares(deps.config.corsAllowedOrigins)) {
    app.use(middleware);
  }
  app.use(createRequestLogger(deps.logger));
  app.use(express.json({ limit: '2mb' }));
  app.use(createOpenApiDocsRouter(deps.config));

  app.get('/', (_req, res) => {
    responderOk(res, 'Servicio CPN disponible.', {
      servicio: 'cpn',
      version: deps.config.apiVersion,
      ambiente: deps.config.ambiente,
    });
  });

  app.get('/health', (_req, res) => {
    responderOk(res, 'Servicio saludable.', {
      estado: 'ok',
      servicio: 'cpn',
      ambiente: deps.config.ambiente,
      version: deps.config.apiVersion,
    });
  });

  const basePath = `/backend/${deps.config.ambiente}/v${deps.config.apiVersion}`;
  app.use(
    basePath,
    createApiRoutes({
      apiKeyVerifier: deps.apiKeyVerifier,
      tokenVerifier: deps.tokenVerifier,
      payloadCrypto: deps.payloadCrypto,
      cryptoKeysService: deps.cryptoKeysService,
      rulesService: deps.rulesService,
      ...(deps.syncService ? { syncService: deps.syncService } : {}),
      ...(deps.governanceService ? { governanceService: deps.governanceService } : {}),
    }),
  );

  app.use((_req, res) => {
    responderError(res, 404, 'NOT_FOUND', 'Ruta no encontrada.');
  });

  app.use(createErrorHandler(deps.logger));
  return app;
};
