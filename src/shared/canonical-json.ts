/**
 * Canonical JSON (keys sorted at every level, no whitespace) and SHA-256 hex,
 * used to derive the rules package identity from its content.
 * Same algorithm as db/reglas-clinicas/generar-sql-motor.mjs.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { createHash } from 'node:crypto';

export const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
};

export const sha256Hex = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');
