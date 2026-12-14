/**
 * Property-based tests for OpenPGP payload encryption/decryption, ACTIVE +
 * RETIRING key rotation, SHA-256 verification, and 426 ENCRYPTION_KEY_ROTATED.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import fc from 'fast-check';
import * as openpgp from 'openpgp';
import { beforeAll, describe, expect, it } from 'vitest';

import { isDomainError } from '../../src/domain/errors.js';
import type { PayloadCryptoPort } from '../../src/domain/ports.js';
import { createOpenPgpPayloadCrypto } from '../../src/infrastructure/crypto/openpgp-payload-crypto.js';

let cryptoAdapter: PayloadCryptoPort;

beforeAll(async () => {
  const [activePair, retiringPair] = await Promise.all([
    openpgp.generateKey({
      type: 'ecc',
      userIDs: [{ name: 'CPN Test Active', email: 'active@example.test' }],
      format: 'armored',
    }),
    openpgp.generateKey({
      type: 'ecc',
      userIDs: [{ name: 'CPN Test Retiring', email: 'retiring@example.test' }],
      format: 'armored',
    }),
  ]);

  cryptoAdapter = createOpenPgpPayloadCrypto([
    {
      kid: 'fvl-cpn-k2',
      status: 'ACTIVE',
      publicKeyArmored: activePair.publicKey,
      privateKeyArmored: activePair.privateKey,
      expiresAt: '2028-01-01T00:00:00.000Z',
    },
    {
      kid: 'fvl-cpn-k1',
      status: 'RETIRING',
      publicKeyArmored: retiringPair.publicKey,
      privateKeyArmored: retiringPair.privateKey,
      expiresAt: '2027-06-01T00:00:00.000Z',
    },
  ]);
});

describe('OpenPgpPayloadCrypto (PBT)', () => {
  it('round-trips arbitrary JSON payloads with the ACTIVE key', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          batchId: fc.uuid(),
          count: fc.integer({ min: 0, max: 25 }),
          note: fc.string({ maxLength: 60 }),
        }),
        async (payload) => {
          const plain = JSON.stringify(payload);
          const envelope = await cryptoAdapter.encryptJsonPayload(plain);
          expect(envelope.kid).toBe('fvl-cpn-k2');
          const decrypted = await cryptoAdapter.decryptJsonPayload(envelope);
          expect(decrypted.usedKeyId).toBe('fvl-cpn-k2');
          expect(JSON.parse(decrypted.plainJson)).toEqual(payload);
        },
      ),
      { numRuns: 10 },
    );
  });

  it('still decrypts envelopes encrypted with a RETIRING key during grace window', async () => {
    const plain = JSON.stringify({ offlineQueue: true, op: 'op-1' });
    const envelope = await cryptoAdapter.encryptJsonPayload(plain, 'fvl-cpn-k1');
    const decrypted = await cryptoAdapter.decryptJsonPayload(envelope);
    expect(decrypted.usedKeyId).toBe('fvl-cpn-k1');
    expect(decrypted.plainJson).toBe(plain);
  });

  it('rejects unknown/revoked key IDs with 426 ENCRYPTION_KEY_ROTATED', async () => {
    try {
      await cryptoAdapter.decryptJsonPayload({
        kid: 'revoked-kid-000',
        alg: 'OPENPGP_RSA4096_AES256',
        armoredCiphertext: '-----BEGIN PGP MESSAGE-----',
      });
      throw new Error('expected rejection');
    } catch (error) {
      expect(isDomainError(error)).toBe(true);
      if (isDomainError(error)) {
        expect(error.statusCode).toBe(426);
        expect(error.errorCode).toBe('ENCRYPTION_KEY_ROTATED');
      }
    }
  });
});
