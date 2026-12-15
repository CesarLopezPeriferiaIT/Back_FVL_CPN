/**
 * Compatibility of the CPN verifier with access tokens issued by
 * Back_FVL_Login: HS256, issuer fvl-login, audience fvl-clients and
 * purpose 'access'.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';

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
});
