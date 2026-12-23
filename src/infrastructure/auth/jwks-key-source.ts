/**
 * Public keys that verify Back_FVL_Login access tokens (RS256), read from its JWKS
 * (GET /.well-known/jwks.json) and cached in memory. A new `kid` triggers a refresh,
 * so Login can rotate its key without redeploying this service.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { createPublicKey, type JsonWebKey, type KeyObject } from 'node:crypto';

import { z } from 'zod';

/** Mismo max-age que publica el Login. */
const CACHE_TTL_MS = 5 * 60_000;
/** Espera mínima entre consultas: tokens con `kid` inventados no deben saturar al Login. */
const REFRESH_COOLDOWN_MS = 30_000;
const REQUEST_TIMEOUT_MS = 5_000;
const MIN_RSA_BITS = 2048;

const jwksSchema = z.object({ keys: z.array(z.record(z.string(), z.unknown())) });

export type JwksKeySource = {
  /** Llave del `kid`, o null si el Login no la publica. Falla si no fue posible consultar el JWKS. */
  readonly getKey: (kid: string) => Promise<KeyObject | null>;
};

/** Convierte una entrada del JWKS; null si no es una llave RSA de firma de tamaño suficiente. */
const toSigningKey = (jwk: Record<string, unknown>): readonly [string, KeyObject] | null => {
  const { kid, kty, use, alg } = jwk;
  if (
    typeof kid !== 'string' ||
    kty !== 'RSA' ||
    (use !== undefined && use !== 'sig') ||
    (alg !== undefined && alg !== 'RS256')
  ) {
    return null;
  }
  try {
    const key = createPublicKey({ key: jwk as JsonWebKey, format: 'jwk' });
    return (key.asymmetricKeyDetails?.modulusLength ?? 0) >= MIN_RSA_BITS ? [kid, key] : null;
  } catch {
    return null;
  }
};

export const createJwksKeySource = (deps: {
  readonly url: string;
  readonly fetchFn?: typeof fetch;
  readonly now?: () => number;
  readonly onUnavailable?: (reason: string) => void;
}): JwksKeySource => {
  const { url, fetchFn = fetch, now = Date.now, onUnavailable } = deps;
  let keys: ReadonlyMap<string, KeyObject> = new Map();
  let lastAttemptAt = Number.NEGATIVE_INFINITY;
  let lastAttemptFailed = false;
  let pending: Promise<void> | null = null;

  const load = async (): Promise<void> => {
    lastAttemptAt = now();
    try {
      const response = await fetchFn(url, {
        headers: { Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${String(response.status)}`);
      }
      const body = jwksSchema.parse(await response.json());
      keys = new Map(body.keys.map(toSigningKey).filter((entry) => entry !== null));
      lastAttemptFailed = false;
    } catch (error) {
      // Se conservan las llaves anteriores: una caída breve del Login no debe cortar las sesiones.
      lastAttemptFailed = true;
      onUnavailable?.(error instanceof Error ? error.message : 'error');
    }
  };

  // Las peticiones simultáneas comparten una sola consulta.
  const refresh = (): Promise<void> => {
    pending ??= load().finally(() => {
      pending = null;
    });
    return pending;
  };

  return {
    getKey: async (kid) => {
      const wait = keys.has(kid) && !lastAttemptFailed ? CACHE_TTL_MS : REFRESH_COOLDOWN_MS;
      if (pending || now() - lastAttemptAt >= wait) {
        await refresh();
      }
      const key = keys.get(kid);
      if (!key && lastAttemptFailed) {
        throw new Error('JWKS no disponible');
      }
      return key ?? null;
    },
  };
};
