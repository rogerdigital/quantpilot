const apiBaseUrl = String(import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export const API_PREFIX = `${apiBaseUrl}/api/v1`;

export class ApiResponseError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiResponseError';
    this.status = status;
  }
}

export class ApiPermissionError extends Error {
  missingPermission?: string;
  permission?: {
    id: string;
    label: string;
    summary: string;
    scope?: string;
  };
  help?: string;
  status: number;

  constructor(
    message: string,
    status: number,
    missingPermission?: string,
    permission?: { id: string; label: string; summary: string; scope?: string },
    help?: string
  ) {
    super(message);
    this.name = 'ApiPermissionError';
    this.status = status;
    this.missingPermission = missingPermission;
    this.permission = permission;
    this.help = help;
  }
}

export function jsonHeaders() {
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

export async function assertOk(response: Response) {
  if (response.ok) return;

  let payload: {
    message?: string;
    missingPermission?: string;
    permission?: { id: string; label: string; summary: string; scope?: string };
    help?: string;
  } | null = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  throw new ApiPermissionError(
    payload?.message || `HTTP ${response.status}`,
    response.status,
    payload?.missingPermission,
    payload?.permission,
    payload?.help
  );
}

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  await assertOk(response);
  const contentType = response.headers.get('content-type') || '';
  if (!/(?:^|;)\s*application\/(?:[\w.+-]+\+)?json(?:\s*;|$)/i.test(contentType)) {
    throw new ApiResponseError('API returned a non-JSON response.', response.status);
  }
  return response.json();
}
