import { describe, expect, test } from "bun:test";

import { getPrimaryDomain } from "./primary-navigation";
import {
  createTempRootRedirectResponse,
  isTempRootRedirectHost,
  resolveTempHomePath,
  shouldRedirectRootRequest,
  TEMP_ROOT_REDIRECT_TARGET,
} from "./temp-root-redirect";

function req(url: string, init?: RequestInit) {
  return new Request(url, init);
}

describe("temporary root redirect to games.promptbeats.app", () => {
  test("identifies promptbeats.app and www.promptbeats.app case-insensitively", () => {
    expect(isTempRootRedirectHost("promptbeats.app")).toBe(true);
    expect(isTempRootRedirectHost("WWW.PROMPTBEATS.APP")).toBe(true);
    expect(isTempRootRedirectHost(" games.promptbeats.app ")).toBe(false);
    expect(isTempRootRedirectHost("localhost")).toBe(false);
  });

  test("redirects root GET and HEAD navigations on production hosts", () => {
    expect(shouldRedirectRootRequest(req("https://promptbeats.app/"))).toBe(true);
    expect(shouldRedirectRootRequest(req("https://www.promptbeats.app/"))).toBe(true);
    expect(shouldRedirectRootRequest(req("https://promptbeats.app/", { method: "HEAD" }))).toBe(
      true,
    );
    expect(shouldRedirectRootRequest(req("https://promptbeats.app/?utm_source=test"))).toBe(true);
    expect(
      shouldRedirectRootRequest(
        req("https://promptbeats.app/", { headers: { "sec-fetch-mode": "navigate" } }),
      ),
    ).toBe(true);
  });

  test("does not redirect app subpaths, reserved root queries, non-navigate fetches, POST, or local hosts", () => {
    expect(shouldRedirectRootRequest(req("https://promptbeats.app/test"))).toBe(false);
    expect(shouldRedirectRootRequest(req("https://promptbeats.app/discover"))).toBe(false);
    expect(shouldRedirectRootRequest(req("https://promptbeats.app/auth"))).toBe(false);
    expect(shouldRedirectRootRequest(req("https://promptbeats.app/?q=rock"))).toBe(false);
    expect(shouldRedirectRootRequest(req("https://promptbeats.app/?code=abc"))).toBe(false);
    expect(shouldRedirectRootRequest(req("http://localhost:3000/"))).toBe(false);
    expect(shouldRedirectRootRequest(req("https://promptbeats.app/", { method: "POST" }))).toBe(
      false,
    );
    expect(
      shouldRedirectRootRequest(
        req("https://promptbeats.app/", { headers: { "sec-fetch-mode": "cors" } }),
      ),
    ).toBe(false);
  });

  test("builds a non-cached 302 redirect response", () => {
    const response = createTempRootRedirectResponse();
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(TEMP_ROOT_REDIRECT_TARGET);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  test("resolves temporary home path by hostname", () => {
    expect(resolveTempHomePath("promptbeats.app")).toBe("/test");
    expect(resolveTempHomePath("www.promptbeats.app")).toBe("/test");
    expect(resolveTempHomePath("localhost")).toBe("/");
  });

  test("maps /test to the home primary navigation domain", () => {
    expect(getPrimaryDomain("/test")).toBe("home");
  });
});
