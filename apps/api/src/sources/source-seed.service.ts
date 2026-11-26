import { Injectable, OnModuleInit } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { PrismaService } from "../database/prisma.service"

const DEFAULT_SOURCES = [
  {
    seedKey: "hacker-news",
    name: "Hacker News",
    type: "hacker_news",
    url: "builtin:hacker-news",
    weight: 80
  },
  {
    seedKey: "github-trending",
    name: "GitHub Trending",
    type: "github_trending",
    url: "builtin:github-trending",
    weight: 85
  },
  {
    seedKey: "x-recent-search",
    name: "X Recent Search",
    type: "x",
    url: "builtin:x-recent-search",
    weight: 75
  },
  {
    seedKey: "openai-news",
    name: "OpenAI News",
    type: "rss",
    url: "https://openai.com/news/rss.xml",
    weight: 70
  },
  {
    seedKey: "github-blog",
    name: "GitHub Blog",
    type: "rss",
    url: "https://github.blog/feed/",
    weight: 65
  },
  {
    seedKey: "product-hunt",
    name: "Product Hunt",
    type: "rss",
    url: "https://www.producthunt.com/feed",
    weight: 75
  }
]

const RSSHUB_SOURCES = [
  {
    seedKey: "weibo-hot-search",
    name: "Weibo Hot Search",
    path: "/weibo/search/hot",
    weight: 70
  },
  {
    seedKey: "zhihu-hotlist",
    name: "Zhihu Hotlist",
    path: "/zhihu/hotlist",
    urlEnv: "ZHIHU_RSS_URL",
    weight: 70
  }
]

@Injectable()
export class SourceSeedService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService
  ) {}

  async onModuleInit() {
    for (const source of [...DEFAULT_SOURCES, ...this.rssHubSources()]) {
      await this.prisma.$transaction(async (tx) => {
        const { seedKey, type, url } = source
        if (await tx.source.findUnique({ where: { seedKey } })) return

        // Adopt the existing row on first startup after the seedKey migration.
        const existing = await tx.source.findUnique({ where: { type_url: { type, url } } })
        if (!existing) {
          await tx.source.create({ data: source })
        } else if (!existing.seedKey) {
          await tx.source.update({ where: { id: existing.id }, data: { seedKey } })
        }
      })
    }
  }

  private rssHubSources() {
    const baseUrl = this.config.get<string>("RSSHUB_BASE_URL") ?? "https://rsshub.app"
    const normalizedBaseUrl = baseUrl.replace(/\/+$/, "")

    return RSSHUB_SOURCES.map((source) => ({
      seedKey: source.seedKey,
      name: source.name,
      type: "rss",
      url:
        (source.urlEnv && this.config.get<string>(source.urlEnv)) ||
        `${normalizedBaseUrl}${source.path}`,
      weight: source.weight
    }))
  }
}
