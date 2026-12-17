/**
 * Per-request access log (method, path, status, duration, error code and
 * sync batch summary) without query strings, headers or bodies, so no
 * tokens, keys or clinical data reach the console.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import type { NextFunction, Request, Response } from 'express';

import type { Logger } from '../../shared/logger.js';

/** Sondas de salud: se omiten para no llenar la consola. */
const SILENT_PATHS = new Set(['/health']);

export const createRequestLogger = (logger: Logger) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const path = req.originalUrl.split('?')[0] ?? req.originalUrl;
    if (SILENT_PATHS.has(path)) {
      next();
      return;
    }
    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number((process.hrtime.bigint() - startedAt) / 1_000_000n);
      const locals = res.locals as { errorCode?: string; syncSummary?: Record<string, number> };
      const meta = {
        method: req.method,
        path,
        status: res.statusCode,
        durationMs,
        ...(locals.errorCode ? { errorCode: locals.errorCode } : {}),
        ...(locals.syncSummary ? { sync: locals.syncSummary } : {}),
      };
      const message = `${req.method} ${path} -> ${res.statusCode}`;
      if (res.statusCode >= 500) {
        logger.error(message, meta);
      } else if (res.statusCode >= 400) {
        logger.warn(message, meta);
      } else {
        logger.info(message, meta);
      }
    });
    next();
  };
};
