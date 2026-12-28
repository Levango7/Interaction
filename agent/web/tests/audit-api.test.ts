import { afterEach, describe, expect, it, vi } from "vitest";
import { getAuditEvents } from "../src/lib/api.js";

function jsonResponse(data: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: { get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null) },
    json: async () => data,
  } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getAuditEvents", () => {
  it("只读请求 /api/audit 并把 limit 限制在 1..500", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValue(
      jsonResponse({ ok: true, data: { events: [], total: 0 } }),
    );

    await getAuditEvents(999);
    await getAuditEvents(0);
    await getAuditEvents(Number.NaN);

    const urls = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(urls).toEqual([
      "/api/audit?limit=500",
      "/api/audit?limit=1",
      "/api/audit?limit=100",
    ]);
    for (const call of fetchMock.mock.calls) {
      expect(call[1]?.method).toBeUndefined();
    }
  });
});
