/**
 * Institutional HTTP response envelope helpers aligned with Back_FVL_Login.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import type { Response } from 'express';

export const responderOk = <T>(res: Response, message: string, data: T, statusCode = 200): void => {
  res.status(statusCode).json({
    message,
    error: null,
    code: 0,
    data,
  });
};

export const responderError = (
  res: Response,
  statusCode: number,
  errorCode: string,
  message: string,
  details?: unknown,
): void => {
  res.status(statusCode).json({
    message,
    error: errorCode,
    code: statusCode,
    data: details ?? null,
  });
};
