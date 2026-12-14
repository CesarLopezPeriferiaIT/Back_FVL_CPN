/**
 * JWT access token verifier aligned with tokens issued by Back_FVL_Login.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import jwt from 'jsonwebtoken';

import { createDomainError } from '../../domain/errors.js';
import type { AuthenticatedPrincipal, TokenVerifierPort } from '../../domain/ports.js';

type JwtPayloadShape = {
  readonly sub?: string;
  readonly userId?: string;
  readonly roleCode?: number;
  readonly codigoRol?: number;
  readonly installationId?: string;
};

export const createJwtTokenVerifier = (deps: {
  readonly secret: string;
  readonly issuer?: string;
}): TokenVerifierPort => ({
  verifyAccessToken: async (token: string): Promise<AuthenticatedPrincipal> => {
    try {
      const decoded = jwt.verify(token, deps.secret, {
        ...(deps.issuer ? { issuer: deps.issuer } : {}),
      }) as JwtPayloadShape;
      const userId = decoded.sub ?? decoded.userId;
      const roleCode = decoded.roleCode ?? decoded.codigoRol;
      if (!userId || typeof roleCode !== 'number') {
        throw createDomainError(401, 'UNAUTHORIZED', 'Token de acceso incompleto o invalido.');
      }
      return {
        userId,
        roleCode,
        ...(decoded.installationId ? { installationId: decoded.installationId } : {}),
      };
    } catch (error) {
      if (error instanceof Error && 'errorCode' in error) {
        throw error;
      }
      throw createDomainError(401, 'UNAUTHORIZED', 'Token de acceso invalido o vencido.');
    }
  },
});
