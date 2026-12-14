/**
 * Real end-to-end HTTP + OpenPGP integration test exercising the complete
 * AppMobile_FVL_CPN <-> Back_FVL_CPN lifecycle over an actual local TCP server:
 * health probe, public key discovery, SHA-256 rules sync, idempotent terms,
 * OpenPGP-encrypted push-batch & replay, ROWVERSION conflict resolution,
 * RBAC-masked pull-changes, export registration, and append-only audit trail.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';
import * as openpgp from 'openpgp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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

const API_KEY = 'fictional-e2e-api-key';
const JWT_SECRET = 'fictional-e2e-jwt-secret-min-32-chars';

const sha256 = (value: string): string =>
  createHash('sha256').update(value, 'utf8').digest('hex');

let server: Server;
let baseUrl: string;
let apiPrefix: string;
let mdJwt: string;
let auxJwt: string;

beforeAll(async () => {
  const keypair = await openpgp.generateKey({
    type: 'ecc',
    userIDs: [{ name: 'FVL CPN E2E Server', email: 'e2e@example.test' }],
    format: 'armored',
  });

  const payloadCrypto = createOpenPgpPayloadCrypto([
    {
      kid: 'fvl-cpn-e2e-k1',
      status: 'ACTIVE',
      publicKeyArmored: keypair.publicKey,
      privateKeyArmored: keypair.privateKey,
      expiresAt: '2028-12-31T23:59:59.000Z',
    },
  ]);

  const config = loadConfig({
    AMBIENTE: 'dev',
    API_VERSION: '1',
    JWT_SECRET,
    JWT_ISSUER: 'fvl-login',
  });

  let tick = 0;
  const app = createApp({
    config,
    logger: createLogger('e2e-cpn'),
    apiKeyVerifier: { verifyApiKey: async (key) => key === API_KEY },
    tokenVerifier: createJwtTokenVerifier({ secret: JWT_SECRET, issuer: 'fvl-login' }),
    payloadCrypto,
    cryptoKeysService: createCryptoKeysService({ payloadCrypto }),
    rulesService: createRulesService({ repository: createFileRulesCatalogRepository() }),
    syncService: createSyncService({
      repository: createMemorySyncRepository(),
      nowIso: () => `2026-12-07T16:00:${String(++tick).padStart(2, '0')}.000Z`,
    }),
    governanceService: createGovernanceService({
      nowIso: () => '2026-12-07T16:05:00.000Z',
    }),
  });

  await new Promise<void>((resolve) => {
    server = app.listen(0, '192.168.1.6', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://192.168.1.6:${addr.port}`;
  apiPrefix = `${baseUrl}/backend/dev/v1`;

  mdJwt = jwt.sign({ sub: 'usr-e2e-md', roleCode: 1 }, JWT_SECRET, {
    issuer: 'fvl-login',
    expiresIn: '1h',
  });
  auxJwt = jwt.sign({ sub: 'usr-e2e-aux', roleCode: 3 }, JWT_SECRET, {
    issuer: 'fvl-login',
    expiresIn: '1h',
  });
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

const encryptAsMobileClient = async (
  plainObj: unknown,
  serverPublicKeyArmored: string,
  kid: string,
) => {
  const plainJson = JSON.stringify(plainObj);
  const publicKey = await openpgp.readKey({ armoredKey: serverPublicKeyArmored });
  const message = await openpgp.createMessage({ text: plainJson });
  const armoredCiphertext = await openpgp.encrypt({
    message,
    encryptionKeys: publicKey,
    format: 'armored',
  });
  return {
    kid,
    alg: 'OPENPGP_RSA4096_AES256' as const,
    armoredCiphertext: String(armoredCiphertext),
    cleartextSha256Hex: sha256(plainJson),
  };
};

describe('End-to-End Local Integration (AppMobile_FVL_CPN <-> Back_FVL_CPN)', () => {
  it('completes full mobile-to-backend lifecycle over real HTTP and OpenPGP', async () => {
    // 1. Sonda de salud (sin credenciales)
    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { data: { estado: string } };
    expect(healthJson.data.estado).toBe('ok');

    // 2. Descubrimiento de llave pública OpenPGP (solo X-API-Key)
    const keysRes = await fetch(`${apiPrefix}/crypto/get-public-keys`, {
      headers: { 'x-api-key': API_KEY },
    });
    expect(keysRes.status).toBe(200);
    const keysJson = (await keysRes.json()) as {
      data: { keys: { kid: string; publicKeyArmored: string; privateKeyArmored?: string }[] };
    };
    const activeKey = keysJson.data.keys[0];
    expect(activeKey?.kid).toBe('fvl-cpn-e2e-k1');
    expect(activeKey?.privateKeyArmored).toBeUndefined();

    // 3. Sincronización de reglas clínicas (SHA-256 verificado en el cliente móvil)
    const metaRes = await fetch(`${apiPrefix}/rules/get-active-version?app=CPN`, {
      headers: { 'x-api-key': API_KEY, authorization: `Bearer ${mdJwt}` },
    });
    expect(metaRes.status).toBe(200);
    const metaJson = (await metaRes.json()) as {
      data: { rulesVersion: string; sha256Hex: string };
    };

    const bundleRes = await fetch(
      `${apiPrefix}/rules/get-bundle?app=CPN&version=${encodeURIComponent(metaJson.data.rulesVersion)}`,
      { headers: { 'x-api-key': API_KEY, authorization: `Bearer ${mdJwt}` } },
    );
    expect(bundleRes.status).toBe(200);
    const bundleJson = (await bundleRes.json()) as {
      data: { manifiestoJson: string; municipiosEndemia: unknown[] };
    };
    expect(sha256(bundleJson.data.manifiestoJson)).toBe(metaJson.data.sha256Hex);
    expect(bundleJson.data.municipiosEndemia.length).toBeGreaterThan(0);

    // 4. Aceptación idempotente de Términos y Condiciones (Ley 1581/2012)
    const termsRes = await fetch(`${apiPrefix}/terms/get-active-version`, {
      headers: { 'x-api-key': API_KEY, authorization: `Bearer ${mdJwt}` },
    });
    const termsJson = (await termsRes.json()) as { data: { id: string } };
    const accept1 = await fetch(`${apiPrefix}/terms/accept-version`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': API_KEY,
        authorization: `Bearer ${mdJwt}`,
      },
      body: JSON.stringify({ versionId: termsJson.data.id }),
    });
    expect(accept1.status).toBe(200);

    // 5. Envío cifrado OpenPGP (POST /sync/push-batch) + reintento idempotente
    const patPayload = { nacimientoFecha: '1997-08-20', municipioCodigo: '76001' };
    const hivPayload = { pantalla: 'P08', vih_prueba_1: 'Reactiva' };
    const batch = {
      batchId: 'e2e-batch-1',
      installationId: 'e2e-install-1',
      operations: [
        {
          operationId: 'e2e-op-hiv',
          syncOrder: 3,
          entityType: 'EVENTO_CLINICO',
          entityId: 'e2e-ev-hiv',
          baseRowVersionHex: null,
          payloadSha256Hex: sha256(JSON.stringify(hivPayload)),
          payload: hivPayload,
        },
        {
          operationId: 'e2e-op-pat',
          syncOrder: 1,
          entityType: 'PACIENTE',
          entityId: 'e2e-pat-1',
          baseRowVersionHex: null,
          payloadSha256Hex: sha256(JSON.stringify(patPayload)),
          payload: patPayload,
        },
      ],
    };

    const encryptedBatch = await encryptAsMobileClient(
      batch,
      activeKey!.publicKeyArmored,
      activeKey!.kid,
    );
    const push1 = await fetch(`${apiPrefix}/sync/push-batch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': API_KEY,
        authorization: `Bearer ${mdJwt}`,
        'x-payload-encrypted': 'openpgp-v1',
      },
      body: JSON.stringify(encryptedBatch),
    });
    expect(push1.status).toBe(200);
    const push1Json = (await push1.json()) as {
      data: {
        receipts: { entityId: string; status: string; resultingRowVersionHex: string }[];
      };
    };
    expect(push1Json.data.receipts[0]?.entityId).toBe('e2e-pat-1');
    expect(push1Json.data.receipts[0]?.status).toBe('APLICADA');
    const serverRv = push1Json.data.receipts[0]!.resultingRowVersionHex;

    // Reintento del mismo lote -> DUPLICADA_IDEMPOTENTE
    const pushReplay = await fetch(`${apiPrefix}/sync/push-batch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': API_KEY,
        authorization: `Bearer ${mdJwt}`,
        'x-payload-encrypted': 'openpgp-v1',
      },
      body: JSON.stringify(encryptedBatch),
    });
    const replayJson = (await pushReplay.json()) as {
      data: { receipts: { status: string }[] };
    };
    expect(replayJson.data.receipts[0]?.status).toBe('DUPLICADA_IDEMPOTENTE');

    // 6. Pull-changes: Auxiliar (rol 3) recibe evento P08 VIH enmascarado; Médico (rol 1) lo ve sin máscara
    const pullAuxRes = await fetch(`${apiPrefix}/sync/pull-changes?limit=50`, {
      headers: { 'x-api-key': API_KEY, authorization: `Bearer ${auxJwt}` },
    });
    const pullAuxJson = (await pullAuxRes.json()) as {
      data: { items: { entityId: string; masked: boolean }[] };
    };
    expect(pullAuxJson.data.items.find((i) => i.entityId === 'e2e-ev-hiv')?.masked).toBe(true);

    const pullMdRes = await fetch(`${apiPrefix}/sync/pull-changes?limit=50`, {
      headers: { 'x-api-key': API_KEY, authorization: `Bearer ${mdJwt}` },
    });
    const pullMdJson = (await pullMdRes.json()) as {
      data: { items: { entityId: string; masked: boolean }[] };
    };
    expect(pullMdJson.data.items.find((i) => i.entityId === 'e2e-ev-hiv')?.masked).toBe(false);

    // 7. Conflicto ROWVERSION + resolución cifrada OpenPGP
    const encryptedResolve = await encryptAsMobileClient(
      {
        operationId: 'e2e-op-resolve',
        entityType: 'PACIENTE',
        entityId: 'e2e-pat-1',
        expectedRowVersionHex: serverRv,
        resolvedPayload: { nacimientoFecha: '1997-08-20', municipioCodigo: '05001' },
      },
      activeKey!.publicKeyArmored,
      activeKey!.kid,
    );
    const resolveRes = await fetch(`${apiPrefix}/sync/resolve-conflict`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': API_KEY,
        authorization: `Bearer ${mdJwt}`,
        'x-payload-encrypted': 'openpgp-v1',
      },
      body: JSON.stringify(encryptedResolve),
    });
    expect(resolveRes.status).toBe(200);

    // 8. Registro de exportación y verificación de auditoría append-only
    const exportRes = await fetch(`${apiPrefix}/exports/register-export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': API_KEY,
        authorization: `Bearer ${mdJwt}`,
      },
      body: JSON.stringify({
        visitId: 'e2e-vis-1',
        documentType: 'RESUMEN_REMISION',
        sha256Hex: 'b'.repeat(64),
      }),
    });
    expect(exportRes.status).toBe(201);

    const auditRes = await fetch(`${apiPrefix}/audit/entries`, {
      headers: { 'x-api-key': API_KEY, authorization: `Bearer ${mdJwt}` },
    });
    expect(auditRes.status).toBe(200);
    const auditJson = (await auditRes.json()) as { data: { items: { action: string }[] } };
    expect(auditJson.data.items.some((a) => a.action === 'ACCEPT_TERMS')).toBe(true);
    expect(auditJson.data.items.some((a) => a.action === 'REGISTER_EXPORT_RESUMEN_REMISION')).toBe(
      true,
    );
  });
});
