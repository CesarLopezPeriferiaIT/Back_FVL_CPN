/**
 * Property-based tests for Back_FVL_CPN fail-closed RBAC policy.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  hasModulePermission,
  isSensitiveModule,
  isValidRoleCode,
  type CpnAction,
  type CpnModule,
  type RoleCode,
} from '../../src/domain/rbac-policy.js';

const ALL_MODULES: readonly CpnModule[] = [
  'PACIENTE_EPISODIO',
  'INGRESO_RIESGO',
  'TAMIZAJE_GENERAL',
  'TAMIZAJE_VIH',
  'ENDOCRINO_ESPECIAL',
  'INFEC_DIRIGIDA',
  'HTA_PREVENCION',
  'ECOGRAFIAS',
  'BIENESTAR_PARTO_CIERRE',
  'AUDITORIA_PARAMETROS',
];

const ALL_ACTIONS: readonly CpnAction[] = ['READ', 'CREATE', 'REFER_EXPORT'];
const ALL_ROLES: readonly RoleCode[] = [1, 2, 3, 4, 5];

describe('Back_FVL_CPN RBAC policy (PBT)', () => {
  it('denies any invalid role code fail-closed across every module and action', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -100, max: 100 }).filter((r) => !isValidRoleCode(r)),
        fc.constantFrom(...ALL_MODULES),
        fc.constantFrom(...ALL_ACTIONS),
        (invalidRole, module, action) => {
          expect(hasModulePermission(invalidRole, module, action)).toBe(false);
        },
      ),
    );
  });

  it('grants Ginecologo (role 4) a superset of every other role permissions', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_ROLES),
        fc.constantFrom(...ALL_MODULES),
        fc.constantFrom(...ALL_ACTIONS),
        (roleCode, module, action) => {
          if (hasModulePermission(roleCode, module, action)) {
            expect(hasModulePermission(4, module, action)).toBe(true);
          }
        },
      ),
    );
  });

  it('restricts sensitive modules (TAMIZAJE_VIH, INFEC_DIRIGIDA) for roles 3 and 5', () => {
    expect(isSensitiveModule('TAMIZAJE_VIH')).toBe(true);
    expect(isSensitiveModule('INFEC_DIRIGIDA')).toBe(true);
    for (const restricted of [3, 5] as const) {
      expect(hasModulePermission(restricted, 'TAMIZAJE_VIH', 'READ')).toBe(false);
      expect(hasModulePermission(restricted, 'INFEC_DIRIGIDA', 'READ')).toBe(false);
    }
  });
});
