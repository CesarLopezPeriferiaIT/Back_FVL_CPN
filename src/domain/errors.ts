/**
 * Typed domain and HTTP error factories for centralized Express error handling.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

export type DomainErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'ENCRYPTION_REQUIRED'
  | 'ENCRYPTION_KEY_ROTATED'
  | 'DECRYPTION_FAILED'
  | 'RULES_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export type DomainError = Error & {
  readonly statusCode: number;
  readonly errorCode: DomainErrorCode;
  readonly details?: unknown;
};

export const createDomainError = (
  statusCode: number,
  errorCode: DomainErrorCode,
  message: string,
  details?: unknown,
): DomainError => {
  const err = new Error(message) as DomainError & {
    statusCode: number;
    errorCode: DomainErrorCode;
    details?: unknown;
  };
  err.name = 'DomainError';
  err.statusCode = statusCode;
  err.errorCode = errorCode;
  if (details !== undefined) {
    err.details = details;
  }
  return err;
};

export const isDomainError = (value: unknown): value is DomainError =>
  value instanceof Error &&
  'statusCode' in value &&
  typeof (value as { statusCode: unknown }).statusCode === 'number' &&
  'errorCode' in value &&
  typeof (value as { errorCode: unknown }).errorCode === 'string';
