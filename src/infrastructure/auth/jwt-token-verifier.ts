/**
 * JWT access token verifier aligned with tokens issued by Back_FVL_Login: RS256 with the
 * public keys of its JWKS, and HS256 with the shared secret only during the transition.
 * When the token does not carry the role, it is resolved through the
 * optional UserRoleResolverPort (dbo.usuario.codigo_rol).
 *
 * @author Arquitectura Software FVL
 * @version 1.2.0
 */

import type { KeyObject } from 'node:crypto';

import jwt from 'jsonwebtoken';

import { createDomainError } from '../../domain/errors.js';
import type {
  AuthenticatedPrincipal,
  TokenVerifierPort,
  UserRoleResolverPort,
} from '../../domain/ports.js';
import type { JwksKeySource } from './jwks-key-source.js';

type JwtPayloadShape = {
  readonly sub?: string;
  readonly userId?: string;
  readonly roleCode?: number;
  readonly codigoRol?: number;
  readonly installationId?: string;
  readonly purpose?: string;
};

type VerificationDeps = {
  /** Llaves públicas del Login (RS256). Sin ellas, los tokens RS256 se rechazan. */
  readonly jwks?: JwksKeySource;
  /** Secreto HS256 compartido, obsoleto en el Login. Sin él, los tokens HS256 se rechazan. */
  readonly secret?: string;
  readonly issuer?: string;
  readonly audience?: string;
};

type VerificationKey = {
  readonly algorithm: 'RS256' | 'HS256';
  readonly key: KeyObject | string;
};

const unauthorized = (message = 'Token de acceso invalido o vencido.') =>
  createDomainError(401, 'UNAUTHORIZED', message);

/**
 * La cabecera del token solo elige entre las llaves configuradas. Cada llave queda atada a su
 * algoritmo, así una llave pública nunca sirve como secreto HS256; `none` y los demás se rechazan.
 */
const resolveKey = async (token: string, deps: VerificationDeps): Promise<VerificationKey> => {
  const header = jwt.decode(token, { complete: true })?.header;
  if (header?.alg === 'RS256' && deps.jwks && header.kid) {
    // Si el Login no responde, la culpa no es del token: 503 para que la app reintente sin cerrar sesión.
    const key = await deps.jwks.getKey(header.kid).catch(() => {
      throw createDomainError(503, 'INTERNAL_ERROR', 'No fue posible validar la sesion.');
    });
    if (key) {
      return { algorithm: 'RS256', key };
    }
  }
  if (header?.alg === 'HS256' && deps.secret) {
    return { algorithm: 'HS256', key: deps.secret };
  }
  throw unauthorized();
};

const decodeToken = async (token: string, deps: VerificationDeps): Promise<JwtPayloadShape> => {
  const { algorithm, key } = await resolveKey(token, deps);
  let decoded: JwtPayloadShape;
  try {
    decoded = jwt.verify(token, key, {
      algorithms: [algorithm],
      ...(deps.issuer ? { issuer: deps.issuer } : {}),
      ...(deps.audience ? { audience: deps.audience } : {}),
    }) as JwtPayloadShape;
  } catch {
    throw unauthorized();
  }
  // El Login marca sus tokens de acceso con purpose = 'access'; cualquier otro propósito no da acceso.
  if (decoded.purpose !== undefined && decoded.purpose !== 'access') {
    throw unauthorized();
  }
  return decoded;
};

export const createJwtTokenVerifier = (
  deps: VerificationDeps & { readonly roleResolver?: UserRoleResolverPort },
): TokenVerifierPort => ({
  verifyAccessToken: async (token: string): Promise<AuthenticatedPrincipal> => {
    const decoded = await decodeToken(token, deps);
    const userId = decoded.sub ?? decoded.userId;
    if (!userId) {
      throw unauthorized('Token de acceso incompleto o invalido.');
    }

    let roleCode: number | null | undefined = decoded.roleCode ?? decoded.codigoRol;
    if (typeof roleCode !== 'number' && deps.roleResolver) {
      // Una falla de la base no es culpa del token: 503 para que la app reintente sin cerrar sesión.
      roleCode = await deps.roleResolver.resolveRoleCode(userId).catch(() => {
        throw createDomainError(503, 'INTERNAL_ERROR', 'No fue posible validar el rol del usuario.');
      });
    }
    if (typeof roleCode !== 'number') {
      throw unauthorized('Token de acceso incompleto o invalido.');
    }

    return {
      userId,
      roleCode,
      ...(decoded.installationId ? { installationId: decoded.installationId } : {}),
    };
  },
});
