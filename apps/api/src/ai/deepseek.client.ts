import { Injectable, Logger } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import OpenAI from "openai"
import { AiUsageService, AiBudgetExceeded } from "./ai-usage.service"

export interface CompletionResult {
  content: string
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

interface CompletionOptions {
  strict?: boolean
  scanId?: string
  disableThinking?: boolean
}

@Injectable()
export class DeepSeekClient {
  private readonly logger = new Logger(DeepSeekClient.name)
  private readonly client: OpenAI

  private pending: Promise<void> = Promise.resolve()

  constructor(
    private readonly config: ConfigService,
    private readonly usage: AiUsageService
  ) {
    this.client = new OpenAI({
      apiKey: this.config.get<string>("DEEPSEEK_API_KEY"),
      baseURL: this.config.get<string>("DEEPSEEK_BASE_URL") ?? "https://api.deepseek.com"
    })
  }

  async completeJson(prompt: string, options?: CompletionOptions): Promise<CompletionResult> {
    const queuedAt = Date.now()
    const request = this.pending.then(async () => {
      const queueMs = Date.now() - queuedAt
      if (!(await this.usage.isWithinBudget())) throw new AiBudgetExceeded()
      return this.request(prompt, queueMs, options)
    })
    this.pending = request.then(
      () => undefined,
      () => undefined
    )
    return request
  }

  get strictModel() {
    return this.config.get<string>("DEEPSEEK_STRICT_MODEL") ?? "deepseek-v4-flash"
  }

  private async request(
    prompt: string,
    queueMs: number,
    options?: CompletionOptions
  ): Promise<CompletionResult> {
    const model = options?.strict ? this.strictModel : this.config.get<string>("DEEPSEEK_MODEL")

    const disableThinking =
      options?.disableThinking &&
      new URL(this.client.baseURL).hostname === "api.deepseek.com" &&
      ["deepseek-v4-pro", "deepseek-v4-flash", "deepseek-flash"].includes(
        model ?? "deepseek-v4-flash"
      )
    const requestStarted = Date.now()
    const completion = await this.client.chat.completions.create({
      model: model ?? "deepseek-v4-flash",
      ...(disableThinking ? { thinking: { type: "disabled" } } : {}),
      messages: [
        {
          role: "system",
          content: "你是一个分析引擎。请只返回符合请求 schema 的合法 JSON。"
        },
        { role: "user", content: prompt }
      ],
      temperature: 0.2
    })

    if (options?.scanId) {
      this.logger.log({
        scanId: options.scanId,
        model,
        queueMs,
        modelRequestMs: Date.now() - requestStarted,
        reasoningTokens: completion.usage?.completion_tokens_details?.reasoning_tokens
      })
    }
    const usage = completion.usage
    const tokens = {
      promptTokens: usage?.prompt_tokens ?? 0,
      completionTokens: usage?.completion_tokens ?? 0,
      totalTokens: usage?.total_tokens ?? 0
    }
    await this.usage.recordUsage(tokens)
    return { content: completion.choices[0]?.message?.content ?? "{}", ...tokens }
  }
}
