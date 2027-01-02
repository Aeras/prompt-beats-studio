export const TEMP_ROOT_REDIRECT_TARGET = "https://games.promptbeats.app";
export const TEMP_APP_HOME_PATH = "/test";

export const TEMP_ROOT_REDIRECT_HOSTS = new Set(["promptbeats.app", "www.promptbeats.app"]);

export const NON_REDIRECT_ROOT_QUERY_KEYS = new Set([
  "q",
  "code",
  "token_hash",
  "type",
  "error",
  "error_code",
  "error_description",
]);

export function isTempRootRedirectHost(hostname: string): boolean {
  return TEMP_ROOT_REDIRECT_HOSTS.has(hostname.trim().toLowerCase());
}

export function shouldRedirectRootRequest(request: Request): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }

  if (!isTempRootRedirectHost(url.hostname)) return false;
  if (url.pathname !== "/") return false;

  const fetchMode = request.headers.get("sec-fetch-mode")?.toLowerCase();
  if (fetchMode && fetchMode !== "navigate") return false;

  for (const key of url.searchParams.keys()) {
    if (NON_REDIRECT_ROOT_QUERY_KEYS.has(key.toLowerCase())) return false;
  }

  return true;
}

export function createTempRootRedirectResponse(): Response {
  return new Response(null, {
    status: 302,
    headers: {
      location: TEMP_ROOT_REDIRECT_TARGET,
      "cache-control": "no-store",
    },
  });
}

export function resolveTempHomePath(hostname?: string): "/" | "/test" {
  const host = hostname ?? (typeof window !== "undefined" ? window.location.hostname : "");
  return isTempRootRedirectHost(host) ? TEMP_APP_HOME_PATH : "/";
}
