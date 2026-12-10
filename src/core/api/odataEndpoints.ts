import { ODataQueryParams } from '../types/odata.types';

/**
 * SAP OData V4 Service Entity Sets and Actions
 * Service Namespace: com.sap.gateway.srvd_a2x.zptw_services.v0001
 * Service root: /sap/opu/odata4/sap/zptw_mamagement_srv/srvd_a2x/sap/zptw_services/0001/
 */
export const ODATA_ENTITIES = {
  // Main PTW Header EntitySet
  PERMIT_INFO: 'PermitInfo',
  PERMITS: 'PermitInfo', // backward compatibility alias

  // Child EntitySets
  WORKER: 'Worker',
  PPE: 'PPE',
  SAFETY: 'Safety',
  HAZARD_CONTROL: 'HazardControl',
  GAS_TEST: 'GasTest',
  ISOLATION: 'Isolation',
  ITEM: 'Item',
  ATTACHMENT: 'Attachment',
  APPROVAL: 'Approval',
  SHIFT_RENEWAL: 'ShiftRenewal',
  AUDIT_LOG: 'AuditLog',

  // Authentication & System
  USER_INFO: 'userinfo',
  USER_ROLE: 'UserRole',
  USER_ROLES: 'UserRole',
  PFCG_USERS: 'PFCGUsers',
  CONFIG: 'Config',
  CHECKLIST: 'Checklist',
  CHK: 'CHK',
  WORK_CENTER: 'WorkCenter',
  JSA: 'JSA',

  // Backward compatibility aliases
  HAZARDS: 'HazardControl',
  APPROVALS: 'Approval',
  ISOLATIONS: 'Isolation',
  GAS_TESTS: 'GasTest',
  AUDIT_ENTRIES: 'AuditLog',
  PLANTS: 'PlantMaster',
  EQUIPMENT: 'EquipmentMaster',
} as const;

/**
 * Deep Insert Navigation Collection Property Names (exact match with SAP metadata)
 */
export const ODATA_NAV_PROPERTIES = {
  WORKER: '_Worker',
  PPE: '_PPE',
  SAFETY: '_Safety',
  HAZARD_CONTROL: '_HazardControl',
  GAS_TEST: '_GasTest',
  ISOLATION: '_Isolation',
  ATTACHMENT: '_Attachment',
  APPROVAL: '_Approval',
  SHIFT_RENEWAL: '_ShiftRenewal',
  AUDIT_LOG: '_AuditLog',
  WORK_TYPE: '_WorkType',
  CHK: '_CHK',
  EQUIPMENT: '_Equipment',
  NATW: '_NATW',
} as const;

/**
 * SAP OData V4 Service Action Endpoints
 */
export const ODATA_ACTIONS = {
  APPROVE: 'Approval/com.sap.gateway.srvd_a2x.zptw_services.v0001.approve',
  REJECT: 'Approval/com.sap.gateway.srvd_a2x.zptw_services.v0001.reject',
  RESUBMIT: 'com.sap.gateway.srvd_a2x.zptw_services.v0001.Resubmit',
  ACCEPT_PERMIT: 'Approval/com.sap.gateway.srvd_a2x.zptw_services.v0001.acceptPermit',
  REJECT_ACCEPTOR: 'Approval/com.sap.gateway.srvd_a2x.zptw_services.v0001.rejectAcceptor',
  COMPLETE_AREA_OPERATOR: 'Approval/com.sap.gateway.srvd_a2x.zptw_services.v0001.completeAreaOperator',
  REJECT_AREA_OPERATOR: 'Approval/com.sap.gateway.srvd_a2x.zptw_services.v0001.rejectAreaOperator',
  // Permit Closure Actions (SAP RAP OData V4)
  CONFIRM_WORK_COMPLETION: 'com.sap.gateway.srvd_a2x.zptw_services.v0001.confirmWorkCompletion',
  COMPLETE_ACCEPTOR_CLOSURE: 'Approval/com.sap.gateway.srvd_a2x.zptw_services.v0001.completeAcceptorClosure',
  COMPLETE_AREA_OPERATOR_CLOSURE: 'Approval/com.sap.gateway.srvd_a2x.zptw_services.v0001.completeAreaOperatorClosure',
  COMPLETE_ISSUER_CLOSURE: 'com.sap.gateway.srvd_a2x.zptw_services.v0001.completeIssuerClosure',
  // Shift Handover Action (SAP RAP OData V4)
  SIGN_SHIFT_HANDOVER: 'com.sap.gateway.srvd_a2x.zptw_services.v0001.signShiftHandover',
  // Isolation & Normalization Actions
  APPROVE_ISOLATION: 'com.sap.gateway.srvd_a2x.zptw_services.v0001.approveIsolation',
  NORMALIZE_ISOLATION: 'com.sap.gateway.srvd_a2x.zptw_services.v0001.normalizeIsolation',
  NORMALIZE_ITEM: 'com.sap.gateway.srvd_a2x.zptw_services.v0001.normalizeItem',
} as const;

/**
 * Utility helper to build standard SAP OData V4 query strings
 */
export function buildODataQuery(params?: ODataQueryParams): string {
  if (!params) return '';

  const searchParams = new URLSearchParams();

  if (params.$select && params.$select.length > 0) {
    searchParams.set('$select', params.$select.join(','));
  }

  if (params.$expand && params.$expand.length > 0) {
    searchParams.set('$expand', params.$expand.join(','));
  }

  if (params.$filter) {
    searchParams.set('$filter', params.$filter);
  }

  if (params.$orderby) {
    searchParams.set('$orderby', params.$orderby);
  }

  if (typeof params.$top === 'number') {
    searchParams.set('$top', params.$top.toString());
  }

  if (typeof params.$skip === 'number') {
    searchParams.set('$skip', params.$skip.toString());
  }

  if (params.$count) {
    searchParams.set('$count', 'true');
  }

  const query = searchParams.toString();
  return query ? `?${query}` : '';
}
