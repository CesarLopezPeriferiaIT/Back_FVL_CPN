/**
 * Read-only report of the data synchronized from AppMobile_FVL_CPN. Runs the
 * queries of db/07-consulta-sincronizacion.sql (single source of truth) with
 * the .env connection and prints each result as a console table, dates in
 * Colombia time.
 *
 * Uso: npm run sync:ver            todas las consultas
 *      npm run sync:ver -- 1 3     solo las consultas 1 y 3
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { loadConfig } from '../src/config/env.js';
import { createMssqlPool } from '../src/infrastructure/db/mssql-pool.js';

type Query = { readonly number: number; readonly title: string; readonly sql: string };

const SQL_FILE = fileURLToPath(new URL('../db/07-consulta-sincronizacion.sql', import.meta.url));

const COLOMBIA = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Bogota',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Separa el archivo en consultas por sus encabezados "-- N. Titulo". */
const parseQueries = (text: string): readonly Query[] => {
  const body = text.split(/^GO\s*$/m).at(-1) ?? text;
  const queries: Query[] = [];
  const header = /^-- (\d+)\. (.+)$/gm;
  const marks = [...body.matchAll(header)];
  marks.forEach((mark, index) => {
    const start = (mark.index ?? 0) + mark[0].length;
    const end = marks[index + 1]?.index ?? body.length;
    queries.push({
      number: Number(mark[1]),
      title: (mark[2] ?? '').trim(),
      sql: body.slice(start, end).trim(),
    });
  });
  return queries;
};

/** Fechas en hora de Colombia, binarios en hex; lo demás tal cual. */
const formatValue = (value: unknown): unknown => {
  if (value instanceof Date) {
    return COLOMBIA.format(value);
  }
  if (Buffer.isBuffer(value)) {
    return value.toString('hex');
  }
  return value;
};

const formatRow = (row: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(row).map(([key, value]) => [key, formatValue(value)]));

const main = async (): Promise<void> => {
  const selected = new Set(process.argv.slice(2).map(Number).filter(Number.isInteger));
  const queries = parseQueries(readFileSync(SQL_FILE, 'utf8')).filter(
    (query) => selected.size === 0 || selected.has(query.number),
  );
  if (queries.length === 0) {
    process.stdout.write('No hay consultas que coincidan con los números indicados.\n');
    return;
  }

  const pool = await createMssqlPool(loadConfig().db);
  try {
    for (const query of queries) {
      process.stdout.write(`\n=== ${query.number}. ${query.title} ===\n`);
      const result = await pool.request().query<Record<string, unknown>>(query.sql);
      if (result.recordset.length === 0) {
        process.stdout.write('(sin filas)\n');
      } else {
        console.table(result.recordset.map(formatRow));
      }
    }
  } finally {
    await pool.close();
  }
};

main().catch((error: unknown) => {
  process.stderr.write(
    `No fue posible consultar la sincronización: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
