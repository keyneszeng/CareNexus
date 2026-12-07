const BASE = '/api/v1';

export interface ApiResult<T> {
  code: number;
  message: string;
  data: T;
}

export function getToken(): string {
  return localStorage.getItem('mall_token') || '';
}
export function setToken(t: string): void {
  if (t) localStorage.setItem('mall_token', t);
  else localStorage.removeItem('mall_token');
}
export function getTenantId(): string {
  return localStorage.getItem('mall_tid') || '';
}
export function setTenantId(t: string): void {
  if (t) localStorage.setItem('mall_tid', t);
  else localStorage.removeItem('mall_tid');
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const tid = getTenantId();
  if (tid) headers['X-Tenant-Id'] = tid;
  const res = await fetch(BASE + path, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  });
  return res.json() as Promise<ApiResult<T>>;
}

export const money = (n: number | string | undefined): string => `¥${Number(n || 0).toFixed(2)}`;
