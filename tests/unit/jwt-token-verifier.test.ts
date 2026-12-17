/**
 * Compatibility of the CPN verifier with access tokens issued by
 * Back_FVL_Login: HS256, issuer fvl-login, audience fvl-clients and
 * purpose 'access'.
 *
 * @author Arquitectura Software FVL
 * @version 1.1.0
 */

import jwt from 'jsonwebtoken';
import { describe, expect, it, vi } from 'vitest';

import { createJwtTokenVerifier } from '../../src/infrastructure/auth/jwt-token-verifier.js';

const SECRET = 'fictional-shared-login-secret-min-32-chars';
const verifier = createJwtTokenVerifier({ secret: SECRET, issuer: 'fvl-login', audience: 'fvl-clients' });

/** Same claims and options as Back_FVL_Login's crearTokenAcceso, plus an optional role. */
const loginToken = (claims: Record<string, unknown> = {}, options: jwt.SignOptions = {}) =>
  jwt.sign(
    { sub: 'usr-1', email: 'medico@example.test', sid: 'ses-1', purpose: 'access', ...claims },
    SECRET,
    { issuer: 'fvl-login', audience: 'fvl-clients', algorithm: 'HS256', expiresIn: '15m', ...options },
  );

describe('JWT verifier vs Back_FVL_Login tokens', () => {
  it('accepts a Login access token that carries the role', async () => {
    await expect(verifier.verifyAccessToken(loginToken({ codigoRol: 1 }))).resolves.toEqual({
      userId: 'usr-1',
      roleCode: 1,
    });
  });

  it('rejects a Login access token without role (current Login token shape)', async () => {
    await expect(verifier.verifyAccessToken(loginToken())).rejects.toMatchObject({ statusCode: 401 });
  });

  it('rejects other audience, other issuer, other purpose and other algorithm', async () => {
    const bad = [
      loginToken({ codigoRol: 1 }, { audience: 'otra-app' }),
      loginToken({ codigoRol: 1 }, { issuer: 'otro-emisor' }),
      loginToken({ codigoRol: 1, purpose: 'refresh' }),
      loginToken({ codigoRol: 1 }, { algorithm: 'HS512' }),
      jwt.sign({ sub: 'usr-1', codigoRol: 1 }, 'otro-secreto-de-al-menos-32-caracteres', {
        issuer: 'fvl-login',
        audience: 'fvl-clients',
      }),
    ];
    for (const token of bad) {
      await expect(verifier.verifyAccessToken(token)).rejects.toMatchObject({ statusCode: 401 });
    }
  });

  describe('role resolved from dbo.usuario when the token has none', () => {
    const withResolver = (resolveRoleCode: (userId: string) => Promise<number | null>) =>
      createJwtTokenVerifier({
        secret: SECRET,
        issuer: 'fvl-login',
        audience: 'fvl-clients',
        roleResolver: { resolveRoleCode },
      });

    it('accepts the current Login token shape using the stored role', async () => {
      const resolve = vi.fn(async () => 2);
      await expect(withResolver(resolve).verifyAccessToken(loginToken())).resolves.toEqual({
        userId: 'usr-1',
        roleCode: 2,
      });
      expect(resolve).toHaveBeenCalledWith('usr-1');
    });

    it('prefers the role in the token and does not query', async () => {
      const resolve = vi.fn(async () => 2);
      await expect(
        withResolver(resolve).verifyAccessToken(loginToken({ codigoRol: 5, installationId: 'ins-1' })),
      ).resolves.toEqual({ userId: 'usr-1', roleCode: 5, installationId: 'ins-1' });
      expect(resolve).not.toHaveBeenCalled();
    });

    it('rejects with 401 when the user is missing or not active', async () => {
      await expect(
        withResolver(async () => null).verifyAccessToken(loginToken()),
      ).rejects.toMatchObject({ statusCode: 401 });
    });

    it('answers 503 when the database lookup fails', async () => {
      await expect(
        withResolver(async () => {
          throw new Error('ECONNRESET');
        }).verifyAccessToken(loginToken()),
      ).rejects.toMatchObject({ statusCode: 503 });
    });

    it('rejects a token without subject before querying', async () => {
      const resolve = vi.fn(async () => 2);
      const token = jwt.sign({ purpose: 'access' }, SECRET, {
        issuer: 'fvl-login',
        audience: 'fvl-clients',
      });
      await expect(withResolver(resolve).verifyAccessToken(token)).rejects.toMatchObject({
        statusCode: 401,
      });
      expect(resolve).not.toHaveBeenCalled();
    });
  });
});
