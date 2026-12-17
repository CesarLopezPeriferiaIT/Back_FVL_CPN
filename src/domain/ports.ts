/**
 * Hexagonal port definitions for cryptography, rules catalog, authentication,
 * and append-only audit logging in Back_FVL_CPN.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

export type PublicKeyDescriptor = {
  readonly kid: string;
  readonly alg: 'OPENPGP_RSA4096_AES256';
  readonly status: 'ACTIVE' | 'RETIRING';
  readonly publicKeyArmored: string;
  readonly expiresAt: string;
};

export type EncryptedPayloadEnvelope = {
  readonly kid: string;
  readonly alg: 'OPENPGP_RSA4096_AES256';
  readonly armoredCiphertext: string;
  readonly cleartextSha256Hex?: string;
};

export type PayloadCryptoPort = {
  readonly listPublicKeys: () => readonly PublicKeyDescriptor[];
  readonly encryptJsonPayload: (
    plainJson: string,
    recipientKeyId?: string,
  ) => Promise<EncryptedPayloadEnvelope>;
  readonly decryptJsonPayload: (
    envelope: EncryptedPayloadEnvelope,
  ) => Promise<{ readonly plainJson: string; readonly usedKeyId: string }>;
};

export type RemoteActiveRulesMeta = {
  readonly app: 'CPN';
  readonly contenidoVersionId: string;
  readonly rulesVersion: string;
  readonly publishedAt: string;
  readonly sha256Hex: string;
  readonly allowsEmergencyMode: boolean;
  readonly parametroVersion: {
    readonly id: string;
    readonly version: string;
    readonly effectiveFrom: string;
    readonly sha256Hex: string;
  };
};

export type RemoteRulesBundlePayload = {
  readonly meta: RemoteActiveRulesMeta;
  readonly manifiestoJson: string;
  readonly parametros: readonly {
    readonly codigo: string;
    readonly numero: number | null;
    readonly texto: string | null;
    readonly unidad: string | null;
    readonly referencia: string;
  }[];
  readonly municipiosEndemia: readonly {
    readonly municipioCodigo: string;
    readonly condicion: 'CHAGAS' | 'MALARIA' | 'GEOHELMINTIASIS';
    readonly endemico: boolean;
    readonly referencia: string;
  }[];
};

export type RulesCatalogRepositoryPort = {
  readonly getActiveVersionMeta: (app: 'CPN') => Promise<RemoteActiveRulesMeta>;
  readonly getBundleByVersion: (
    app: 'CPN',
    version: string,
  ) => Promise<RemoteRulesBundlePayload | null>;
};

export type AuthenticatedPrincipal = {
  readonly userId: string;
  readonly roleCode: number;
  readonly installationId?: string;
};

/**
 * Resolves the role of a user when the access token does not carry it
 * (Back_FVL_Login tokens only carry sub, email, sid and purpose).
 * Returns null when the user does not exist or is not active.
 */
export type UserRoleResolverPort = {
  readonly resolveRoleCode: (userId: string) => Promise<number | null>;
};

export type TokenVerifierPort = {
  readonly verifyAccessToken: (token: string) => Promise<AuthenticatedPrincipal>;
};

export type ApiKeyVerifierPort = {
  readonly verifyApiKey: (rawKey: string) => Promise<boolean>;
};
