/**
 * OpenPGP payload encryption/decryption adapter supporting ACTIVE and RETIRING
 * server keypairs for seamless offline queue rotation and 426 key-rotated signaling.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { createHash } from 'node:crypto';
import * as openpgp from 'openpgp';

import { createDomainError } from '../../domain/errors.js';
import type {
  EncryptedPayloadEnvelope,
  PayloadCryptoPort,
  PublicKeyDescriptor,
} from '../../domain/ports.js';

export type ServerKeyMaterial = {
  readonly kid: string;
  readonly status: 'ACTIVE' | 'RETIRING';
  readonly publicKeyArmored: string;
  readonly privateKeyArmored?: string;
  readonly passphrase?: string;
  readonly expiresAt: string;
};

export const createOpenPgpPayloadCrypto = (
  keys: readonly ServerKeyMaterial[],
): PayloadCryptoPort => {
  const byKid = new Map<string, ServerKeyMaterial>();
  for (const key of keys) {
    byKid.set(key.kid, key);
  }

  const getActiveKey = (): ServerKeyMaterial => {
    const active = keys.find((k) => k.status === 'ACTIVE');
    if (!active) {
      throw createDomainError(500, 'INTERNAL_ERROR', 'No hay llave OpenPGP activa configurada.');
    }
    return active;
  };

  return {
    listPublicKeys: (): readonly PublicKeyDescriptor[] =>
      keys.map((k) => ({
        kid: k.kid,
        alg: 'OPENPGP_RSA4096_AES256',
        status: k.status,
        publicKeyArmored: k.publicKeyArmored,
        expiresAt: k.expiresAt,
      })),

    encryptJsonPayload: async (
      plainJson: string,
      recipientKeyId?: string,
    ): Promise<EncryptedPayloadEnvelope> => {
      const target = recipientKeyId ? byKid.get(recipientKeyId) : getActiveKey();
      if (!target) {
        throw createDomainError(
          426,
          'ENCRYPTION_KEY_ROTATED',
          'La llave publica solicitada fue rotada o revocada.',
        );
      }
      const publicKey = await openpgp.readKey({ armoredKey: target.publicKeyArmored });
      const message = await openpgp.createMessage({ text: plainJson });
      const armoredCiphertext = await openpgp.encrypt({
        message,
        encryptionKeys: publicKey,
        format: 'armored',
      });
      const cleartextSha256Hex = createHash('sha256').update(plainJson, 'utf8').digest('hex');

      return {
        kid: target.kid,
        alg: 'OPENPGP_RSA4096_AES256',
        armoredCiphertext: String(armoredCiphertext),
        cleartextSha256Hex,
      };
    },

    decryptJsonPayload: async (
      envelope: EncryptedPayloadEnvelope,
    ): Promise<{ readonly plainJson: string; readonly usedKeyId: string }> => {
      const keyEntry = byKid.get(envelope.kid);
      if (!keyEntry) {
        throw createDomainError(
          426,
          'ENCRYPTION_KEY_ROTATED',
          'La llave OpenPGP del sobre fue rotada o revocada. Actualice llaves publicas y reintente.',
        );
      }
      if (!keyEntry.privateKeyArmored) {
        throw createDomainError(
          500,
          'INTERNAL_ERROR',
          'Llave privada OpenPGP no disponible en el servidor.',
        );
      }

      try {
        const parsedPrivate = await openpgp.readPrivateKey({
          armoredKey: keyEntry.privateKeyArmored,
        });
        const decryptionKey =
          keyEntry.passphrase && !parsedPrivate.isDecrypted()
            ? await openpgp.decryptKey({
                privateKey: parsedPrivate,
                passphrase: keyEntry.passphrase,
              })
            : parsedPrivate;

        const message = await openpgp.readMessage({
          armoredMessage: envelope.armoredCiphertext,
        });
        const { data } = await openpgp.decrypt({
          message,
          decryptionKeys: decryptionKey,
          format: 'utf8',
        });
        const plainJson = String(data);

        if (envelope.cleartextSha256Hex) {
          const actualHash = createHash('sha256').update(plainJson, 'utf8').digest('hex');
          if (actualHash !== envelope.cleartextSha256Hex) {
            throw createDomainError(
              400,
              'DECRYPTION_FAILED',
              'La huella SHA-256 del sobre descifrado no coincide.',
            );
          }
        }

        return { plainJson, usedKeyId: keyEntry.kid };
      } catch (error) {
        if (error instanceof Error && 'errorCode' in error) {
          throw error;
        }
        throw createDomainError(
          400,
          'DECRYPTION_FAILED',
          'No fue posible descifrar el sobre OpenPGP.',
        );
      }
    },
  };
};
