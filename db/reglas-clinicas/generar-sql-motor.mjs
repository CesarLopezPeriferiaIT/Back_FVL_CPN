#!/usr/bin/env node
/**
 * Genera data/cargar-motor-cpn.sql a partir del JSON del motor de reglas CPN.
 *
 * Compuerta (si algo falla, no escribe nada):
 *  1. La versión del JSON es CPN-base-x.y.z.
 *  2. Estructura: ids únicos, pantallas y destinos conocidos, acciones del
 *     contrato y una regla por defecto por pantalla.
 *  3. Cada regla tiene al menos un caso de prueba.
 *  4. Todas las pruebas del motor pasan (node --test y arnés de propuestas).
 *
 * Uso (desde Back_FVL_CPN):
 *   node db/reglas-clinicas/generar-sql-motor.mjs [--motor <carpeta motor_reglas_cpn>] [--reglas <archivo>]
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Valores propios de CPN (lineamientos, Guía de adopción). El UUID es fijo en todos los ambientes.
export const CPN_MOTOR = Object.freeze({
  versionId: '51431ed5-1adf-4f64-b961-8258c0425aa7',
  app: 'CPN',
  versionNombre: 'CPN-motor-reglas',
  codigo: 'CPN.REGLAS.PAQUETE',
  patronVersion: /^CPN-base-(\d+\.\d+\.\d+)$/,
  prefijoRuleSet: 'cpn-reglas-',
});

// Acciones que entiende motor_reglas_cpn (incluye remision y notificacion, DEC-03).
const ACCIONES_CONOCIDAS = new Set([
  'navegar',
  'alerta',
  'conducta',
  'remision',
  'notificacion',
  'resultado',
  'pendiente',
  'cerrar',
]);

const AQUI = dirname(fileURLToPath(import.meta.url));

/** JSON canónico: llaves ordenadas en todos los niveles y sin espacios. */
export const canonicalJson = (valor) => {
  if (Array.isArray(valor)) return `[${valor.map(canonicalJson).join(',')}]`;
  if (valor !== null && typeof valor === 'object') {
    return `{${Object.keys(valor)
      .sort()
      .filter((k) => valor[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(valor[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(valor);
};

export const sha256Hex = (texto) => createHash('sha256').update(texto, 'utf8').digest('hex');

/** Escapa todo carácter no ASCII como \uXXXX: el JSON resultante es equivalente y el SQL queda en ASCII puro. */
export const jsonAscii = (valor) =>
  JSON.stringify(valor).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** Revisa estructura, acciones, destinos y cobertura de casos. Devuelve la lista de errores. */
export const validarMotor = (motor, idsConCaso) => {
  const errores = [];
  if (typeof motor.version !== 'string' || !CPN_MOTOR.patronVersion.test(motor.version)) {
    errores.push(`version debe ser CPN-base-x.y.z (recibido: ${String(motor.version)})`);
  }
  const pantallas = new Set((motor.pantallas ?? []).map((p) => p.id));
  const terminales = new Set(motor.meta?.nodosTerminales ?? []);
  const reglas = motor.reglas ?? [];
  if (pantallas.size === 0) errores.push('El motor no tiene pantallas.');
  if (reglas.length === 0) errores.push('El motor no tiene reglas.');

  const vistos = new Set();
  const defectos = new Map();
  for (const regla of reglas) {
    if (vistos.has(regla.id)) errores.push(`Regla duplicada: ${regla.id}`);
    vistos.add(regla.id);
    if (!pantallas.has(regla.pantalla)) errores.push(`${regla.id}: pantalla desconocida ${regla.pantalla}`);
    if (regla.esPorDefecto) defectos.set(regla.pantalla, (defectos.get(regla.pantalla) ?? 0) + 1);
    for (const accion of regla.acciones ?? []) {
      if (!ACCIONES_CONOCIDAS.has(accion.tipo)) errores.push(`${regla.id}: acción desconocida ${accion.tipo}`);
      if (accion.tipo === 'navegar') {
        const dinamico = typeof accion.destinoDesdeVariable === 'string';
        if (!dinamico && !pantallas.has(accion.destino) && !terminales.has(accion.destino)) {
          errores.push(`${regla.id}: destino desconocido ${String(accion.destino)}`);
        }
      }
    }
    if (!idsConCaso.has(regla.id)) errores.push(`${regla.id}: no tiene caso de prueba`);
  }
  for (const id of pantallas) {
    const total = defectos.get(id) ?? 0;
    if (total !== 1) errores.push(`Pantalla ${id}: debe tener exactamente una regla por defecto (tiene ${total})`);
  }
  return errores;
};

/** Ids de regla con caso: sección `casos` del JSON o, mientras no exista, las pruebas y las propuestas con caso. */
const idsConCasoDe = (motor, carpetaMotor) => {
  if (Array.isArray(motor.casos)) return new Set(motor.casos.map((c) => c.regla));
  const textos = ['tests/motor.test.ts', 'tests/motor_v1_2_0.test.ts']
    .map((f) => join(carpetaMotor, f))
    .filter(existsSync)
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
  const ids = new Set(motor.reglas.map((r) => r.id).filter((id) => textos.includes(id)));
  const propuestas = join(carpetaMotor, 'propuestas/reglas_propuestas_v1.2.0.json');
  if (existsSync(propuestas)) {
    for (const p of JSON.parse(readFileSync(propuestas, 'utf8')).propuestas ?? []) {
      if (p.casoPrueba?.dispara && p.regla?.id) ids.add(p.regla.id);
    }
  }
  return ids;
};

const correrPruebas = (carpetaMotor) => {
  const fallos = [];
  for (const prueba of ['tests/motor.test.ts', 'tests/motor_v1_2_0.test.ts']) {
    const r = spawnSync(process.execPath, ['--test', prueba], { cwd: carpetaMotor, encoding: 'utf8' });
    if (r.status !== 0) fallos.push(`${prueba} falló (código ${r.status})`);
  }
  const arnes = spawnSync(process.execPath, ['propuestas/harness_propuestas.ts'], { cwd: carpetaMotor, encoding: 'utf8' });
  if (arnes.status !== 0 || !/"fallos":\s*\[\]/.test(arnes.stdout)) fallos.push('El arnés de propuestas reporta fallos.');
  return fallos;
};

const literalSql = (texto) => texto.replace(/'/g, "''");

/** Arma el script SQL idempotente y en ASCII. */
export const construirSql = ({ motor, rutaFuente, generadoEn }) => {
  const textoJson = jsonAscii(motor);
  const huella = sha256Hex(canonicalJson(motor));
  const ruleSetId = `${CPN_MOTOR.prefijoRuleSet}${huella.slice(0, 16)}`;
  const fuente = literalSql(rutaFuente).replace(/[^\x20-\x7e]/g, '?');
  const trozos = textoJson.match(/[\s\S]{1,3000}/g) ?? [];
  const lineasTexto = trozos.map((t) => `SET @texto = CONCAT(@texto, N'${literalSql(t)}');`).join('\n');
  const { versionId, app, versionNombre, codigo } = CPN_MOTOR;

  const sql = `-- ============================================================================
-- cargar-motor-cpn.sql  (GENERADO: no lo edite a mano)
-- Generador : db/reglas-clinicas/generar-sql-motor.mjs
-- Fuente    : ${fuente}
-- Version   : ${motor.version}
-- ruleSetId : ${ruleSetId}
-- SHA-256   : ${huella} (JSON canonico)
-- Generado  : ${generadoEn}
--
-- Carga el motor de reglas CPN en una sola fila de mat_parametro_valor,
-- colgada de la fila fija ${versionId} de mat_parametro_version.
-- Idempotente: crea la fila de version si falta y actualiza la del paquete.
-- Requisito: 001_mat_parametro_valor_texto_max.sql ya ejecutado.
-- Ejecuta: DBA (usuario administrador) en local, dev, qas y prd.
-- ============================================================================

SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF DB_NAME() <> N'BD_CONTROL_PRENATAL'
    THROW 51301, N'Conectese a BD_CONTROL_PRENATAL antes de ejecutar este script.', 1;
IF OBJECT_ID(N'dbo.mat_parametro_version', N'U') IS NULL OR OBJECT_ID(N'dbo.mat_parametro_valor', N'U') IS NULL
    THROW 51302, N'Faltan las tablas mat_parametro_version o mat_parametro_valor.', 1;
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.mat_parametro_valor') AND name = N'texto' AND max_length = -1)
    THROW 51303, N'texto no es NVARCHAR(MAX): ejecute primero 001_mat_parametro_valor_texto_max.sql.', 1;
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_mat_parametro_valor_2' AND definition LIKE N'%${codigo}%')
    THROW 51304, N'Falta CK_mat_parametro_valor_2 con ${codigo}: ejecute 001_mat_parametro_valor_texto_max.sql.', 1;
GO

DECLARE @texto NVARCHAR(MAX) = N'';
${lineasTexto}

IF ISJSON(@texto) <> 1
    THROW 51305, N'El paquete armado no es JSON valido.', 1;
IF JSON_VALUE(@texto, '$.version') <> N'${motor.version}'
    THROW 51306, N'La version del paquete armado no coincide con la esperada.', 1;

BEGIN TRANSACTION;

IF NOT EXISTS (SELECT 1 FROM dbo.mat_parametro_version WHERE id = '${versionId}')
    INSERT dbo.mat_parametro_version (id, app, version, aprobador_id, aprobado_en, vigente_desde, huella, fuente)
    VALUES ('${versionId}', '${app}', N'${versionNombre}', NULL, NULL, NULL, NULL,
            N'Motor de reglas CPN: una fila fija; el paquete vive en mat_parametro_valor (${codigo}).');

IF EXISTS (SELECT 1 FROM dbo.mat_parametro_valor WHERE version_id = '${versionId}' AND codigo = '${codigo}')
    UPDATE dbo.mat_parametro_valor
    SET numero = NULL, texto = @texto, unidad = NULL, referencia = N'${motor.version} | ${ruleSetId}'
    WHERE version_id = '${versionId}' AND codigo = '${codigo}';
ELSE
    INSERT dbo.mat_parametro_valor (version_id, codigo, numero, texto, unidad, referencia)
    VALUES ('${versionId}', '${codigo}', NULL, @texto, NULL, N'${motor.version} | ${ruleSetId}');

COMMIT TRANSACTION;
GO

-- Verificacion: version, ruleSetId esperado y largo del paquete.
SELECT v.app, v.version AS fila_version, p.codigo, p.referencia,
       JSON_VALUE(p.texto, '$.version') AS version_motor, LEN(p.texto) AS largo
FROM dbo.mat_parametro_valor p
JOIN dbo.mat_parametro_version v ON v.id = p.version_id
WHERE p.version_id = '${versionId}' AND p.codigo = '${codigo}';
GO
`;
  return { sql, ruleSetId, huella, largo: textoJson.length };
};

const leerArgs = (argv) => {
  const args = { motor: resolve(AQUI, '../../../motor_reglas_cpn'), reglas: 'reglas/reglas_cpn_v1.2.0.json' };
  for (let i = 0; i < argv.length; i += 2) {
    if (argv[i] === '--motor') args.motor = resolve(argv[i + 1]);
    else if (argv[i] === '--reglas') args.reglas = argv[i + 1];
    else throw new Error(`Argumento desconocido: ${argv[i]}`);
  }
  return args;
};

const main = () => {
  const args = leerArgs(process.argv.slice(2));
  const rutaReglas = resolve(args.motor, args.reglas);
  const motor = JSON.parse(readFileSync(rutaReglas, 'utf8'));

  const errores = validarMotor(motor, idsConCasoDe(motor, args.motor));
  if (errores.length === 0) errores.push(...correrPruebas(args.motor));
  if (errores.length > 0) {
    console.error(`No se generó el script: ${errores.length} problema(s).`);
    for (const e of errores.slice(0, 30)) console.error(`  - ${e}`);
    process.exit(1);
  }

  const { sql, ruleSetId, huella, largo } = construirSql({
    motor,
    rutaFuente: `motor_reglas_cpn/${args.reglas}`,
    generadoEn: new Date().toISOString(),
  });
  const salida = join(AQUI, 'data/cargar-motor-cpn.sql');
  mkdirSync(dirname(salida), { recursive: true });
  writeFileSync(salida, sql, 'ascii');
  console.log(`OK ${salida}`);
  console.log(`   version ${motor.version} · ruleSetId ${ruleSetId} · sha256 ${huella.slice(0, 16)}… · ${largo} caracteres`);
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
