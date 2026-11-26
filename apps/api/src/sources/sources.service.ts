import { BadRequestException, Injectable } from "@nestjs/common"
import type { ScanSourceResult } from "@hots-monitor/shared"
import { ConfigService } from "@nestjs/config"
import { PrismaService } from "../database/prisma.service"
import { GithubTrendingAdapter } from "./github-trending.adapter"
import { HackerNewsAdapter } from "./hacker-news.adapter"
import { RssAdapter } from "./rss.adapter"
import type { SourceAdapter } from "./source-adapter"
import { dedupeCandidates } from "./source-normalizer"
import { XAdapter } from "./x.adapter"

@Injectable()
export class SourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService
  ) {}

  async listSources() {
    return this.prisma.source.findMany({ orderBy: { createdAt: "asc" } })
  }

  async createRssSource(input: { name: string; url: string; weight?: number }) {
    return this.prisma.source.create({
      data: {
        name: input.name,
        type: "rss",
        url: input.url,
        weight: input.weight ?? 50
      }
    })
  }

  async updateSource(id: string, input: { enabled?: boolean; weight?: number }) {
    return this.prisma.source.update({ where: { id }, data: input })
  }

  async deleteSource(id: string) {
    return this.prisma.source.delete({ where: { id } })
  }

  async testSource(id: string, query = "ai") {
    const source = await this.prisma.source.findUniqueOrThrow({ where: { id } })
    const adapter = this.adapterForSource(source)

    try {
      const items = await adapter.search(query)
      return { count: items.length, items: dedupeCandidates(items).slice(0, 10) }
    } catch (error) {
      throw new BadRequestException(this.sourceTestErrorMessage(source, error as Error))
    }
  }

  async searchAll(query: string, progress?: (total: number, result?: ScanSourceResult) => void) {
    const sources = await this.prisma.source.findMany({ where: { enabled: true } })
    progress?.(sources.length)
    const configuredMs = progress ? Number(this.config.get("RADAR_SOURCE_TIMEOUT_MS")) : 0
    const timeoutMs =
      Number.isSafeInteger(configuredMs) && configuredMs > 0 && configuredMs <= 2147483647
        ? configuredMs
        : 8000
    const settled = await Promise.allSettled(
      sources.map(async (source) => {
        const signal = progress ? AbortSignal.timeout(timeoutMs) : undefined
        const started = Date.now()
        let status: ScanSourceResult["status"] = "ok"
        try {
          const items = await this.adapterForSource(source).search(query, signal)
          return items.map((item) => ({ ...item, sourceId: source.id }))
        } catch (error) {
          status = signal?.aborted ? "timeout" : "failed"
          throw error
        } finally {
          progress?.(sources.length, {
            name: source.name,
            status,
            durationMs: Date.now() - started
          })
        }
      })
    )
    const items = settled.flatMap((result) => (result.status === "fulfilled" ? result.value : []))
    return dedupeCandidates(items)
  }

  private sourceTestErrorMessage(source: { name: string; type: string }, error: Error) {
    if (source.type === "rss") {
      return (
        `Source test failed for ${source.name}: the URL did not return a valid RSS/Atom feed. ` +
        `Use a feed XML URL instead of a normal webpage. Original error: ${error.message}`
      )
    }

    return `Source test failed for ${source.name}: ${error.message}`
  }

  private adapterForSource(source: {
    name: string
    type: string
    url: string | null
  }): SourceAdapter {
    if (source.type === "rss" && source.url) {
      return new RssAdapter(source.name, source.url)
    }
    if (source.type === "hacker_news") {
      return new HackerNewsAdapter()
    }
    if (source.type === "github_trending") {
      return new GithubTrendingAdapter()
    }
    if (source.type === "x") {
      return new XAdapter(this.config.get<string>("X_BEARER_TOKEN") ?? "")
    }
    throw new Error(`Unsupported source type: ${source.type}`)
  }
}
