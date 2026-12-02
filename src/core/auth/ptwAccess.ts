/** Functional permissions come exclusively from active SAP UserRole records. */
export function activePtwRoles(records: Array<{ SAP_USER: string; PTW_ROLE: string; ACTIVE: unknown }>, userId: string): string[] {
  return [...new Set(records.filter(r =>
    r.SAP_USER?.trim().toUpperCase() === userId.trim().toUpperCase() && r.ACTIVE === 'X'
  ).map(r => r.PTW_ROLE?.trim().toUpperCase()).filter(r => /^(Z)?PTW_/.test(r || '')))];
}

export function normalizePtwRoles(roles: string[]): string[] {
  const result = new Set<string>();
  const groups = [
    ['PTW_ACCP', 'PTW_ACCEPTOR'],
    ['PTW_AREA_OPP', 'PTW_AOPR', 'PTW_AREA_OWNER'],
    ['PTW_ISO_REQ', 'PTW_ISOLATOR', 'PTW_ISOLATION_REQUESTOR'],
    ['PTW_GAS', 'PTW_GAS_TESTER'], ['PTW_HOLD', 'PTW_HOLDER'],
    ['PTW_ISSU', 'PTW_ISSUER'], ['PTW_SAFE', 'PTW_SAFETY_OFFICER'],
  ];
  for (const role of roles) {
    const clean = role.trim().toUpperCase();
    if (!/^(Z)?PTW_/.test(clean)) continue;
    const bare = clean.startsWith('Z') ? clean.slice(1) : clean;
    for (const alias of groups.find(g => g.includes(bare)) || [bare]) {
      result.add(alias);
      result.add(`Z${alias}`);
    }
  }
  // Approval tiers are deliberately not expanded into other tiers.
  return [...result];
}

export interface UserRoleScopeEntry {
  role: string;
  plant: string;
  workCenter: string;
}

export function extractUserRoleScopes(
  records: Array<{
    SAP_USER?: string;
    PTW_ROLE?: string;
    ACTIVE?: unknown;
    PLANT?: string;
    WORKCENTER?: string;
    Plant?: string;
    WorkCenter?: string;
    Werks?: string;
    WERKS?: string;
    Arbpl?: string;
    ARBPL?: string;
  }>,
  userId: string
): UserRoleScopeEntry[] {
  const cleanUser = userId.trim().toUpperCase();
  return records
    .filter(
      (r) =>
        (r.SAP_USER || '').trim().toUpperCase() === cleanUser &&
        r.ACTIVE === 'X' &&
        /^(Z)?PTW_/.test((r.PTW_ROLE || '').trim().toUpperCase())
    )
    .map((r) => ({
      role: (r.PTW_ROLE || '').trim().toUpperCase(),
      plant: (r.PLANT ?? r.Plant ?? r.Werks ?? r.WERKS ?? '').trim().toUpperCase(),
      workCenter: (r.WORKCENTER ?? r.WorkCenter ?? r.Arbpl ?? r.ARBPL ?? '').trim().toUpperCase(),
    }));
}

export interface WorkspaceScopePair {
  plant: string;
  workCenter: string;
}

export interface WorkspaceUserScope {
  plant: string;
  plants: string[];
  workCenter: string;
  workCenters: string[];
  pairs: WorkspaceScopePair[];
  scopeKey: string;
  isScoped: boolean;
}

/**
 * Resolves the active user's strict Plant + Work Center scope pairs for a given workspace's roles.
 * Only PTW_ADMIN / ZPTW_ADMIN receive unscoped access; non-admin users must have both Plant and Work Center assigned.
 */
