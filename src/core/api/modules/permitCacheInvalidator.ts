type PermitMutationListener = (permitNo?: string) => void;

const listeners = new Set<PermitMutationListener>();

/**
 * Registers a cache-invalidation callback invoked whenever any permit workflow mutation succeeds.
 */
export function registerPermitCacheInvalidator(listener: PermitMutationListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Notifies registered caches (permit detail, plant summary, counts, audit logs)
 * immediately after an approval, acceptance, area-operator, or closure action completes.
 */
export function notifyPermitMutated(permitNo?: string): void {
  const cleanNo = permitNo?.trim().replace(/^'|'$/g, '');
  listeners.forEach((listener) => {
    try {
      listener(cleanNo || undefined);
    } catch {
      // Never allow cache listener errors to fail a succeeded SAP mutation
    }
  });
}
