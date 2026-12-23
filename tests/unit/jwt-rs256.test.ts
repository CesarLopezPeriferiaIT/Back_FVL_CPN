/**
 * RS256 verification with the Login JWKS: key cache, rotation, outages and the
 * transition from the shared HS256 secret, plus the related configuration rules.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { generateKeyPairSync, type KeyObject } from 'node:crypto';

import jwt from 'jsonwebtoken';
import { describe, expect, it, vi } from 'vitest';

import { loadConfig } from '../../src/config/env.js';
import { createJwksKeySource } from '../../src/infrastructure/auth/jwks-key-source.js';
import { createJwtTokenVerifier } from '../../src/infrastructure/auth/jwt-token-verifier.js';

const URL = 'https://login.example.test/.well-known/jwks.json';
const SECRET = 'fictional-shared-login-secret-min-32-chars';

const pair = (kid: string, modulusLength = 2048) => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength });
  const jwk = { ...publicKey.export({ format: 'jwk' }), use: 'sig', alg: 'RS256', kid };
  return { kid, privateKey, publicKey, jwk };
};
const first = pair('k1');
const second = pair('k2');

const CLAIMS = { sub: 'usr-1', email: 'medico@example.test', sid: 'ses-1', purpose: 'access', roleCode: 2 };
const sign = (key: KeyObject | string, options: jwt.SignOptions = {}, claims: object = {}) =>
  jwt.sign({ ...CLAIMS, ...claims }, key, {
    issuer: 'fvl-login',
    audience: 'fvl-clients',
    algorithm: 'RS256',
    keyid: 'k1',
    expiresIn: '15m',
    ...options,
  });

const setup = (initial: unknown = { keys: [first.jwk] }, secret?: string) => {
  const state = { body: initial, status: 200, down: false, time: 1_000_000 };
  const fetchFn = vi.fn(async () => {
    if (state.down) throw new Error('ECONNREFUSED');
    return new Response(JSON.stringify(state.body), { status: state.status });
  });
  const onUnavailable = vi.fn();
  const jwks = createJwksKeySource({
    url: URL,
    fetchFn: fetchFn as unknown as typeof fetch,
    now: () => state.time,
    onUnavailable,
  });
  const verifier = createJwtTokenVerifier({
    jwks,
    issuer: 'fvl-login',
    audience: 'fvl-clients',
    ...(secret ? { secret } : {}),
  });
  return { state, fetchFn, onUnavailable, verify: verifier.verifyAccessToken };
};

const status = (statusCode: number) => ({ statusCode });

describe('RS256 tokens from Back_FVL_Login', () => {
  it('accepts a valid token and reuses the cached key', async () => {
    const { verify, fetchFn } = setup();
    await expect(verify(sign(first.privateKey))).resolves.toEqual({ userId: 'usr-1', roleCode: 2 });
    await verify(sign(first.privateKey));
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('shares one request between concurrent verifications', async () => {
    const { verify, fetchFn } = setup();
    await Promise.all([1, 2, 3].map(() => verify(sign(first.privateKey))));
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['signed by another key with a known kid', () => sign(second.privateKey)],
    ['expired', () => sign(first.privateKey, { expiresIn: -10 })],
    ['from another issuer', () => sign(first.privateKey, { issuer: 'otro' })],
    ['for another audience', () => sign(first.privateKey, { audience: 'otra' })],
    ['with another purpose', () => sign(first.privateKey, {}, { purpose: 'refresh' })],
    ['with another RSA algorithm', () => sign(first.privateKey, { algorithm: 'RS512' })],
    ['without signature', () => sign('', { algorithm: 'none' })],
    ['malformed', () => 'no-es-un-jwt'],
  ])('rejects a token %s with 401', async (_name, token) => {
    await expect(setup(undefined, SECRET).verify(token())).rejects.toMatchObject(status(401));
  });

  it('never uses the public key as an HS256 secret', async () => {
    const pem = first.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const forged = sign(pem, { algorithm: 'HS256' });
    await expect(setup(undefined, SECRET).verify(forged)).rejects.toMatchObject(status(401));
  });

  it('accepts HS256 only while the shared secret is configured', async () => {
    const legacy = sign(SECRET, { algorithm: 'HS256' });
    await expect(setup({ keys: [] }, SECRET).verify(legacy)).resolves.toMatchObject({ roleCode: 2 });
    await expect(setup().verify(legacy)).rejects.toMatchObject(status(401));
  });

  it('rejects RS256 when no JWKS is configured', async () => {
    const verifier = createJwtTokenVerifier({ secret: SECRET });
    await expect(verifier.verifyAccessToken(sign(first.privateKey))).rejects.toMatchObject(status(401));
  });
});

describe('JWKS cache', () => {
  it('picks up a rotated key without a restart', async () => {
    const { verify, state } = setup();
    await verify(sign(first.privateKey));
    state.body = { keys: [first.jwk, second.jwk] };
    state.time += 30_000;
    await expect(verify(sign(second.privateKey, { keyid: 'k2' }))).resolves.toBeDefined();
  });

  it('stops accepting a key that Login no longer publishes once the cache expires', async () => {
    const { verify, state } = setup();
    await verify(sign(first.privateKey));
    state.body = { keys: [second.jwk] };
    state.time += 5 * 60_000;
    await expect(verify(sign(first.privateKey))).rejects.toMatchObject(status(401));
  });

  it('does not query Login again for unknown kids during the cooldown', async () => {
    const { verify, fetchFn } = setup();
    for (const keyid of ['x1', 'x2', 'x3']) {
      await expect(verify(sign(first.privateKey, { keyid }))).rejects.toMatchObject(status(401));
    }
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('answers 503 when Login is down and the key is unknown, then recovers', async () => {
    const { verify, state, onUnavailable } = setup();
    state.down = true;
    await expect(verify(sign(first.privateKey))).rejects.toMatchObject(status(503));
    expect(onUnavailable).toHaveBeenCalledWith('ECONNREFUSED');
    state.down = false;
    state.time += 30_000;
    await expect(verify(sign(first.privateKey))).resolves.toBeDefined();
  });

  it('keeps the cached key during a Login outage', async () => {
    const { verify, state } = setup();
    await verify(sign(first.privateKey));
    state.status = 500;
    state.time += 5 * 60_000;
    await expect(verify(sign(first.privateKey))).resolves.toBeDefined();
  });

  it('answers 503 when the document is not a JWKS', async () => {
    await expect(setup({ otra: 1 }).verify(sign(first.privateKey))).rejects.toMatchObject(status(503));
  });

  it('ignores keys that are short, malformed or not meant for RS256 signatures', async () => {
    const short = pair('corta', 1024);
    const jwks = createJwksKeySource({
      url: URL,
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            keys: [
              short.jwk,
              { ...first.jwk, kid: 'cifrado', use: 'enc' },
              { ...first.jwk, kid: 'otro-alg', alg: 'RS512' },
              { kty: 'RSA', kid: 'incompleta' },
              { kty: 'EC', kid: 'ec' },
              first.jwk,
            ],
          }),
        )) as unknown as typeof fetch,
    });
    for (const kid of ['corta', 'cifrado', 'otro-alg', 'incompleta', 'ec']) {
      await expect(jwks.getKey(kid)).resolves.toBeNull();
    }
    await expect(jwks.getKey('k1')).resolves.not.toBeNull();
  });
});

describe('JWT configuration', () => {
  it('uses the fictional secret only in dev and only without a JWKS', () => {
    expect(loadConfig({}).jwtSecret).toMatch(/^fictional/);
    expect(loadConfig({ JWT_JWKS_URL: URL })).toMatchObject({ jwtJwksUrl: URL, jwtSecret: null });
  });

  it('accepts both during the transition', () => {
    const env = { AMBIENTE: 'prd', JWT_JWKS_URL: URL, JWT_SECRET: SECRET };
    expect(loadConfig(env)).toMatchObject({ jwtJwksUrl: URL, jwtSecret: SECRET });
  });

  it('does not start outside dev without keys or with a plain http JWKS', () => {
    expect(() => loadConfig({ AMBIENTE: 'prd' })).toThrow('JWT_JWKS_URL');
    expect(() =>
      loadConfig({ AMBIENTE: 'qa', JWT_JWKS_URL: 'http://login.example.test/jwks.json' }),
    ).toThrow('https://');
  });
});
