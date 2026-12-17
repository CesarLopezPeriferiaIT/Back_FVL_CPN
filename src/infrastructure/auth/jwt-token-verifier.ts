/**
 * JWT access token verifier aligned with tokens issued by Back_FVL_Login.
 * When the token does not carry the role, it is resolved through the
 * optional UserRoleResolverPort (dbo.usuario.codigo_rol).
 *
 * @author Arquitectura Software FVL
 * @version 1.1.0
 */

import jwt from 'jsonwebtoken';

import { createDomainError } from '../../domain/errors.js';
import type {
  AuthenticatedPrincipal,
  TokenVerifierPort,
  UserRoleResolverPort,
} from '../../domain/ports.js';

type JwtPayloadShape = {
  readonly sub?: string;
  readonly userId?: string;
  readonly roleCode?: number;
  readonly codigoRol?: number;
  readonly installationId?: string;
  readonly purpose?: string;
};

/** Algoritmo con que firma Back_FVL_Login; fijarlo evita aceptar tokens con otro algoritmo. */
const ALGORITHM = 'HS256';

const unauthorized = (message = 'Token de acceso invalido o vencido.') =>
  createDomainError(401, 'UNAUTHORIZED', message);

const decodeToken = (
  token: string,
  deps: { readonly secret: string; readonly issuer?: string; readonly audience?: string },
): JwtPayloadShape => {
  let decoded: JwtPayloadShape;
  try {
    decoded = jwt.verify(token, deps.secret, {
      algorithms: [ALGORITHM],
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

export const createJwtTokenVerifier = (deps: {
  readonly secret: string;
  readonly issuer?: string;
  readonly audience?: string;
  readonly roleResolver?: UserRoleResolverPort;
}): TokenVerifierPort => ({
  verifyAccessToken: async (token: string): Promise<AuthenticatedPrincipal> => {
    const decoded = decodeToken(token, deps);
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
