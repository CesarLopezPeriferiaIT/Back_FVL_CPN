/**
 * Express router serving interactive Swagger UI at /docs and raw OpenAPI 3.1
 * JSON at /docs/openapi.json.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';

import type { AppConfig } from '../../config/env.js';
import { buildOpenApiSpec } from '../openapi/openapi-spec.js';

export const createOpenApiDocsRouter = (config: AppConfig): Router => {
  const router = Router();
  const spec = buildOpenApiSpec(config);

  router.get('/docs/openapi.json', (_req, res) => {
    res.status(200).json(spec);
  });

  router.use('/docs', swaggerUi.serve, swaggerUi.setup(spec));
  return router;
};
