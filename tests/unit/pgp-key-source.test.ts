/**
 * Server OpenPGP key resolution: inline armored text (Secrets Manager),
 * file paths (local), precedence, escaped line breaks and clear errors.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { describe, expect, it } from 'vitest';

import { resolveServerKeys } from '../../src/config/pgp-key-source.js';

const BASE = {
  pgpActiveKid: 'fvl-cpn-2026-k1',
  pgpPublicKeyArmored: '',
  pgpPublicKeyPath: '',
  pgpPrivateKeyArmored: '',
  pgpPrivateKeyPath: '',
  pgpPrivateKeyPassphrase: '',
};
const files: Record<string, string> = { '/k/public.asc': 'PUB-FILE', '/k/private.asc': 'PRIV-FILE' };
const readFile = (path: string): string => {
  const content = files[path];
  if (content === undefined) throw new Error('ENOENT');
  return content;
};

describe('resolveServerKeys', () => {
  it('returns no keys when nothing is configured', () => {
    expect(resolveServerKeys(BASE, readFile)).toEqual([]);
  });

  it('reads both keys from files (local development)', () => {
    const [key] = resolveServerKeys(
      { ...BASE, pgpPublicKeyPath: '/k/public.asc', pgpPrivateKeyPath: '/k/private.asc', pgpPrivateKeyPassphrase: 'frase' },
      readFile,
    );
    expect(key).toMatchObject({
      kid: 'fvl-cpn-2026-k1',
      status: 'ACTIVE',
      publicKeyArmored: 'PUB-FILE',
      privateKeyArmored: 'PRIV-FILE',
      passphrase: 'frase',
    });
  });

  it('prefers inline armored text over paths and restores escaped line breaks', () => {
    const [key] = resolveServerKeys(
      {
        ...BASE,
        pgpPublicKeyArmored: '-----BEGIN PGP PUBLIC KEY BLOCK-----\\nabc\\n-----END-----',
        pgpPublicKeyPath: '../pgp-keypair/public.asc',
        pgpPrivateKeyArmored: 'PRIV-INLINE\n',
        pgpPrivateKeyPath: '../pgp-keypair/private.asc',
      },
      readFile,
    );
    expect(key?.publicKeyArmored).toBe('-----BEGIN PGP PUBLIC KEY BLOCK-----\nabc\n-----END-----');
    expect(key?.privateKeyArmored).toBe('PRIV-INLINE');
    expect(key).not.toHaveProperty('passphrase');
  });

  it('allows a public-only key', () => {
    const [key] = resolveServerKeys({ ...BASE, pgpPublicKeyPath: '/k/public.asc' }, readFile);
    expect(key).not.toHaveProperty('privateKeyArmored');
  });

  it('explains which key is missing when a path does not exist', () => {
    expect(() => resolveServerKeys({ ...BASE, pgpPublicKeyPath: '../pgp-keypair/public.asc' }, readFile)).toThrow(
      /llave publica OpenPGP en "..\/pgp-keypair\/public.asc".*PGP_PUBLIC_KEY_ARMORED/,
    );
    expect(() =>
      resolveServerKeys({ ...BASE, pgpPublicKeyPath: '/k/public.asc', pgpPrivateKeyPath: '/no/existe.asc' }, readFile),
    ).toThrow(/PGP_PRIVATE_KEY_ARMORED/);
  });
});
