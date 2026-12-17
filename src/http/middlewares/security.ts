/**
 * Express security headers, CORS, API key, JWT, RBAC, OpenPGP envelope
 * decryption, and centralized error-handling middlewares.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import compression from 'compression';
import cors from 'cors';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { z } from 'zod';

import { createDomainError, isDomainError } from '../../domain/errors.js';
import type {
  ApiKeyVerifierPort,
  AuthenticatedPrincipal,
  PayloadCryptoPort,
  TokenVerifierPort,
} from '../../domain/ports.js';
import {
  hasModulePermission,
  type CpnAction,
  type CpnModule,
} from '../../domain/rbac-policy.js';
import type { Logger } from '../../shared/logger.js';
import { responderError } from '../http-response.js';

export type AuthenticatedRequest = Request & {
  principal?: AuthenticatedPrincipal;
  decryptedKid?: string;
};

export const PAYLOAD_ENCRYPTED_HEADER = 'x-payload-encrypted';
export const PAYLOAD_ENVELOPE_VERSION = 'openpgp-v1';

const encryptedEnvelopeSchema = z.object({
  kid: z.string().min(1),
  alg: z.literal('OPENPGP_RSA4096_AES256'),
  armoredCiphertext: z.string().min(1),
  cleartextSha256Hex: z.string().length(64).optional(),
});

export const createSecurityMiddlewares = (
  allowedOrigins: readonly string[],
): readonly RequestHandler[] => {
  const list: RequestHandler[] = [
    helmet(),
    compression(),
    rateLimit({
      windowMs: 60_000,
      max: 240,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  ];
  if (allowedOrigins.length > 0) {
    list.push(
      cors({
        origin: [...allowedOrigins],
        credentials: true,
      }),
    );
  }
  return list;
};

export const createRequireApiKey = (verifier: ApiKeyVerifierPort): RequestHandler => {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const rawKey = req.header('x-api-key');
    if (!rawKey) {
      next(createDomainError(401, 'UNAUTHORIZED', 'Cabecera X-API-Key requerida.'));
      return;
    }
    const valid = await verifier.verifyApiKey(rawKey);
    if (!valid) {
      next(createDomainError(401, 'UNAUTHORIZED', 'X-API-Key invalida.'));
      return;
    }
    next();
  };
};

export const createRequireJwt = (verifier: TokenVerifierPort): RequestHandler => {
  return async (req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> => {
    const authHeader = req.header('authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      next(createDomainError(401, 'UNAUTHORIZED', 'Token Bearer requerido.'));
      return;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    const principal = await verifier.verifyAccessToken(token);
    req.principal = principal;
    next();
  };
};

export const requirePermission = (module: CpnModule, action: CpnAction): RequestHandler => {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    const roleCode = req.principal?.roleCode;
    if (roleCode === undefined || !hasModulePermission(roleCode, module, action)) {
      next(createDomainError(403, 'FORBIDDEN', 'Permiso insuficiente para el modulo solicitado.'));
      return;
    }
    next();
  };
};

export const createDecryptPgpEnvelope = (
  payloadCrypto: PayloadCryptoPort,
  options: { readonly required?: boolean } = {},
): RequestHandler => {
  return async (req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> => {
    const header = req.header(PAYLOAD_ENCRYPTED_HEADER);
    if (!header) {
      if (options.required) {
        next(
          createDomainError(
            400,
            'ENCRYPTION_REQUIRED',
            'Este endpoint requiere sobre cifrado OpenPGP (X-Payload-Encrypted: openpgp-v1).',
          ),
        );
        return;
      }
      next();
      return;
    }

    if (header !== PAYLOAD_ENVELOPE_VERSION) {
      next(createDomainError(400, 'VALIDATION_ERROR', 'Version de sobre OpenPGP no soportada.'));
      return;
    }

    const parsed = encryptedEnvelopeSchema.safeParse(req.body);
    if (!parsed.success) {
      next(createDomainError(400, 'VALIDATION_ERROR', 'Estructura de sobre OpenPGP invalida.'));
      return;
    }

    const { plainJson, usedKeyId } = await payloadCrypto.decryptJsonPayload(parsed.data);
    try {
      req.body = JSON.parse(plainJson) as unknown;
      req.decryptedKid = usedKeyId;
      next();
    } catch {
      next(createDomainError(400, 'DECRYPTION_FAILED', 'El contenido descifrado no es JSON valido.'));
    }
  };
};

export const createErrorHandler = (logger: Logger) => {
  return (err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
    if (isDomainError(err)) {
      // El log de peticiones lo muestra junto al código HTTP.
      res.locals.errorCode = err.errorCode;
      responderError(res, err.statusCode, err.errorCode, err.message, err.details);
      return;
    }
    logger.error('Unhandled backend error', {
      errorName: err instanceof Error ? err.name : 'UnknownError',
    });
    responderError(res, 500, 'INTERNAL_ERROR', 'Error interno del servidor.');
  };
};
