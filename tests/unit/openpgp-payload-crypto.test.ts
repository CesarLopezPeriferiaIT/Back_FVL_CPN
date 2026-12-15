/**
 * Failure paths of the OpenPGP payload adapter: missing active key, unknown
 * recipient, missing private key, passphrase-protected keys, tampered hash
 * and unreadable ciphertext.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import * as openpgp from 'openpgp';
import { beforeAll, describe, expect, it } from 'vitest';

import { createOpenPgpPayloadCrypto } from '../../src/infrastructure/crypto/openpgp-payload-crypto.js';

const EXPIRES = '2028-01-01T00:00:00.000Z';
let plainPair: { publicKey: string; privateKey: string };
let lockedPair: { publicKey: string; privateKey: string };

beforeAll(async () => {
  [plainPair, lockedPair] = await Promise.all([
    openpgp.generateKey({ type: 'ecc', userIDs: [{ name: 'CPN Plain' }], format: 'armored' }),
    openpgp.generateKey({ type: 'ecc', userIDs: [{ name: 'CPN Locked' }], passphrase: 'clave-prueba', format: 'armored' }),
  ]);
});

describe('OpenPgpPayloadCrypto failure paths', () => {
  it('fails with 500 when no ACTIVE key is configured', async () => {
    const adapter = createOpenPgpPayloadCrypto([
      { kid: 'k1', status: 'RETIRING', publicKeyArmored: plainPair.publicKey, expiresAt: EXPIRES },
    ]);
    await expect(adapter.encryptJsonPayload('{}')).rejects.toMatchObject({ statusCode: 500 });
    expect(adapter.listPublicKeys()).toEqual([expect.objectContaining({ kid: 'k1', status: 'RETIRING' })]);
  });

  it('fails with 426 when the requested recipient key is unknown', async () => {
    const adapter = createOpenPgpPayloadCrypto([
      { kid: 'k1', status: 'ACTIVE', publicKeyArmored: plainPair.publicKey, expiresAt: EXPIRES },
    ]);
    await expect(adapter.encryptJsonPayload('{}', 'k-rotada')).rejects.toMatchObject({
      statusCode: 426,
      errorCode: 'ENCRYPTION_KEY_ROTATED',
    });
  });

  it('fails with 500 when the server has only the public key', async () => {
    const adapter = createOpenPgpPayloadCrypto([
      { kid: 'k1', status: 'ACTIVE', publicKeyArmored: plainPair.publicKey, expiresAt: EXPIRES },
    ]);
    const envelope = await adapter.encryptJsonPayload('{"a":1}');
    await expect(adapter.decryptJsonPayload(envelope)).rejects.toMatchObject({ statusCode: 500 });
  });

  it('unlocks a passphrase-protected private key and decrypts without a hash', async () => {
    const adapter = createOpenPgpPayloadCrypto([
      {
        kid: 'k1',
        status: 'ACTIVE',
        publicKeyArmored: lockedPair.publicKey,
        privateKeyArmored: lockedPair.privateKey,
        passphrase: 'clave-prueba',
        expiresAt: EXPIRES,
      },
    ]);
    const { cleartextSha256Hex: _ignored, ...envelope } = await adapter.encryptJsonPayload('{"b":2}');
    await expect(adapter.decryptJsonPayload(envelope)).resolves.toEqual({ plainJson: '{"b":2}', usedKeyId: 'k1' });
  });

  it('rejects a tampered SHA-256 and an unreadable ciphertext with 400 DECRYPTION_FAILED', async () => {
    const adapter = createOpenPgpPayloadCrypto([
      {
        kid: 'k1',
        status: 'ACTIVE',
        publicKeyArmored: plainPair.publicKey,
        privateKeyArmored: plainPair.privateKey,
        expiresAt: EXPIRES,
      },
    ]);
    const envelope = await adapter.encryptJsonPayload('{"c":3}');
    await expect(adapter.decryptJsonPayload({ ...envelope, cleartextSha256Hex: '0'.repeat(64) })).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'DECRYPTION_FAILED',
    });
    await expect(adapter.decryptJsonPayload({ ...envelope, armoredCiphertext: 'no-es-pgp' })).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'DECRYPTION_FAILED',
    });
  });
});
