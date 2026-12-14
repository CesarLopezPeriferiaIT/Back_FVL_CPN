/**
 * Opaque composite cursor codec (`base64url("{timestampIso}|{lastId}")`) for
 * monotonic pagination in GET /sync/pull-changes without millisecond gaps.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

export type SyncCursor = {
  readonly timestampIso: string;
  readonly lastId: string;
};

const ISO_PREFIX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

export const encodeSyncCursor = (cursor: SyncCursor): string =>
  Buffer.from(`${cursor.timestampIso}|${cursor.lastId}`, 'utf8').toString('base64url');

export const decodeSyncCursor = (encoded: string): SyncCursor | null => {
  if (!encoded || encoded.length > 512) {
    return null;
  }
  try {
    const decoded = Buffer.from(encoded, 'base64url').toString('utf8');
    const separator = decoded.indexOf('|');
    if (separator <= 0 || separator === decoded.length - 1) {
      return null;
    }
    const timestampIso = decoded.slice(0, separator);
    const lastId = decoded.slice(separator + 1);
    if (!ISO_PREFIX.test(timestampIso) || lastId.includes('|') || !lastId.trim()) {
      return null;
    }
    return { timestampIso, lastId };
  } catch {
    return null;
  }
};
