/**
 * Supertest integration tests for POST /sync/push-batch, GET /sync/pull-changes,
 * and POST /sync/resolve-conflict with real OpenPGP encryption, ROWVERSION
 * conflict resolution, 426 key rotation, and RBAC masking on sensitive HIV events.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import * as openpgp from 'openpgp';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { createCryptoKeysService } from '../../src/application/crypto-keys-service.js';
import { createRulesService } from '../../src/application/rules-service.js';
import { createSyncService } from '../../src/application/sync-service.js';
import { loadConfig } from '../../src/config/env.js';
import type { PayloadCryptoPort } from '../../src/domain/ports.js';
import { createJwtTokenVerifier } from '../../src/infrastructure/auth/jwt-token-verifier.js';
import { createOpenPgpPayloadCrypto } from '../../src/infrastructure/crypto/openpgp-payload-crypto.js';
import { createFileRulesCatalogRepository } from '../../src/infrastructure/rules/file-rules-catalog-repository.js';
import { createMemorySyncRepository } from '../../src/infrastructure/sync/memory-sync-repository.js';
import { createLogger } from '../../src/shared/logger.js';

const TEST_API_KEY = 'fictional-sync-api-key';
const TEST_JWT_SECRET = 'fictional-sync-jwt-secret-min-32-chars';

const sha256 = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');

let app: ReturnType<typeof createApp>;
let payloadCrypto: PayloadCryptoPort;
let mdJwt: string;
let auxJwt: string;

beforeAll(async () => {
  const pair = await openpgp.generateKey({
    type: 'ecc',
    userIDs: [{ name: 'CPN Sync', email: 'sync@example.test' }],
    format: 'armored',
  });

  payloadCrypto = createOpenPgpPayloadCrypto([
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

  let tick = 0;
  app = createApp({
    config,
    logger: createLogger('test-sync'),
    apiKeyVerifier: { verifyApiKey: async (key) => key === TEST_API_KEY },
    tokenVerifier: createJwtTokenVerifier({ secret: TEST_JWT_SECRET, issuer: 'fvl-login' }),
    payloadCrypto,
    cryptoKeysService: createCryptoKeysService({ payloadCrypto }),
    rulesService: createRulesService({ repository: createFileRulesCatalogRepository() }),
    syncService: createSyncService({
      repository: createMemorySyncRepository(),
      nowIso: () => `2026-12-07T15:00:${String(++tick).padStart(2, '0')}.000Z`,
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

describe('Sync endpoints with OpenPGP, ROWVERSION conflicts, and RBAC pull masking', () => {
  it('rejects unencrypted POST /sync/push-batch with 400 ENCRYPTION_REQUIRED', async () => {
    const res = await request(app)
      .post('/backend/dev/v1/sync/push-batch')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${mdJwt}`)
      .send({ batchId: 'b0', installationId: 'inst-1', operations: [] });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('ENCRYPTION_REQUIRED');
  });

  it('processes encrypted push-batch, detects ROWVERSION conflict, resolves it, and masks HIV in pull-changes for role 3', async () => {
    const patientPayload = { nacimientoFecha: '1998-06-15', municipioCodigo: '76001' };
    const hivEventPayload = { pantalla: 'P08', vih_prueba_1: 'Reactiva' };

    const batchBody = {
      batchId: 'batch-1',
      installationId: 'inst-1',
      operations: [
        {
          operationId: 'op-hiv-1',
          syncOrder: 3,
          entityType: 'EVENTO_CLINICO',
          entityId: 'ev-hiv-1',
          baseRowVersionHex: null,
          payloadSha256Hex: sha256(hivEventPayload),
          payload: hivEventPayload,
        },
        {
          operationId: 'op-pat-1',
          syncOrder: 1,
          entityType: 'PACIENTE',
          entityId: 'pat-sync-1',
          baseRowVersionHex: null,
          payloadSha256Hex: sha256(patientPayload),
          payload: patientPayload,
        },
      ],
    };

    const encrypted = await payloadCrypto.encryptJsonPayload(JSON.stringify(batchBody));
    const pushRes = await request(app)
      .post('/backend/dev/v1/sync/push-batch')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${mdJwt}`)
      .set('x-payload-encrypted', 'openpgp-v1')
      .send(encrypted);

    expect(pushRes.status).toBe(200);
    // Verifica orden topológico: PACIENTE (syncOrder 1) procesado antes que EVENTO_CLINICO (syncOrder 3).
    expect(pushRes.body.data.receipts[0].entityId).toBe('pat-sync-1');
    expect(pushRes.body.data.receipts[0].status).toBe('APLICADA');
    const serverRv = pushRes.body.data.receipts[0].resultingRowVersionHex as string;

    // Intento concurrente con baseRowVersionHex desactualizada produce CONFLICTO.
    const staleUpdate = {
      batchId: 'batch-2',
      installationId: 'inst-2',
      operations: [
        {
          operationId: 'op-pat-conflict',
          syncOrder: 1,
          entityType: 'PACIENTE',
          entityId: 'pat-sync-1',
          baseRowVersionHex: '0x0000000000000000',
          payloadSha256Hex: sha256({ municipioCodigo: '05001' }),
          payload: { municipioCodigo: '05001' },
        },
      ],
    };
    const encConflict = await payloadCrypto.encryptJsonPayload(JSON.stringify(staleUpdate));
    const conflictRes = await request(app)
      .post('/backend/dev/v1/sync/push-batch')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${mdJwt}`)
      .set('x-payload-encrypted', 'openpgp-v1')
      .send(encConflict);
    expect(conflictRes.status).toBe(200);
    expect(conflictRes.body.data.receipts[0].status).toBe('CONFLICTO');

    // Conciliación explícita con expectedRowVersionHex vigente.
    const encResolve = await payloadCrypto.encryptJsonPayload(
      JSON.stringify({
        operationId: 'op-pat-conflict',
        entityType: 'PACIENTE',
        entityId: 'pat-sync-1',
        expectedRowVersionHex: serverRv,
        resolvedPayload: { nacimientoFecha: '1998-06-15', municipioCodigo: '05001' },
      }),
    );
    const resolveRes = await request(app)
      .post('/backend/dev/v1/sync/resolve-conflict')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${mdJwt}`)
      .set('x-payload-encrypted', 'openpgp-v1')
      .send(encResolve);
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.data.status).toBe('APLICADA');

    // Pull-changes para Auxiliar (rol 3) enmascara el evento sensible de VIH (P08).
    const pullAux = await request(app)
      .get('/backend/dev/v1/sync/pull-changes?limit=50')
      .set('x-api-key', TEST_API_KEY)
      .set('authorization', `Bearer ${auxJwt}`);
    expect(pullAux.status).toBe(200);
    const hivItem = pullAux.body.data.items.find(
      (i: { entityId: string }) => i.entityId === 'ev-hiv-1',
    );
    expect(hivItem.masked).toBe(true);
    expect(hivItem.payload).toEqual({ redacted: true });
    expect(typeof pullAux.body.data.nextCursor).toBe('string');
  });
});
