/**
 * Express routes for POST /sync/push-batch, GET /sync/pull-changes, and
 * POST /sync/resolve-conflict enforcing OpenPGP payload decryption and Zod validation.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { Router } from 'express';
import { z } from 'zod';

import type { SyncService } from '../../application/sync-service.js';
import { createDomainError } from '../../domain/errors.js';
import type {
  ApiKeyVerifierPort,
  PayloadCryptoPort,
  TokenVerifierPort,
} from '../../domain/ports.js';
import { responderOk } from '../http-response.js';
import {
  createDecryptPgpEnvelope,
  createRequireApiKey,
  createRequireJwt,
  type AuthenticatedRequest,
} from '../middlewares/security.js';

const entityTypeSchema = z.enum([
  'PACIENTE',
  'GESTACION',
  'EPISODIO',
  'VISITA',
  'ESTADO_VISITA',
  'EVENTO_CLINICO',
  'ALERTA_GESTION',
  'DESENLACE',
  'SIVIGILA',
  'TERMINO_ACEPTACION',
]);

const pushBatchSchema = z.object({
  batchId: z.string().min(1),
  installationId: z.string().min(1),
  sentAtIso: z.string().optional(),
  operations: z
    .array(
      z.object({
        operationId: z.string().min(1),
        syncOrder: z.union([
          z.literal(1),
          z.literal(2),
          z.literal(3),
          z.literal(4),
          z.literal(5),
        ]),
        entityType: entityTypeSchema,
        entityId: z.string().min(1),
        visitId: z.string().nullable().optional(),
        baseRowVersionHex: z.string().nullable(),
        payloadSha256Hex: z.string().length(64),
        payload: z.record(z.string(), z.unknown()),
      }),
    )
    .max(25),
});

const resolveConflictSchema = z.object({
  operationId: z.string().min(1),
  entityType: entityTypeSchema,
  entityId: z.string().min(1),
  expectedRowVersionHex: z.string().min(1),
  resolvedPayload: z.record(z.string(), z.unknown()),
});

/** Conteo por estado y código de error de un lote, sin datos clínicos, para el log de peticiones. */
const summarizeReceipts = (
  receipts: readonly { readonly status: string; readonly errorCode?: string }[],
): Readonly<Record<string, number>> => {
  const summary: Record<string, number> = {};
  for (const receipt of receipts) {
    const key = receipt.errorCode ? `${receipt.status}:${receipt.errorCode}` : receipt.status;
    summary[key] = (summary[key] ?? 0) + 1;
  }
  return summary;
};

export const createSyncRoutes = (deps: {
  readonly apiKeyVerifier: ApiKeyVerifierPort;
  readonly tokenVerifier: TokenVerifierPort;
  readonly payloadCrypto: PayloadCryptoPort;
  readonly syncService: SyncService;
}): Router => {
  const router = Router();
  const requireApiKey = createRequireApiKey(deps.apiKeyVerifier);
  const requireJwt = createRequireJwt(deps.tokenVerifier);
  const decryptRequired = createDecryptPgpEnvelope(deps.payloadCrypto, { required: true });

  router.post(
    '/sync/push-batch',
    requireApiKey,
    requireJwt,
    decryptRequired,
    async (req: AuthenticatedRequest, res) => {
      const parsed = pushBatchSchema.safeParse(req.body);
      if (!parsed.success) {
        throw createDomainError(400, 'VALIDATION_ERROR', 'Lote de sincronizacion invalido.');
      }
      if (!req.principal) {
        throw createDomainError(401, 'UNAUTHORIZED', 'Sesion requerida.');
      }
      const result = await deps.syncService.pushBatch({
        batchId: parsed.data.batchId,
        installationId: parsed.data.installationId,
        operations: parsed.data.operations,
        principal: req.principal,
      });
      res.locals.syncSummary = summarizeReceipts(result.receipts);
      responderOk(res, 'Sync batch processed', result);
    },
  );

  router.get(
    '/sync/pull-changes',
    requireApiKey,
    requireJwt,
    async (req: AuthenticatedRequest, res) => {
      if (!req.principal) {
        throw createDomainError(401, 'UNAUTHORIZED', 'Sesion requerida.');
      }
      const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
      const limit =
        typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : undefined;
      const result = await deps.syncService.pullChanges({
        ...(cursor ? { cursor } : {}),
        ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
        principal: req.principal,
      });
      responderOk(res, 'Sync changes retrieved', result);
    },
  );

  router.post(
    '/sync/resolve-conflict',
    requireApiKey,
    requireJwt,
    decryptRequired,
    async (req: AuthenticatedRequest, res) => {
      const parsed = resolveConflictSchema.safeParse(req.body);
      if (!parsed.success) {
        throw createDomainError(400, 'VALIDATION_ERROR', 'Solicitud de conciliacion invalida.');
      }
      if (!req.principal) {
        throw createDomainError(401, 'UNAUTHORIZED', 'Sesion requerida.');
      }
      const result = await deps.syncService.resolveConflict({
        ...parsed.data,
        principal: req.principal,
      });
      responderOk(res, 'Conflict resolved', result);
    },
  );

  return router;
};
