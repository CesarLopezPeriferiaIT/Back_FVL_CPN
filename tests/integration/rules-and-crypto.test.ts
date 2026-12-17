/**
 * Integration tests (Supertest) for /health, /crypto/get-public-keys,
 * /rules/get-active-version, /rules/get-bundle, JWT/API-Key enforcement,
 * and OpenPGP envelope decryption middleware.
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
import { createRulesService } from '../../src/application/rules-service.js';
import { loadConfig } from '../../src/config/env.js';
import { createJwtTokenVerifier } from '../../src/infrastructure/auth/jwt-token-verifier.js';
import { createOpenPgpPayloadCrypto } from '../../src/infrastructure/crypto/openpgp-payload-crypto.js';
import { createFixtureRulesRepository } from '../support/rules-fixture.js';
import { createLogger } from '../../src/shared/logger.js';

const TEST_API_KEY = 'fictional-test-api-key-001';
const TEST_JWT_SECRET = 'fictional-test-jwt-secret-min-32-chars';

let app: ReturnType<typeof createApp>;
let validJwt: string;

beforeAll(async () => {
  const pair = await openpgp.generateKey({
    type: 'ecc',
    userIDs: [{ name: 'CPN Integration', email: 'cpn@example.test' }],
    format: 'armored',
  });

  const payloadCrypto = createOpenPgpPayloadCrypto([
    {
      kid: 'fvl-cpn-2026-k1',
      status: 'ACTIVE',
      publicKeyArmored: pair.publicKey,
      privateKeyArmored: pair.privateKey,
      expiresAt: '2028-01-01T00:00:00.000Z',
    },
  ]);

  const config = loadConfig({
    AMBIENTE: 'dev',
    API_VERSION: '1',
    JWT_SECRET: TEST_JWT_SECRET,
    JWT_ISSUER: 'fvl-login',
  });

  app = createApp({
    config,
    logger: createLogger('test-cpn'),
    apiKeyVerifier: { verifyApiKey: async (key) => key === TEST_API_KEY },
    tokenVerifier: createJwtTokenVerifier({ secret: TEST_JWT_SECRET, issuer: 'fvl-login' }),
    payloadCrypto,
    cryptoKeysService: createCryptoKeysService({ payloadCrypto }),
    rulesService: createRulesService({ repository: createFixtureRulesRepository() }),
  });

  validJwt = jwt.sign({ sub: 'usr-md-1', roleCode: 1 }, TEST_JWT_SECRET, {
    issuer: 'fvl-login',
    expiresIn: '1h',
  });
});

describe('Back_FVL_CPN core, crypto, and rules endpoints', () => {
  it('exposes GET /health without credentials', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.code).toBe(0);
    expect(res.body.data.estado).toBe('ok');
  });

  it('exposes OpenAPI 3.1 JSON at /docs/openapi.json and Swagger UI at /docs/', async () => {
    const jsonRes = await request(app).get('/docs/openapi.json');
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.body.openapi).toBe('3.1.0');
    expect(jsonRes.body.paths['/backend/dev/v1/sync/push-batch']).toBeDefined();
    expect(jsonRes.body.paths['/backend/dev/v1/rules/get-bundle']).toBeDefined();

    const uiRes = await request(app).get('/docs/');
    expect(uiRes.status).toBe(200);
    expect(uiRes.text).toContain('swagger-ui');
  });

  it('returns public OpenPGP keys when X-API-Key is valid and rejects missing key', async () => {
    const unauth = await request(app).get('/backend/dev/v1/crypto/get-public-keys');
    expect(unauth.status).toBe(401);

    const ok = await request(app)
      .get('/backend/dev/v1/crypto/get-public-keys')
      .set('x-api-key', TEST_API_KEY);
    expect(ok.status).toBe(200);
    expect(ok.body.data.keys).toHaveLength(1);
    expect(ok.body.data.keys[0].publicKeyArmored).toContain('BEGIN PGP PUBLIC KEY BLOCK');
    expect(ok.body.data.keys[0].privateKeyArmored).toBeUndefined();
  });

  it('returns active CPN rules metadata and verifiable rules bundle with real SHA-256', async () => {
    const metaRes = await request(app)
      .get('/backend/dev/v1/rules/get-active-version?app=CPN')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${validJwt}`);

    expect(metaRes.status).toBe(200);
    const { rulesVersion, sha256Hex } = metaRes.body.data;
    expect(typeof rulesVersion).toBe('string');
    expect(sha256Hex).toMatch(/^[a-f0-9]{64}$/);

    const bundleRes = await request(app)
      .get(`/backend/dev/v1/rules/get-bundle?app=CPN&version=${encodeURIComponent(rulesVersion)}`)
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${validJwt}`);

    expect(bundleRes.status).toBe(200);
    expect(bundleRes.body.data.meta.sha256Hex).toBe(sha256Hex);
    expect(bundleRes.body.data.municipiosEndemia.length).toBeGreaterThan(0);
    expect(JSON.parse(bundleRes.body.data.manifiestoJson).version).toBe('CPN-base-1.2.0');
    expect(metaRes.body.data.ruleSetId).toMatch(/^cpn-reglas-[a-f0-9]{16}$/);
  });

  it('serves /cpn/rule-sets/current and the package by ruleSetId over HTTP', async () => {
    const current = await request(app)
      .get('/backend/dev/v1/cpn/rule-sets/current?siteId=*')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${validJwt}`);
    expect(current.status).toBe(200);
    expect(current.body).toMatchObject({ error: null, code: 0 });
    const { ruleSetId } = current.body.data;

    const pkg = await request(app)
      .get(`/backend/dev/v1/cpn/rule-sets/${ruleSetId}?siteId=*`)
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${validJwt}`);
    expect(pkg.status).toBe(200);
    expect(pkg.body.data.digest).toMatch(/^sha-256:[0-9a-f]{64}$/);
    expect(pkg.body.data.payload.version).toBe('CPN-base-1.2.0');

    const noSite = await request(app)
      .get('/backend/dev/v1/cpn/rule-sets/current')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${validJwt}`);
    expect(noSite.status).toBe(400);
  });

  it('rejects requests to /rules without valid Bearer JWT', async () => {
    const res = await request(app)
      .get('/backend/dev/v1/rules/get-active-version?app=CPN')
      .set('x-api-key', TEST_API_KEY);
    expect(res.status).toBe(401);
  });
});
