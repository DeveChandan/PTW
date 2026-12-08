import { getDefaultSapClient } from '../auth/sapClient';
import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { ODataErrorResponse } from '../types/odata.types';

// Read configuration from environment or fallback
const ODATA_BASE_URL = import.meta.env.VITE_ODATA_BASE_URL || '/sap/opu/odata4/sap/zptw_mamagement_srv/srvd_a2x/sap/zptw_services/0001/';
const SAP_CLIENT = getDefaultSapClient();

export interface BatchChangesetRequest {
  method?: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  url: string;
  body?: unknown;
}

export interface BatchSubResponse<T = any> {
  status: number;
  statusText: string;
  data: T | null;
}

export function buildODataBatchChangesetBody(
  requests: BatchChangesetRequest[],
  batchBoundary: string,
  changesetBoundary: string
): string {
  const CRLF = '\r\n';
  const lines: string[] = [
    `--${batchBoundary}`,
    `Content-Type: multipart/mixed; boundary=${changesetBoundary}`,
    ''
  ];

  requests.forEach((req, idx) => {
    const method = req.method || 'POST';
    const cleanUrl = req.url.replace(/^\/+/, '');
    const hasBody = req.body !== undefined && req.body !== null;
    const jsonBody = hasBody ? JSON.stringify(req.body) : '';

    lines.push(`--${changesetBoundary}`);
    lines.push('Content-Type: application/http');
    lines.push('Content-Transfer-Encoding: binary');
    lines.push(`Content-ID: ${idx + 1}`);
    lines.push('');
    lines.push(`${method} ${cleanUrl} HTTP/1.1`);
    lines.push('Accept: application/json');
    if (hasBody) {
      lines.push('Content-Type: application/json');
    }
    lines.push('');
    if (hasBody) {
      lines.push(jsonBody);
    }
  });

  lines.push(`--${changesetBoundary}--`);
  lines.push(`--${batchBoundary}--`);
  lines.push('');
  return lines.join(CRLF);
}

export function parseODataBatchResponse<T = any>(rawText: string): BatchSubResponse<T>[] {
  if (!rawText || typeof rawText !== 'string') return [];
  const results: BatchSubResponse<T>[] = [];
  const httpPattern = /HTTP\/1\.[01]\s+(\d{3})\s*([^\r\n]*)/g;
  const matches = [...rawText.matchAll(httpPattern)];

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const status = Number.parseInt(m[1], 10);
    const statusText = (m[2] || '').trim();
    const startIdx = (m.index ?? 0) + m[0].length;
    const endIdx = i + 1 < matches.length ? (matches[i + 1].index ?? rawText.length) : rawText.length;
    const chunk = rawText.slice(startIdx, endIdx);

    // Body starts after the blank line (\r\n\r\n or \n\n) following the sub-response HTTP headers
    const blankMatch = /\r?\n\r?\n/.exec(chunk);
    let data: T | null = null;
    if (blankMatch) {
      const afterHeaders = chunk.slice(blankMatch.index + blankMatch[0].length);
      // Trim trailing multipart boundary if present
      const bodyOnly = afterHeaders.split(/\r?\n--[A-Za-z0-9_.-]+/)[0].trim();
      if (bodyOnly.startsWith('{') || bodyOnly.startsWith('[')) {
        try {
          data = JSON.parse(bodyOnly) as T;
        } catch {
          data = null;
        }
      }
    }

    results.push({ status, statusText, data });
  }

  return results;
}

class SapODataClient {
  public instance: AxiosInstance;
  private csrfToken: string | null = null;
  private isFetchingToken: Promise<string | null> | null = null;

  constructor() {
    this.instance = axios.create({
      baseURL: ODATA_BASE_URL,
      timeout: 30000,
      params: SAP_CLIENT ? { 'sap-client': SAP_CLIENT } : {},
      withCredentials: true, // Send SAP session cookies
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      }
    });

