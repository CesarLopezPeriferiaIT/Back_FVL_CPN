/**
 * Supertest integration tests for Terms, online patient search/history with
 * RBAC masking, export registration (REFER_EXPORT), SIVIGILA updates, and
 * append-only audit log inspection.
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
import { loadConfig } from '../../src/config/env.js';
import { createJwtTokenVerifier } from '../../src/infrastructure/auth/jwt-token-verifier.js';
import { createOpenPgpPayloadCrypto } from '../../src/infrastructure/crypto/openpgp-payload-crypto.js';
import { createFileRulesCatalogRepository } from '../../src/infrastructure/rules/file-rules-catalog-repository.js';
import { createLogger } from '../../src/shared/logger.js';

const TEST_API_KEY = 'fictional-gov-api-key';
const TEST_JWT_SECRET = 'fictional-gov-jwt-secret-min-32-chars';

let app: ReturnType<typeof createApp>;
let mdJwt: string;
let auxJwt: string;

beforeAll(async () => {
  const pair = await openpgp.generateKey({
    type: 'ecc',
    userIDs: [{ name: 'CPN Gov', email: 'gov@example.test' }],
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
    logger: createLogger('test-gov'),
    apiKeyVerifier: { verifyApiKey: async (key) => key === TEST_API_KEY },
    tokenVerifier: createJwtTokenVerifier({ secret: TEST_JWT_SECRET, issuer: 'fvl-login' }),
    payloadCrypto,
    cryptoKeysService: createCryptoKeysService({ payloadCrypto }),
    rulesService: createRulesService({ repository: createFileRulesCatalogRepository() }),
    governanceService: createGovernanceService({
      nowIso: () => '2026-12-07T15:40:00.000Z',
      seedPatients: [
        {
          id: 'pat-gov-1',
          codigoCorto: 'CPN-BB22CC',
          nacimientoFecha: '1996-02-11',
          municipioCodigo: '76001',
          events: [
            {
              eventId: 'ev-1',
              module: 'TAMIZAJE_VIH',
              screenId: 'P08',
              summary: 'VIH reactiva',
              occurredAtIso: '2026-12-01T10:00:00.000Z',
            },
          ],
        },
      ],
      seedSivigila: [
        {
          id: 'siv-gov-1',
          visitId: 'vis-1',
          condition: 'Sifilis gestacional',
          status: 'PENDIENTE',
          note: null,
          updatedAtIso: '2026-12-01T10:00:00.000Z',
        },
      ],
    }),
  });

  mdJwt = jwt.sign({ sub: 'usr-md', roleCode: 1 }, TEST_JWT_SECRET, {
    issuer: 'fvl-login',
    expiresIn: '1h',
  });
  auxJwt = jwt.sign({ sub: 'usr-aux', roleCode: 3 }, TEST_JWT_SECRET, {
    issuer: 'fvl-login',
    expiresIn: '1h',
  });
});

describe('Governance endpoints (Terms, Patients/RBAC, Exports, SIVIGILA, Audit)', () => {
  it('handles idempotent Terms acceptance', async () => {
    const active = await request(app)
      .get('/backend/dev/v1/terms/get-active-version')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${mdJwt}`);
    expect(active.status).toBe(200);
    expect(active.body.data.acceptedByUser).toBe(false);

    const first = await request(app)
      .post('/backend/dev/v1/terms/accept-version')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${mdJwt}`)
      .send({ versionId: active.body.data.id });
    expect(first.status).toBe(200);
    expect(first.body.data.idempotentReplay).toBe(false);

    const second = await request(app)
      .post('/backend/dev/v1/terms/accept-version')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${mdJwt}`)
      .send({ versionId: active.body.data.id });
    expect(second.status).toBe(200);
    expect(second.body.data.idempotentReplay).toBe(true);
  });

  it('masks sensitive HIV events for role 3 and audits sensitive read for role 1', async () => {
    const auxHist = await request(app)
      .get('/backend/dev/v1/patients/get-clinical-history/pat-gov-1')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${auxJwt}`);
    expect(auxHist.status).toBe(200);
    expect(auxHist.body.data.maskedSensitiveCount).toBe(1);
    expect(auxHist.body.data.events[0].masked).toBe(true);

    const mdHist = await request(app)
      .get('/backend/dev/v1/patients/get-clinical-history/pat-gov-1')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${mdJwt}`);
    expect(mdHist.status).toBe(200);
    expect(mdHist.body.data.maskedSensitiveCount).toBe(0);
  });

  it('enforces REFER_EXPORT RBAC on /exports/register-export and updates SIVIGILA with audit trail', async () => {
    const denied = await request(app)
      .post('/backend/dev/v1/exports/register-export')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${auxJwt}`)
      .send({
        visitId: 'vis-1',
        documentType: 'RESUMEN_REMISION',
        sha256Hex: 'a'.repeat(64),
      });
    expect(denied.status).toBe(403);

    const allowed = await request(app)
      .post('/backend/dev/v1/exports/register-export')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${mdJwt}`)
      .send({
        visitId: 'vis-1',
        documentType: 'RESUMEN_REMISION',
        sha256Hex: 'a'.repeat(64),
      });
    expect(allowed.status).toBe(201);

    const siv = await request(app)
      .post('/backend/dev/v1/sivigila/siv-gov-1/status')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${mdJwt}`)
      .send({ status: 'NOTIFICADA', note: 'Enviada al INS' });
    expect(siv.status).toBe(200);
    expect(siv.body.data.status).toBe('NOTIFICADA');

    const audit = await request(app)
      .get('/backend/dev/v1/audit/entries')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${mdJwt}`);
    expect(audit.status).toBe(200);
    expect(audit.body.data.items.length).toBeGreaterThanOrEqual(4);
  });
});
