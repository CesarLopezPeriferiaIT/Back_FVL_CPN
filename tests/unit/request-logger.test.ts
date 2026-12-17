/**
 * Request logger: level by status, error code and sync summary, health
 * probes silenced and query strings never logged.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { EventEmitter } from 'node:events';

import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { createRequestLogger } from '../../src/http/middlewares/request-logger.js';

const run = (url: string, status: number, locals: Record<string, unknown> = {}) => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const res = Object.assign(new EventEmitter(), { statusCode: status, locals });
  const next = vi.fn() as NextFunction;
  createRequestLogger(logger)(
    { method: 'POST', originalUrl: url } as Request,
    res as unknown as Response,
    next,
  );
  res.emit('finish');
  return { logger, next };
};

describe('request logger', () => {
  it('logs success as info with the sync summary and without the query string', () => {
    const { logger, next } = run('/backend/dev/v1/sync/push-batch?token=secreto', 200, {
      syncSummary: { APLICADA: 2 },
    });
    expect(next).toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      'POST /backend/dev/v1/sync/push-batch -> 200',
      expect.objectContaining({ status: 200, sync: { APLICADA: 2 } }),
    );
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain('secreto');
  });

  it('logs client errors as warn with the error code and server errors as error', () => {
    const client = run('/backend/dev/v1/sync/push-batch', 401, { errorCode: 'UNAUTHORIZED' });
    expect(client.logger.warn).toHaveBeenCalledWith(
      'POST /backend/dev/v1/sync/push-batch -> 401',
      expect.objectContaining({ errorCode: 'UNAUTHORIZED' }),
    );
    expect(run('/x', 503).logger.error).toHaveBeenCalled();
  });

  it('skips health probes', () => {
    const { logger, next } = run('/health', 200);
    expect(next).toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });
});
