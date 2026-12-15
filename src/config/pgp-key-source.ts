/**
 * Resolves the server OpenPGP key material from either inline armored text
 * (PGP_*_KEY_ARMORED, e.g. injected by ECS from Secrets Manager) or files on
 * disk (PGP_*_KEY_PATH, local development). Inline text wins over a path.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import type { ServerKeyMaterial } from '../infrastructure/crypto/openpgp-payload-crypto.js';
import type { AppConfig } from './env.js';

type PgpSettings = Pick<
  AppConfig,
  | 'pgpActiveKid'
  | 'pgpPublicKeyArmored'
  | 'pgpPublicKeyPath'
  | 'pgpPrivateKeyArmored'
  | 'pgpPrivateKeyPath'
  | 'pgpPrivateKeyPassphrase'
>;

const KEY_EXPIRES_AT = '2027-12-31T23:59:59.000Z';

/** Accepts real line breaks or the literal "\n" some secret stores keep in single-line values. */
const normalizeArmored = (value: string): string => value.replace(/\\n/g, '\n').trim();

const readKey = (
  label: 'publica' | 'privada',
  armored: string,
  path: string,
  readFile: (path: string) => string,
): string | null => {
  if (armored.trim()) return normalizeArmored(armored);
  if (!path) return null;
  try {
    return readFile(path);
  } catch {
    throw new Error(
      `No se encontro la llave ${label} OpenPGP en "${path}". Defina PGP_${label === 'publica' ? 'PUBLIC' : 'PRIVATE'}_KEY_ARMORED con el contenido de la llave o corrija la ruta.`,
    );
  }
};

export const resolveServerKeys = (
  settings: PgpSettings,
  readFile: (path: string) => string,
): ServerKeyMaterial[] => {
  const publicKeyArmored = readKey(
    'publica',
    settings.pgpPublicKeyArmored,
    settings.pgpPublicKeyPath,
    readFile,
  );
  if (!publicKeyArmored) return [];
  const privateKeyArmored = readKey(
    'privada',
    settings.pgpPrivateKeyArmored,
    settings.pgpPrivateKeyPath,
    readFile,
  );
  return [
    {
      kid: settings.pgpActiveKid,
      status: 'ACTIVE',
      publicKeyArmored,
      ...(privateKeyArmored ? { privateKeyArmored } : {}),
      ...(settings.pgpPrivateKeyPassphrase ? { passphrase: settings.pgpPrivateKeyPassphrase } : {}),
      expiresAt: KEY_EXPIRES_AT,
    },
  ];
};
