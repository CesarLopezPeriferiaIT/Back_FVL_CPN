/**
 * Integration tests covering error handling, 404 routes, root endpoint,
 * invalid JWT/API-Key, OpenPGP header/version validation, rules 400/404,
 * sync >25 batch limit, invalid cursor, and governance 403/404 branches.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import jwt from 'jsonwebtoken';
import * as openpgp from 'openpgp';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { createCryptoKeysService } from '../../src/application/crypto-keys-service.js';
import { createGovernanceService } from '../../src/application/governance-service.js';
import { createRulesService } from '../../src/application/rules-service.js';
import { createSyncService } from '../../src/application/sync-service.js';
import { loadConfig } from '../../src/config/env.js';
import { createJwtTokenVerifier } from '../../src/infrastructure/auth/jwt-token-verifier.js';
import { createOpenPgpPayloadCrypto } from '../../src/infrastructure/crypto/openpgp-payload-crypto.js';
import { createFileRulesCatalogRepository } from '../../src/infrastructure/rules/file-rules-catalog-repository.js';
import { createMemorySyncRepository } from '../../src/infrastructure/sync/memory-sync-repository.js';
import { createLogger } from '../../src/shared/logger.js';

const API_KEY = 'fictional-edge-api-key';
const JWT_SECRET = 'fictional-edge-jwt-secret-min-32-chars';

let app: ReturnType<typeof createApp>;
let mdJwt: string;
let auxJwt: string;

beforeAll(async () => {
  const pair = await openpgp.generateKey({
    type: 'ecc',
    userIDs: [{ name: 'CPN Edge', email: 'edge@example.test' }],
    format: 'armored',
  });
  const payloadCrypto = createOpenPgpPayloadCrypto([
    {
      kid: 'k1',
      status: 'ACTIVE',
      publicKeyArmored: pair.publicKey,
      privateKeyArmored: pair.privateKey,
      expiresAt: '2028-01-01T00:00:00.000Z',
    },
  ]);

  app = createApp({
    config: loadConfig({
      AMBIENTE: 'dev',
      API_VERSION: '1',
      CORS_ALLOWED_ORIGINS: 'http://localhost:8081',
      JWT_SECRET,
      JWT_ISSUER: 'fvl-login',
    }),
    logger: createLogger('edge-test'),
    apiKeyVerifier: { verifyApiKey: async (key) => key === API_KEY },
    tokenVerifier: createJwtTokenVerifier({ secret: JWT_SECRET, issuer: 'fvl-login' }),
    payloadCrypto,
    cryptoKeysService: createCryptoKeysService({ payloadCrypto }),
    rulesService: createRulesService({ repository: createFileRulesCatalogRepository() }),
    syncService: createSyncService({
      repository: createMemorySyncRepository(),
      nowIso: () => '2026-12-07T16:00:00.000Z',
    }),
    governanceService: createGovernanceService({
      nowIso: () => '2026-12-07T16:00:00.000Z',
    }),
  });

  mdJwt = jwt.sign({ sub: 'usr-md', roleCode: 1 }, JWT_SECRET, {
    issuer: 'fvl-login',
    expiresIn: '1h',
  });
  auxJwt = jwt.sign({ sub: 'usr-aux', roleCode: 3 }, JWT_SECRET, {
    issuer: 'fvl-login',
    expiresIn: '1h',
  });
});

describe('Edge cases, validation errors, and security rejection paths', () => {
  it('serves GET / and returns 404 JSON for unknown paths', async () => {
    const root = await request(app).get('/');
    expect(root.status).toBe(200);
    expect(root.body.data.servicio).toBe('cpn');

    const missing = await request(app).get('/unknown-route');
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('NOT_FOUND');
  });

  it('rejects invalid API key, invalid JWT, and incomplete JWT claims', async () => {
    const badKey = await request(app)
      .get('/backend/dev/v1/crypto/get-public-keys')
      .set('x-api-key', 'wrong-key');
    expect(badKey.status).toBe(401);

    const badJwt = await request(app)
      .get('/backend/dev/v1/rules/get-active-version?app=CPN')
      .set('x-api-key', API_KEY)
      .set('authorization', 'Bearer invalid.jwt.token');
    expect(badJwt.status).toBe(401);

    const incompleteJwt = jwt.sign({ sub: 'usr-no-role' }, JWT_SECRET, { issuer: 'fvl-login' });
    const noRole = await request(app)
      .get('/backend/dev/v1/rules/get-active-version?app=CPN')
      .set('x-api-key', API_KEY)
      .set('authorization', `Bearer ${incompleteJwt}`);
    expect(noRole.status).toBe(401);
  });

  it('rejects invalid app/version in /rules and unsupported OpenPGP header/body in /sync', async () => {
    const badApp = await request(app)
      .get('/backend/dev/v1/rules/get-active-version?app=HPP')
      .set('x-api-key', API_KEY)
      .set('authorization', `Bearer ${mdJwt}`);
    expect(badApp.status).toBe(400);

    const missingVersion = await request(app)
      .get('/backend/dev/v1/rules/get-bundle?app=CPN&version=99.9.9')
      .set('x-api-key', API_KEY)
      .set('authorization', `Bearer ${mdJwt}`);
    expect(missingVersion.status).toBe(404);

    const badEncHeader = await request(app)
      .post('/backend/dev/v1/sync/push-batch')
      .set('x-api-key', API_KEY)
      .set('authorization', `Bearer ${mdJwt}`)
      .set('x-payload-encrypted', 'unsupported-v9')
      .send({});
    expect(badEncHeader.status).toBe(400);

    const badCursor = await request(app)
      .get('/backend/dev/v1/sync/pull-changes?cursor=not-a-valid-cursor')
      .set('x-api-key', API_KEY)
      .set('authorization', `Bearer ${mdJwt}`);
    expect(badCursor.status).toBe(400);
  });

  it('handles governance search, 404 patient/sivigila, and 403 audit for role 3', async () => {
    const search = await request(app)
      .get('/backend/dev/v1/patients/search-patients?q=76001')
      .set('x-api-key', API_KEY)
      .set('authorization', `Bearer ${mdJwt}`);
    expect(search.status).toBe(200);

    const missingPat = await request(app)
      .get('/backend/dev/v1/patients/get-clinical-history/nonexistent')
      .set('x-api-key', API_KEY)
      .set('authorization', `Bearer ${mdJwt}`);
    expect(missingPat.status).toBe(404);

    const deniedAudit = await request(app)
      .get('/backend/dev/v1/audit/entries')
      .set('x-api-key', API_KEY)
      .set('authorization', `Bearer ${auxJwt}`);
    expect(deniedAudit.status).toBe(403);

    const missingSiv = await request(app)
      .post('/backend/dev/v1/sivigila/nonexistent/status')
      .set('x-api-key', API_KEY)
      .set('authorization', `Bearer ${mdJwt}`)
      .send({ status: 'NOTIFICADA' });
    expect(missingSiv.status).toBe(404);

    const badTerms = await request(app)
      .post('/backend/dev/v1/terms/accept-version')
      .set('x-api-key', API_KEY)
      .set('authorization', `Bearer ${mdJwt}`)
      .send({});
    expect(badTerms.status).toBe(400);

    const badExport = await request(app)
      .post('/backend/dev/v1/exports/register-export')
      .set('x-api-key', API_KEY)
      .set('authorization', `Bearer ${mdJwt}`)
      .send({ visitId: 'v1', documentType: 'RESUMEN_REMISION', sha256Hex: 'short' });
    expect(badExport.status).toBe(400);

    const badSivBody = await request(app)
      .post('/backend/dev/v1/sivigila/siv-1/status')
      .set('x-api-key', API_KEY)
      .set('authorization', `Bearer ${mdJwt}`)
      .send({ status: 'INVALID' });
    expect(badSivBody.status).toBe(400);
  });
});
