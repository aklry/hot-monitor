import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException
} from "@nestjs/common"
import type { ScanSourceResult } from "@hots-monitor/shared"
import { ConfigService } from "@nestjs/config"
import { z } from "zod"
import { PrismaService } from "../database/prisma.service"
import { GithubTrendingAdapter } from "./github-trending.adapter"
import { HackerNewsAdapter } from "./hacker-news.adapter"
import { RssAdapter } from "./rss.adapter"
import type { SourceAdapter } from "./source-adapter"
import { dedupeCandidates } from "./source-normalizer"
import { XAdapter } from "./x.adapter"

const sourcePatch = z
  .object({
    enabled: z.boolean().optional(),
    name: z.string().trim().min(1, "Enter a source name").optional(),
    url: z
      .string()
      .trim()
      .url()
      .regex(/^https?:\/\//i, "Use an HTTP or HTTPS feed URL")
      .optional(),
    weight: z.number().int().min(0).max(100).optional()
  })
  .strict()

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

  async updateSource(id: string, input: unknown) {
    const result = sourcePatch.safeParse(input)
    if (!result.success) {
      throw new BadRequestException(result.error.issues.map((issue) => issue.message))
    }
    const data = result.data
    if (data.url !== undefined) {
      const source = await this.prisma.source.findUnique({ where: { id }, select: { type: true } })
      if (!source) throw new NotFoundException("Source not found")
      if (source.type !== "rss")
        throw new BadRequestException("Only RSS sources have an editable URL")
    }
    try {
      return await this.prisma.source.update({ where: { id }, data })
    } catch (error) {
      if (error instanceof Error && "code" in error) {
        if (error.code === "P2002") throw new ConflictException("This feed URL is already in use")
        if (error.code === "P2025") throw new NotFoundException("Source not found")
      }
      throw error
    }
  }

  async deleteSource(id: string) {
    return this.prisma.source.delete({ where: { id } })
  }

  async testSource(id: string, query = "ai") {
    const source = await this.prisma.source.findUniqueOrThrow({ where: { id } })
    const adapter = this.adapterForSource(source)

    try {
      const items = await adapter.search(query)
      const samples = dedupeCandidates(items).slice(0, 10)
      return {
        count: items.length,
        items: samples.map((item) => ({ ...item, sourceName: source.name }))
      }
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
          return items.map((item) => ({ ...item, sourceId: source.id, sourceName: source.name }))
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