    this.setClient(SAP_CLIENT);
    this.setupInterceptors();
  }

  private onSessionExpiredHandler?: () => void;

  /**
   * Set basic auth credentials for SAP Gateway
   */
  public setCredentials(username?: string, password?: string): void {
    if (username && password) {
      const encoded = btoa(`${username}:${password}`);
      this.instance.defaults.headers.common['Authorization'] = `Basic ${encoded}`;
    } else {
      delete this.instance.defaults.headers.common['Authorization'];
    }
  }

  public setClient(client: string): void {
    if (client && !/^\d{3}$/.test(client)) throw new Error('SAP client must contain three digits.');
    if (client) {
      this.instance.defaults.headers.common['sap-client'] = client;
      this.instance.defaults.params = { 'sap-client': client };
    } else {
      delete this.instance.defaults.headers.common['sap-client'];
      this.instance.defaults.params = {};
    }
    this.csrfToken = null;
  }

  /**
   * Clears stored credentials and cached CSRF tokens on SAP logoff
   */
  public clearCredentials(): void {
    delete this.instance.defaults.headers.common['Authorization'];
    this.csrfToken = null;
    this.isFetchingToken = null;
  }

  /**
   * Register a listener for 401 Unauthorized responses to trigger session expiration
   */
  public onSessionExpired(handler: () => void): void {
    this.onSessionExpiredHandler = handler;
  }

  /**
   * Trigger SAP ICF session logoff if reachable
   */
  public async triggerIcfLogoff(): Promise<void> {
    try {
      await axios.get('/sap/public/bc/icf/logoff', { withCredentials: true, timeout: 3000 });
    } catch {
      // Ignored in offline / proxy dev environments
    }
  }

  private setupInterceptors(): void {
    // Request Interceptor: Attach cached CSRF token to modifying methods
    this.instance.interceptors.request.use(
      async (config: InternalAxiosRequestConfig) => {
        const method = config.method?.toUpperCase();
        const isModifying = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method || '');

        if (isModifying) {
          if (!this.csrfToken) {
            this.csrfToken = await this.fetchCsrfToken();
          }
          if (this.csrfToken) {
            config.headers.set('X-CSRF-Token', this.csrfToken);
          } else {
            throw Object.assign(new Error('SAP did not return a CSRF token. Sign in again before saving.'), { beforeSend: true });
          }

          // SAP OData V4 requires conditional headers (If-Match: *) on PUT updates (e.g. CMIS stream uploads)
          if (method === 'PUT' && !config.headers.has('If-Match')) {
            config.headers.set('If-Match', '*');
          }
        } else if (method === 'GET' && !config.headers.has('X-CSRF-Token')) {
          config.headers.set('X-CSRF-Token', 'Fetch');
        }
        return config;
      },
      (error) => Promise.reject(error)
    );

    // Response Interceptor: Capture token and handle 403 CSRF expiration
    this.instance.interceptors.response.use(
      (response: AxiosResponse) => {
        if (response.headers['sap-authenticated'] === 'pending' || String(response.headers['content-type'] || '').includes('text/html')) {
          this.onSessionExpiredHandler?.();
          throw Object.assign(new Error('SAP requires sign-in. Please log on again.'), { response });
        }
        const token = response.headers['x-csrf-token'];
        if (token && token.toLowerCase() !== 'required') {
          this.csrfToken = token;
        }
        return response;
      },
      async (error) => {
        const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };

        // Handle SAP 401 Unauthorized (Session timed out or invalidated)
        if (error.response?.status === 401 && this.onSessionExpiredHandler) {
          console.warn('[SapODataClient] Received 401 Unauthorized from SAP Gateway. Triggering session expiry.');
          this.onSessionExpiredHandler();
        }

        // Handle expired or invalid CSRF token (SAP returns 403 or 400 with CSRF invalid / required)
        const errorText = JSON.stringify(error.response?.data || '').toLowerCase();
        const isCsrfError =
          (error.response?.status === 403 && error.response?.headers?.['x-csrf-token']?.toLowerCase() === 'required') ||
          (error.response?.headers?.['x-csrf-token']?.toLowerCase() === 'required') ||
          errorText.includes('csrf');

        if (isCsrfError && originalRequest && !originalRequest._retry && originalRequest.headers?.get('X-CSRF-Token') !== 'Fetch') {
          originalRequest._retry = true;
          this.csrfToken = null; // Invalidate cached token
          const freshToken = await this.fetchCsrfToken();
          if (freshToken) {
            originalRequest.headers.set('X-CSRF-Token', freshToken);
            return this.instance(originalRequest);
          }
        }

        return Promise.reject(this.parseSapError(error));
      }
    );
  }

  /**
   * Fetches a fresh CSRF token from SAP Gateway
   */
  public async fetchCsrfToken(): Promise<string | null> {
    if (this.csrfToken && this.csrfToken.toLowerCase() !== 'required') {
      return this.csrfToken;
    }
    if (this.isFetchingToken) {
      return this.isFetchingToken;
    }

    this.isFetchingToken = (async () => {
      // 1. Probe active entity sets (Config, Isolation, or service root)
      for (const ep of ['Config?$top=1', 'Isolation?$top=1', '']) {
        try {
          const res = await this.instance.get(ep, {
            headers: { 'X-CSRF-Token': 'Fetch' }
          });
          const token = res.headers['x-csrf-token'] || null;
          if (token && token.toLowerCase() !== 'required') {
            this.csrfToken = token;
            return token;
          }
        } catch {
          // Probe next endpoint
        }
      }

      // 2. Try HEAD on service root as fallback
      try {
        const response = await this.instance.head('', {
          headers: {
            'X-CSRF-Token': 'Fetch'
          }
        });
        const token = response.headers['x-csrf-token'] || null;
        if (token && token.toLowerCase() !== 'required') {
          this.csrfToken = token;
          return token;
        }
      } catch {
        // ICF nodes often disable HEAD
      }

      console.warn('[SapODataClient] SAP CSRF token request failed across all probe endpoints.');
      return null;
    })();

    try {
      return await this.isFetchingToken;
    } finally {
      this.isFetchingToken = null;
    }
  }

  /**
   * Parses SAP OData V4 error responses into readable Error objects
   */
  private parseSapError(error: any): Error {
    const rawData = error.response?.data;
    if (rawData) {
      console.error('[SapODataClient] SAP Error Response Body:', rawData);

      let mainMessage = '';
      if (typeof rawData === 'string') {
        mainMessage = rawData.slice(0, 300);
      } else if (typeof rawData === 'object' && rawData !== null) {
        const errObj = (rawData as Partial<ODataErrorResponse>).error as any;
        if (errObj) {
          if (typeof errObj.message === 'string') {
            mainMessage = errObj.message;
          } else if (typeof errObj.message?.value === 'string') {
            mainMessage = errObj.message.value;
          } else if (errObj.code) {
            mainMessage = `[${errObj.code}]`;
          }
        }
      }

      const detailsList = (rawData as any)?.error?.details || (rawData as any)?.error?.innererror?.errordetails || [];
      const detailMessages = Array.isArray(detailsList)
        ? detailsList
            .map((d: any) => (typeof d === 'string' ? d : d.message || d.code || ''))
            .filter(Boolean)
            .join(' | ')
        : '';

      const combined = [mainMessage, detailMessages].filter(Boolean).join(' - ');
      if (combined) {
        return Object.assign(error, { message: `SAP Error: ${combined}` });
      }
    }
    return error;
  }

  /**
   * Helper for non-OData root endpoints like /sap/bc/ui2/... or /sap/public/...
   */
  public getRoot<T = any>(url: string, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    return this.instance.get<T>(url, { ...config, baseURL: '' });
  }

  /**
   * Helper for OData V4 query building with $expand, $filter, etc.
   */
  public get<T = any>(url: string, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    return this.instance.get<T>(url, config);
  }

  public post<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    return this.instance.post<T>(url, data, config);
  }

  public put<T = any>(url: string, data?: any, etag?: string, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    const headers: Record<string, any> = { ...config?.headers };
    headers['If-Match'] = etag || headers['If-Match'] || '*';
    return this.instance.put<T>(url, data, { ...config, headers });
  }

  public getBaseUrl(): string {
    return this.instance.defaults.baseURL || ODATA_BASE_URL;
  }

  public patch<T = any>(url: string, data?: any, etag?: string, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    const headers: Record<string, any> = { ...config?.headers };
    if (etag) {
      headers['If-Match'] = etag;
    }
    return this.instance.patch<T>(url, data, { ...config, headers });
  }

  public delete<T = any>(url: string, etag?: string, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    const headers: Record<string, any> = { ...config?.headers };
    if (etag) {
      headers['If-Match'] = etag;
    }
    return this.instance.delete<T>(url, { ...config, headers });
  }

  /**
   * Executes multiple modifying OData V4 requests inside a single atomic $batch changeset
   * so SAP RAP processes all items in one save_modified LUW.
   */
  public async postBatchChangeset<T = any>(
    requests: BatchChangesetRequest[],
    config?: AxiosRequestConfig
  ): Promise<BatchSubResponse<T>[]> {
    if (!requests || requests.length === 0) return [];
    const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const batchBoundary = `batch_${uid}`;
    const changesetBoundary = `changeset_${uid}`;
    const payload = buildODataBatchChangesetBody(requests, batchBoundary, changesetBoundary);

    const response = await this.instance.post<string>('$batch', payload, {
      ...config,
      responseType: 'text',
      transformResponse: [(d) => d],
      headers: {
        ...config?.headers,
        'Content-Type': `multipart/mixed; boundary=${batchBoundary}`,
        Accept: 'multipart/mixed'
      }
    });

    const rawBody = typeof response.data === 'string'
      ? response.data
      : response.data != null
        ? JSON.stringify(response.data)
        : '';
    const subResponses = parseODataBatchResponse<T>(rawBody);
    const failed = subResponses.find((r) => r.status >= 400);
    if (failed) {
      const sapMsg =
        (failed.data as any)?.error?.message?.value ||
        (failed.data as any)?.error?.message ||
        failed.statusText ||
        `HTTP ${failed.status}`;
      throw new Error(`SAP Batch Error (${failed.status}): ${sapMsg}`);
    }
    return subResponses;
  }
}

export const odataClient = new SapODataClient();
export default odataClient;
