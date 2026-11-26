import type { CollectedCandidate } from "@hots-monitor/shared"
import { TrendAnalysisService } from "./trend-analysis.service"

describe("TrendAnalysisService", () => {
  it("ignores an AI reason without a source URL", async () => {
    const client = {
      completeJson: jest.fn().mockResolvedValue({
        content: JSON.stringify({
          title: "AI coding agents",
          summary: "Multiple sources are discussing coding agents.",
          hotScore: 85,
          growthScore: 70,
          evidence: "Several items point to the same trend.",
          whyNow: "Several launches happened at once."
        }),
        promptTokens: 200,
        completionTokens: 100,
        totalTokens: 300
      })
    }
    const service = new TrendAnalysisService(client as never)

    const items: CollectedCandidate[] = [
      {
        sourceName: "Example",
        sourceType: "rss",
        title: "New coding agent launches",
        url: "https://example.com/agent",
        summary: "A coding agent launch"
      }
    ]
    const now = new Date("2026-11-26T00:00:00Z")
    const result = await service.analyzeTrend("developer tools", items, now)
    const cached = await service.analyzeTrend("developer tools", items, now)
    expect(cached.usage.totalTokens).toBe(0)
    expect(client.completeJson).toHaveBeenCalledTimes(1)
    await service.analyzeTrend("developer tools", [{ ...items[0], summary: "Updated report" }], now)
    expect(client.completeJson).toHaveBeenCalledTimes(2)

    expect(result.analysis.evidence).toEqual([])
    expect(result.usage).toEqual({ promptTokens: 200, completionTokens: 100, totalTokens: 300 })
    expect(client.completeJson).toHaveBeenCalledWith(
      expect.stringContaining("evidence 字段必须是对象数组"),
      {
        strict: true,
        disableThinking: true
      }
    )
  })
})
