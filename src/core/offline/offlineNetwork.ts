import { ODATA_ENTITIES } from '../api/odataEndpoints';

export type SapReachabilityState = 'ONLINE' | 'AUTH_REQUIRED' | 'UNREACHABLE';

/**
 * Distinguishes true network/gateway unreachability from SAP authentication (401/403)
 * or business validation (400/409/422) errors.
 */
export function isNetworkUnreachableError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!err || typeof err !== 'object') {
    return false;
  }
  const anyErr = err as {
    beforeSend?: boolean;
    code?: string;
    message?: string;
    name?: string;
    response?: { status?: number };
  };
  if (anyErr.beforeSend) return false;
  const status = anyErr.response?.status;
  if (status === 401 || status === 403 || status === 400 || status === 404 || status === 409 || status === 422) {
    return false;
  }
  if (status === 502 || status === 503 || status === 504) {
    return true;
  }
  if (anyErr.code === 'ERR_NETWORK' || anyErr.code === 'ECONNABORTED' || anyErr.code === 'ETIMEDOUT') {
    return true;
  }
  if (!anyErr.response) {
    const msg = String(anyErr.message || '').toLowerCase();
    if (
      msg.includes('network error') ||
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('timeout') ||
      msg.includes('load failed') ||
      msg.includes('internet') ||
      msg.includes('offline')
    ) {
      return true;
    }
  }
  return false;
}

const DEFAULT_BASE_URL =
  (import.meta as any).env?.VITE_ODATA_BASE_URL ||
  '/sap/opu/odata4/sap/zptw_mamagement_srv/srvd_a2x/sap/zptw_services/0001/';

/**
 * Performs a lightweight read-only SAP OData probe instead of hitting ICF logoff.
 * Returns ONLINE (2xx/3xx), AUTH_REQUIRED (401/403), or UNREACHABLE (network/timeout/502-504).
 */
export async function probeSapReachability(
  client?: string,
  timeoutMs = 3500
): Promise<SapReachabilityState> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'UNREACHABLE';
  }
  if (typeof fetch !== 'function') {
    return 'ONLINE';
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const base = String(DEFAULT_BASE_URL || '/').replace(/\/?$/, '/');
    const query = client ? `?$top=1&sap-client=${encodeURIComponent(client)}` : '?$top=1';
    const res = await fetch(`${base}${ODATA_ENTITIES.USER_INFO}${query}`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller?.signal
    });
    if (res.status === 401 || res.status === 403) {
      return 'AUTH_REQUIRED';
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      return 'UNREACHABLE';
    }
    return 'ONLINE';
  } catch {
    return 'UNREACHABLE';
  } finally {
    if (timer) clearTimeout(timer);
  }
}
