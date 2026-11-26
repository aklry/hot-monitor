import { Injectable } from "@nestjs/common"
import {
  TrendAnalysisSchema,
  TrendEvidenceSchema,
  type CollectedCandidate,
  type TrendAnalysis
} from "@hots-monitor/shared"
import { createHash } from "node:crypto"
import { z } from "zod"
import { parseAiJson } from "./ai-json-parser"
import type { CompletionResult } from "./deepseek.client"
import { DeepSeekClient } from "./deepseek.client"

// Some responses contain prose without a source URL. Only attributed entries are evidence.
const responseSchema = TrendAnalysisSchema.extend({
  evidence: z.union([z.string(), z.array(z.unknown())]).transform((value) =>
    Array.isArray(value)
      ? value.flatMap((entry) => {
          const parsed = TrendEvidenceSchema.safeParse(entry)
          return parsed.success && parsed.data.reason.trim() ? [parsed.data] : []
        })
      : []
  )
})

@Injectable()
export class TrendAnalysisService {
  private readonly cache = new Map<string, { analysis: TrendAnalysis; expiresAt: number }>()

  constructor(private readonly deepSeek: DeepSeekClient) {}

  async analyzeTrend(
    scope: string,
    items: CollectedCandidate[],
    now = new Date(),
    scanId?: string
  ): Promise<{ analysis: TrendAnalysis; usage: Omit<CompletionResult, "content"> }> {
    const evidence = items
      .map(
        (item, index) =>
          `${index + 1}. ${item.title}\nURL：${item.url}\n摘要：${item.summary ?? ""}`
      )
      .join("\n\n")

    const prompt = [
      "请从这些多来源条目中提取最强的趋势主题。",
      "返回 JSON，字段包括：title, summary, hotScore, growthScore, evidence, whyNow。",
      `当前日期：${now.toISOString().slice(0, 10)}。`,
      "只识别由最近 30 天候选条目支持的趋势。",
      "只引用标题或摘要中有具体内容支持搜索范围和趋势的条目。逐条说明依据，原样引用候选 URL。没有依据时返回空 evidence 数组。",
      "不要使用模型记忆或更早的背景知识作为证据。",
      'evidence 字段必须是对象数组，格式类似 {"itemUrl":"https://...","reason":"..."}。',
      `范围：${scope}`,
      "",
      evidence
    ].join("\n")

    const key = createHash("sha256")
      .update(JSON.stringify([this.deepSeek.strictModel, prompt]))
      .digest("hex")
    const cached = this.cache.get(key)
    if (cached && cached.expiresAt > Date.now()) {
      return {
        analysis: cached.analysis,
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
      }
    }

    const result = await this.deepSeek.completeJson(prompt, {
      strict: true,
      disableThinking: true,
      scanId
    })
    const analysis = parseAiJson(result.content, responseSchema)
    this.cache.delete(key)
    if (this.cache.size >= 100) {
      const oldest = this.cache.keys().next()
      if (!oldest.done) this.cache.delete(oldest.value)
    }
    this.cache.set(key, { analysis, expiresAt: Date.now() + 5 * 60_000 })
    return {
      analysis,
      usage: {
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
        totalTokens: result.totalTokens
      }
    }
  }
}
