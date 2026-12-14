/**
 * Application use case exposing active and retiring OpenPGP public keys for
 * mobile payload encryption without ever revealing private key material.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import type { PayloadCryptoPort, PublicKeyDescriptor } from '../domain/ports.js';

export const createCryptoKeysService = (deps: { readonly payloadCrypto: PayloadCryptoPort }) => ({
  listPublicKeys: (): readonly PublicKeyDescriptor[] => deps.payloadCrypto.listPublicKeys(),
});

export type CryptoKeysService = ReturnType<typeof createCryptoKeysService>;
