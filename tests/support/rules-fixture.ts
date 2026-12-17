/**
 * Minimal CPN motor JSON (CPN-base contract) and an in-memory rules repository
 * for tests: the backend no longer ships a rules file, it reads the DB row.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import { createRulesCatalogRepository } from '../../src/infrastructure/rules/mssql-rules-catalog-repository.js';

export const RULES_FIXTURE = {
  version: 'CPN-base-1.2.0',
  meta: {
    nombre: 'Motor de Reglas - Control Prenatal (CPN) · prueba',
    version: '1.2.0',
    fecha: '2026-12-14',
    nodosTerminales: ['FIN_VISITA'],
  },
  catalogos: {
    municipiosDane: [{ codigo: '76109', endemicoMalaria: true, endemicoChagas: false }],
  },
  pantallas: [{ id: 'P01' }, { id: 'P02' }],
  variables: {
    sospecha_embarazo_confirmada: {
      tipo: 'boolean',
      etiqueta: '¿Embarazo confirmado?',
    },
  },
  reglas: [
    {
      id: 'R-001',
      pantalla: 'P01',
      prioridad: 1,
      esPorDefecto: false,
      condicion: { var: 'sospecha_embarazo_confirmada', op: '==', valor: true },
      acciones: [{ tipo: 'navegar', destino: 'P02' }],
    },
    {
      id: 'R-002',
      pantalla: 'P01',
      prioridad: 999,
      esPorDefecto: true,
      acciones: [],
    },
    {
      id: 'R-003',
      pantalla: 'P02',
      prioridad: 999,
      esPorDefecto: true,
      acciones: [{ tipo: 'navegar', destino: 'FIN_VISITA' }],
    },
  ],
  parametros: {
    schema: 'fvl.cpn.parametros.v1',
    version: 'CPN-param-1.0.0',
    valores: {
      CPN_PESO_NACER_MIN_G: { numero: 300, unidad: 'g', referencia: 'PRD_CPN_2026' },
    },
  },
  validaciones: { 'AMB-19': { estado: 'pendiente', fuente: 'prueba', alcance: 'prueba' } },
} as const;

export const RULES_FIXTURE_TEXT = JSON.stringify(RULES_FIXTURE);

export const createFixtureRulesRepository = (texto: string | null = RULES_FIXTURE_TEXT) =>
  createRulesCatalogRepository({ readText: async () => texto });
