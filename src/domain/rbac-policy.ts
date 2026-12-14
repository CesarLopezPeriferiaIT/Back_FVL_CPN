/**
 * Fail-closed RBAC policy matching the 5 institutional roles and 10 CPN modules
 * shared between AppMobile_FVL_CPN and Back_FVL_CPN.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

export type RoleCode = 1 | 2 | 3 | 4 | 5;

export type CpnModule =
  | 'PACIENTE_EPISODIO'
  | 'INGRESO_RIESGO'
  | 'TAMIZAJE_GENERAL'
  | 'TAMIZAJE_VIH'
  | 'ENDOCRINO_ESPECIAL'
  | 'INFEC_DIRIGIDA'
  | 'HTA_PREVENCION'
  | 'ECOGRAFIAS'
  | 'BIENESTAR_PARTO_CIERRE'
  | 'AUDITORIA_PARAMETROS';

export type CpnAction = 'READ' | 'CREATE' | 'REFER_EXPORT';

const SENSITIVE_MODULES: ReadonlySet<CpnModule> = new Set(['TAMIZAJE_VIH', 'INFEC_DIRIGIDA']);
const ALL_ACTIONS: readonly CpnAction[] = ['READ', 'CREATE', 'REFER_EXPORT'];
const READ_CREATE: readonly CpnAction[] = ['READ', 'CREATE'];
const READ_ONLY: readonly CpnAction[] = ['READ'];

const ROLE_PERMISSIONS: Readonly<
  Record<RoleCode, Readonly<Partial<Record<CpnModule, readonly CpnAction[]>>>>
> = {
  // 1: Médico General
  1: {
    PACIENTE_EPISODIO: READ_CREATE,
    INGRESO_RIESGO: READ_CREATE,
    TAMIZAJE_GENERAL: READ_CREATE,
    TAMIZAJE_VIH: READ_CREATE,
    ENDOCRINO_ESPECIAL: READ_CREATE,
    INFEC_DIRIGIDA: READ_CREATE,
    HTA_PREVENCION: READ_CREATE,
    ECOGRAFIAS: READ_CREATE,
    BIENESTAR_PARTO_CIERRE: ALL_ACTIONS,
    AUDITORIA_PARAMETROS: ['READ', 'REFER_EXPORT'],
  },
  // 2: Enfermero
  2: {
    PACIENTE_EPISODIO: READ_CREATE,
    INGRESO_RIESGO: READ_CREATE,
    TAMIZAJE_GENERAL: READ_CREATE,
    TAMIZAJE_VIH: READ_CREATE,
    HTA_PREVENCION: READ_CREATE,
    ECOGRAFIAS: READ_ONLY,
    BIENESTAR_PARTO_CIERRE: ALL_ACTIONS,
    AUDITORIA_PARAMETROS: ['READ', 'REFER_EXPORT'],
  },
  // 3: Enfermera/Auxiliar
  3: {
    PACIENTE_EPISODIO: READ_CREATE,
    INGRESO_RIESGO: READ_CREATE,
    TAMIZAJE_GENERAL: READ_ONLY,
    HTA_PREVENCION: READ_CREATE,
    BIENESTAR_PARTO_CIERRE: ['READ', 'REFER_EXPORT'],
  },
  // 4: Ginecólogo / Especialista
  4: {
    PACIENTE_EPISODIO: ALL_ACTIONS,
    INGRESO_RIESGO: ALL_ACTIONS,
    TAMIZAJE_GENERAL: ALL_ACTIONS,
    TAMIZAJE_VIH: ALL_ACTIONS,
    ENDOCRINO_ESPECIAL: ALL_ACTIONS,
    INFEC_DIRIGIDA: ALL_ACTIONS,
    HTA_PREVENCION: ALL_ACTIONS,
    ECOGRAFIAS: ALL_ACTIONS,
    BIENESTAR_PARTO_CIERRE: ALL_ACTIONS,
    AUDITORIA_PARAMETROS: ALL_ACTIONS,
  },
  // 5: Partera
  5: {
    PACIENTE_EPISODIO: READ_CREATE,
    INGRESO_RIESGO: READ_CREATE,
    TAMIZAJE_GENERAL: READ_ONLY,
    HTA_PREVENCION: READ_CREATE,
    BIENESTAR_PARTO_CIERRE: ALL_ACTIONS,
    AUDITORIA_PARAMETROS: ['REFER_EXPORT'],
  },
};

export const isValidRoleCode = (code: number): code is RoleCode =>
  code === 1 || code === 2 || code === 3 || code === 4 || code === 5;

export const hasModulePermission = (
  roleCode: number,
  module: CpnModule,
  action: CpnAction,
): boolean => {
  if (!isValidRoleCode(roleCode)) {
    return false;
  }
  const allowed = ROLE_PERMISSIONS[roleCode][module];
  return allowed ? allowed.includes(action) : false;
};

export const isSensitiveModule = (module: CpnModule): boolean => SENSITIVE_MODULES.has(module);