export function resolveWorkspaceScope(
  user: {
    plant?: string;
    workCenter?: string;
    workCenters?: string[];
    roleScopes?: Array<{ role: string; plant: string; workCenter: string }>;
  } | null | undefined,
  targetRoles: readonly string[],
  isAdmin: boolean
): WorkspaceUserScope {
  if (!user || isAdmin) {
    const p = (user?.plant || '').trim().toUpperCase();
    return {
      plant: p,
      plants: p ? [p] : [],
      workCenter: '',
      workCenters: [],
      pairs: [],
      scopeKey: isAdmin ? 'ADMIN' : 'ANON',
      isScoped: !isAdmin
    };
  }

  const normalizedTargets = new Set(normalizePtwRoles([...targetRoles]));
  const allRoleScopes = user.roleScopes || [];
  const hasTargetFilter = targetRoles.length > 0;
  const matchingScopes = hasTargetFilter
    ? allRoleScopes.filter((s) => {
        const expanded = normalizePtwRoles([s.role]);
        return expanded.some((r) => normalizedTargets.has(r));
      })
    : allRoleScopes;

  // Never fall back to unrelated roles when targetRoles were explicitly requested and roleScopes exists.
  const scopedEntries =
    hasTargetFilter && allRoleScopes.length > 0 ? matchingScopes : allRoleScopes;

  const fallbackPlant = (user.plant || '').trim().toUpperCase();
  const rawPairs: WorkspaceScopePair[] = [];

  if (allRoleScopes.length > 0) {
    for (const entry of scopedEntries) {
      const p = (entry.plant || '').trim().toUpperCase();
      const wc = (entry.workCenter || '').trim().toUpperCase();
      if (p && wc) {
        rawPairs.push({ plant: p, workCenter: wc });
      }
    }
  } else {
    const wcs = (
      user.workCenters?.length
        ? user.workCenters
        : user.workCenter
        ? [user.workCenter]
        : []
    )
      .map((v) => v.trim().toUpperCase())
      .filter(Boolean);

    if (fallbackPlant && wcs.length > 0) {
      for (const wc of wcs) {
        rawPairs.push({ plant: fallbackPlant, workCenter: wc });
      }
    }
  }

  const seenPairs = new Set<string>();
  const pairs: WorkspaceScopePair[] = [];
  for (const pair of rawPairs) {
    const key = `${pair.plant}::${pair.workCenter}`;
    if (!seenPairs.has(key)) {
      seenPairs.add(key);
      pairs.push(pair);
    }
  }

  const plants = Array.from(new Set(pairs.map((p) => p.plant).filter(Boolean)));
  const workCenters = Array.from(new Set(pairs.map((p) => p.workCenter).filter(Boolean)));
  const scopeKey = pairs.map((p) => `${p.plant}:${p.workCenter}`).join('|');

  return {
    plant: plants[0] || '',
    plants,
    workCenter: workCenters[0] || '',
    workCenters,
    pairs,
    scopeKey: scopeKey || 'UNSCOPED_EMPTY',
    isScoped: true
  };
}

/**
 * Returns the allowed Work Center codes for a selected Plant (respecting Plant + WorkCenter pairing).
 * Returns undefined only for unscoped Admin users.
 */
export function getScopedWorkCentersForPlant(
  scope: WorkspaceUserScope,
  plant?: string
): string[] | undefined {
  if (!scope.isScoped) return undefined;
  if (scope.pairs.length === 0) return [];
  const cleanPlant = (plant || '').trim().toUpperCase();
  if (!cleanPlant || cleanPlant === 'ALL') {
    return scope.workCenters;
  }
  const matchingPairs = scope.pairs.filter((p) => p.plant === cleanPlant);
  return Array.from(new Set(matchingPairs.map((p) => p.workCenter).filter(Boolean)));
}

/**
 * Strictly checks whether a permit's Plant (Werks) and Work Center (Arbpl)
 * match an assigned Plant + WorkCenter pair in the user's scope. Admins bypass this check.
 */
export function isPermitInUserScope(
  permit: { Werks?: string; Arbpl?: string } | null | undefined,
  scope: WorkspaceUserScope,
  isAdmin: boolean
): boolean {
  if (isAdmin || !permit) return true;
  if (!scope.pairs || scope.pairs.length === 0) return false;

  const permitPlant = (permit.Werks || '').trim().toUpperCase();
  const permitWc = (permit.Arbpl || '').trim().toUpperCase();
  if (!permitPlant || !permitWc) return false;

  return scope.pairs.some(
    (pair) =>
      Boolean(pair.plant) &&
      Boolean(pair.workCenter) &&
      permitPlant === pair.plant &&
      permitWc === pair.workCenter
  );
}

/**
 * Restricts Plant dropdown options to the user's assigned Plant(s) when non-admin.
 */
export function filterPlantOptionsForScope(
  allOptions: Array<{ value: string; label: string }>,
  scope: WorkspaceUserScope,
  isAdmin: boolean
): Array<{ value: string; label: string }> {
  if (isAdmin) return allOptions;
  if (scope.plants.length === 0) return [];
  const allowedSet = new Set(scope.plants);
  const filtered = allOptions.filter((opt) => allowedSet.has(opt.value.trim().toUpperCase()));
  for (const code of scope.plants) {
    if (!filtered.some((opt) => opt.value.trim().toUpperCase() === code)) {
      filtered.push({ value: code, label: code });
    }
  }
  return filtered;
}
