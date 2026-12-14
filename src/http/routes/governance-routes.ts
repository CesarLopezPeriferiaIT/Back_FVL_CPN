/**
 * Express routes for Terms, online patient search/history, export registration,
 * append-only audit log inspection, and SIVIGILA status management.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { Router } from 'express';
import { z } from 'zod';

import type { GovernanceService } from '../../application/governance-service.js';
import { createDomainError } from '../../domain/errors.js';
import type { ApiKeyVerifierPort, TokenVerifierPort } from '../../domain/ports.js';
import { responderOk } from '../http-response.js';
import {
  createRequireApiKey,
  createRequireJwt,
  type AuthenticatedRequest,
} from '../middlewares/security.js';

const acceptTermsSchema = z.object({
  versionId: z.string().min(1),
});

const registerExportSchema = z.object({
  visitId: z.string().min(1),
  documentType: z.enum(['TARJETA_ALARMAS', 'RESUMEN_REMISION']),
  sha256Hex: z.string().regex(/^[a-f0-9]{64}$/i),
});

const sivigilaStatusSchema = z.object({
  status: z.enum(['NOTIFICADA', 'DESCARTADA']),
  note: z.string().max(400).nullable().optional(),
});

export const createGovernanceRoutes = (deps: {
  readonly apiKeyVerifier: ApiKeyVerifierPort;
  readonly tokenVerifier: TokenVerifierPort;
  readonly governanceService: GovernanceService;
}): Router => {
  const router = Router();
  const requireApiKey = createRequireApiKey(deps.apiKeyVerifier);
  const requireJwt = createRequireJwt(deps.tokenVerifier);

  router.get(
    '/terms/get-active-version',
    requireApiKey,
    requireJwt,
    async (req: AuthenticatedRequest, res) => {
      if (!req.principal) {
        throw createDomainError(401, 'UNAUTHORIZED', 'Sesion requerida.');
      }
      const data = await deps.governanceService.getActiveTerms(req.principal);
      responderOk(res, 'Active terms retrieved', data);
    },
  );

  router.post(
    '/terms/accept-version',
    requireApiKey,
    requireJwt,
    async (req: AuthenticatedRequest, res) => {
      const parsed = acceptTermsSchema.safeParse(req.body);
      if (!parsed.success) {
        throw createDomainError(400, 'VALIDATION_ERROR', 'versionId requerido.');
      }
      if (!req.principal) {
        throw createDomainError(401, 'UNAUTHORIZED', 'Sesion requerida.');
      }
      const data = await deps.governanceService.acceptTerms(parsed.data.versionId, req.principal);
      responderOk(res, 'Terms acceptance recorded', data);
    },
  );

  router.get(
    '/patients/search-patients',
    requireApiKey,
    requireJwt,
    async (req: AuthenticatedRequest, res) => {
      if (!req.principal) {
        throw createDomainError(401, 'UNAUTHORIZED', 'Sesion requerida.');
      }
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const data = await deps.governanceService.searchPatients(q, req.principal);
      responderOk(res, 'Patients retrieved', { items: data });
    },
  );

  router.get(
    '/patients/get-clinical-history/:patientId',
    requireApiKey,
    requireJwt,
    async (req: AuthenticatedRequest, res) => {
      if (!req.principal) {
        throw createDomainError(401, 'UNAUTHORIZED', 'Sesion requerida.');
      }
      const patientId = String(req.params.patientId ?? '');
      const data = await deps.governanceService.getClinicalHistory(patientId, req.principal);
      responderOk(res, 'Clinical history retrieved', data);
    },
  );

  router.post(
    '/exports/register-export',
    requireApiKey,
    requireJwt,
    async (req: AuthenticatedRequest, res) => {
      const parsed = registerExportSchema.safeParse(req.body);
      if (!parsed.success) {
        throw createDomainError(400, 'VALIDATION_ERROR', 'Datos de exportacion invalidos.');
      }
      if (!req.principal) {
        throw createDomainError(401, 'UNAUTHORIZED', 'Sesion requerida.');
      }
      const data = await deps.governanceService.registerExport(parsed.data, req.principal);
      responderOk(res, 'Export registered', data, 201);
    },
  );

  router.get(
    '/audit/entries',
    requireApiKey,
    requireJwt,
    async (req: AuthenticatedRequest, res) => {
      if (!req.principal) {
        throw createDomainError(401, 'UNAUTHORIZED', 'Sesion requerida.');
      }
      const data = await deps.governanceService.listAuditEntries(req.principal);
      responderOk(res, 'Audit entries retrieved', { items: data });
    },
  );

  router.post(
    '/sivigila/:id/status',
    requireApiKey,
    requireJwt,
    async (req: AuthenticatedRequest, res) => {
      const parsed = sivigilaStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        throw createDomainError(400, 'VALIDATION_ERROR', 'Estado SIVIGILA invalido.');
      }
      if (!req.principal) {
        throw createDomainError(401, 'UNAUTHORIZED', 'Sesion requerida.');
      }
      const sivigilaId = String(req.params.id ?? '');
      const data = await deps.governanceService.updateSivigilaStatus(
        {
          sivigilaId,
          status: parsed.data.status,
          note: parsed.data.note ?? null,
        },
        req.principal,
      );
      responderOk(res, 'SIVIGILA status updated', data);
    },
  );

  return router;
};
