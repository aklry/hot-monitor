import { afterEach, describe, expect, it, vi } from "vitest"
import { adminTokenEvent, type TokenRequest } from "./admin-token"
import { apiGet, apiPost } from "./client"

afterEach(() => vi.unstubAllGlobals())
describe("administrator requests", () => {
  it("retries a challenged operation once with the provided token and keeps public reads anonymous", async () => {
    vi.stubGlobal("isSecureContext", true)
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json([]))
    vi.stubGlobal("fetch", fetchMock)
    window.addEventListener(
      adminTokenEvent,
      (event) => (event as CustomEvent<TokenRequest>).detail.finish("admin-test"),
      { once: true }
    )
    await expect(apiPost("/monitors", { keyword: "example" })).resolves.toEqual({ ok: true })
    expect(fetchMock.mock.calls[1][1].headers.get("authorization")).toBe("Bearer admin-test")
    expect(fetchMock.mock.calls[0][1].body).toBe(fetchMock.mock.calls[1][1].body)
    await apiGet("/trends")
    expect(fetchMock.mock.calls[2][1]?.headers?.has("authorization")).toBeFalsy()
  })
})
