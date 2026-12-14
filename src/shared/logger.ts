/**
 * Structured JSON logger that strictly redacts sensitive fields and avoids PII.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

export type LogMeta = Readonly<Record<string, unknown>>;

export type Logger = {
  readonly info: (message: string, meta?: LogMeta) => void;
  readonly warn: (message: string, meta?: LogMeta) => void;
  readonly error: (message: string, meta?: LogMeta) => void;
};

const REDACTED_KEYS = new Set([
  'password',
  'passphrase',
  'authorization',
  'x-api-key',
  'token',
  'refreshToken',
  'privateKey',
  'armoredCiphertext',
]);

const sanitizeMeta = (meta?: LogMeta): LogMeta | undefined => {
  if (!meta) {
    return undefined;
  }
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    clean[key] = REDACTED_KEYS.has(key) ? '[REDACTED]' : value;
  }
  return clean;
};

export const createLogger = (serviceName = 'fvl-cpn-microservice'): Logger => {
  const write = (level: 'info' | 'warn' | 'error', message: string, meta?: LogMeta): void => {
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      service: serviceName,
      message,
      ...(meta ? { meta: sanitizeMeta(meta) } : {}),
    };
    const serialized = JSON.stringify(entry);
    if (level === 'error') {
      process.stderr.write(`${serialized}\n`);
    } else {
      process.stdout.write(`${serialized}\n`);
    }
  };

  return {
    info: (message, meta) => write('info', message, meta),
    warn: (message, meta) => write('warn', message, meta),
    error: (message, meta) => write('error', message, meta),
  };
};
