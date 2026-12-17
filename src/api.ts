const configuredApiBase = import.meta.env.VITE_API_BASE_URL || "";
const API_BASE_URL = configuredApiBase.endsWith("/") ? configuredApiBase.slice(0, -1) : configuredApiBase;
const SESSION_KEY = "webtoonmnb_admin_token";
export const usesCloudflareApi = Boolean(API_BASE_URL);

function apiUrl(input: string) {
  return API_BASE_URL && input.startsWith("/api/") ? `${API_BASE_URL}${input}` : input;
}

export async function apiRequest<T>(
  input: string,
  init?: RequestInit,
): Promise<T> {
  const headers = new Headers(init?.headers);
  const token = API_BASE_URL ? sessionStorage.getItem(SESSION_KEY) : null;
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(apiUrl(input), {
    ...init,
    headers,
    credentials: API_BASE_URL ? "omit" : "same-origin",
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    if (response.status === 401 && input !== "/api/auth/login") {
      sessionStorage.removeItem(SESSION_KEY);
    }
    throw new Error(body?.error || `Yêu cầu thất bại (${response.status}).`);
  }

  if (response.status === 204) {
    if (input === "/api/auth/logout") sessionStorage.removeItem(SESSION_KEY);
    return undefined as T;
  }

  const data = (await response.json()) as T & { token?: string };
  if (input === "/api/auth/login" && typeof data.token === "string") {
    sessionStorage.setItem(SESSION_KEY, data.token);
  }
  return data;
}
