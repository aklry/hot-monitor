import { afterEach, expect, it, vi } from "vitest"
import { apiGet, apiPost } from "./client"

afterEach(() => vi.unstubAllGlobals())

it("reads settings and sends scan requests without credentials", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ candidates: 0 }))
  vi.stubGlobal("fetch", fetchMock)
  await apiGet("/settings")
  await apiPost("/trends/run-now", { scope: "AI" })
  expect(fetchMock.mock.calls[0]).toEqual(["http://localhost:4000/settings"])
  expect(fetchMock.mock.calls[1]).toEqual([
    "http://localhost:4000/trends/run-now",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "AI" })
    }
  ])
})
