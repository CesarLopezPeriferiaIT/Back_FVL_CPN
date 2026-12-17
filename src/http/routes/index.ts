/**
 * Express router assembling public key discovery, rules distribution, and
 * future clinical sync endpoints under /backend/{ambiente}/v{apiVersion}.
 *
 * @author Arquitectura Software FVL
 * @version 1.1.0
 */

import { Router } from 'express';

import type { CryptoKeysService } from '../../application/crypto-keys-service.js';
import type { GovernanceService } from '../../application/governance-service.js';
import type { RulesService } from '../../application/rules-service.js';
import type { SyncService } from '../../application/sync-service.js';
import type {
  ApiKeyVerifierPort,
  PayloadCryptoPort,
  TokenVerifierPort,
} from '../../domain/ports.js';
import { responderOk } from '../http-response.js';
import {
  createRequireApiKey,
  createRequireJwt,
  requirePermission,
} from '../middlewares/security.js';
import { createGovernanceRoutes } from './governance-routes.js';
import { createSyncRoutes } from './sync-routes.js';

export type ApiRoutesDeps = {
  readonly apiKeyVerifier: ApiKeyVerifierPort;
  readonly tokenVerifier: TokenVerifierPort;
  readonly payloadCrypto: PayloadCryptoPort;
  readonly cryptoKeysService: CryptoKeysService;
  readonly rulesService: RulesService;
  readonly syncService?: SyncService;
  readonly governanceService?: GovernanceService;
};

export const createApiRoutes = (deps: ApiRoutesDeps): Router => {
  const router = Router();
  const requireApiKey = createRequireApiKey(deps.apiKeyVerifier);
  const requireJwt = createRequireJwt(deps.tokenVerifier);

  router.get('/crypto/get-public-keys', requireApiKey, (_req, res) => {
    responderOk(res, 'Public keys retrieved', {
      keys: deps.cryptoKeysService.listPublicKeys(),
    });
  });

  router.get(
    '/rules/get-active-version',
    requireApiKey,
    requireJwt,
    requirePermission('INGRESO_RIESGO', 'READ'),
    async (req, res) => {
      const appParam = typeof req.query.app === 'string' ? req.query.app : 'CPN';
      const meta = await deps.rulesService.getActiveVersionMeta(appParam);
      responderOk(res, 'Active rules metadata retrieved', meta);
    },
  );

  // Contrato de los lineamientos del motor paramétrico; /rules/* queda para apps ya instaladas.
  router.get(
    '/cpn/rule-sets/current',
    requireApiKey,
    requireJwt,
    requirePermission('INGRESO_RIESGO', 'READ'),
    async (req, res) => {
      const siteId = typeof req.query.siteId === 'string' ? req.query.siteId : '';
      responderOk(
        res,
        'Current rule set retrieved',
        await deps.rulesService.getCurrentRuleSet(siteId),
      );
    },
  );

  router.get(
    '/cpn/rule-sets/:ruleSetId',
    requireApiKey,
    requireJwt,
    requirePermission('INGRESO_RIESGO', 'READ'),
    async (req, res) => {
      const siteId = typeof req.query.siteId === 'string' ? req.query.siteId : '';
      const ruleSetId = String(req.params.ruleSetId);
      responderOk(
        res,
        'Rule set retrieved',
        await deps.rulesService.getRuleSetPackage(ruleSetId, siteId),
      );
    },
  );

  router.get(
    '/rules/get-bundle',
    requireApiKey,
    requireJwt,
    requirePermission('INGRESO_RIESGO', 'READ'),
    async (req, res) => {
      const appParam = typeof req.query.app === 'string' ? req.query.app : 'CPN';
      const version = typeof req.query.version === 'string' ? req.query.version : '';
      const bundle = await deps.rulesService.getRulesBundle(appParam, version);
      responderOk(res, 'Rules bundle retrieved', bundle);
    },
  );

  if (deps.syncService) {
    router.use(
      createSyncRoutes({
        apiKeyVerifier: deps.apiKeyVerifier,
        tokenVerifier: deps.tokenVerifier,
        payloadCrypto: deps.payloadCrypto,
        syncService: deps.syncService,
      }),
    );
  }

  if (deps.governanceService) {
    router.use(
      createGovernanceRoutes({
        apiKeyVerifier: deps.apiKeyVerifier,
        tokenVerifier: deps.tokenVerifier,
        governanceService: deps.governanceService,
      }),
    );
  }

  return router;
};
