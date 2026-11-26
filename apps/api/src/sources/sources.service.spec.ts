import { BadRequestException } from "@nestjs/common"

jest.mock("../database/prisma.service", () => ({
  PrismaService: class PrismaService {}
}))
jest.mock("./rss.adapter", () => ({
  RssAdapter: class RssAdapter {
    async search() {
      throw new Error("Invalid character in entity name")
    }
  }
}))

import { RssAdapter } from "./rss.adapter"
import { SourcesService } from "./sources.service"

function createService(source: { id: string; name: string; type: string; url: string | null }) {
  const prisma = {
    source: {
      findUniqueOrThrow: jest.fn().mockResolvedValue(source),
      delete: jest.fn().mockResolvedValue(source)
    }
  }
  const config = {
    get: jest.fn().mockReturnValue("")
  }

  return { prisma, service: new SourcesService(prisma as never, config as never) }
}

describe("SourcesService", () => {
  it("returns a clear error when an RSS source URL is not a valid feed", async () => {
    const { service } = createService({
      id: "source-1",
      name: "Weibo",
      type: "rss",
      url: "https://weibo.com/a/hot/realtime"
    })

    await expect(service.testSource("source-1", "ai")).rejects.toThrow(BadRequestException)
    await expect(service.testSource("source-1", "ai")).rejects.toThrow(
      "the URL did not return a valid RSS/Atom feed"
    )
  })

  it("returns a clear error when X search has no bearer token", async () => {
    const { service } = createService({
      id: "source-2",
      name: "X Recent Search",
      type: "x",
      url: "builtin:x-recent-search"
    })

    await expect(service.testSource("source-2", "ai")).rejects.toThrow(
      "X_BEARER_TOKEN is required for X Recent Search"
    )
  })

  it("keeps the configured source ID when normalizing collected articles", async () => {
    const search = jest.spyOn(RssAdapter.prototype, "search").mockResolvedValue([
      {
        sourceType: "rss",
        sourceName: "Feed",
        title: "Article",
        url: "https://example.com/article?utm_source=rss"
      }
    ])
    try {
      const prisma = {
        source: {
          findMany: jest
            .fn()
            .mockResolvedValue([
              { id: "real-feed", type: "rss", name: "Feed", url: "https://example.com/feed" }
            ])
        }
      }
      const service = new SourcesService(prisma as never, {} as never)
      await expect(service.searchAll("article")).resolves.toEqual([
        expect.objectContaining({ sourceId: "real-feed", url: "https://example.com/article" })
      ])
    } finally {
      search.mockRestore()
    }
  })

  it("aborts a slow Radar source and keeps the completed source's candidates", async () => {
    const prisma = {
      source: {
        findMany: jest.fn().mockResolvedValue([
          { id: "hn", name: "HN", type: "hacker_news" },
          { id: "feed", name: "Feed", type: "rss", url: "https://example.com/feed" }
        ])
      }
    }
    const service = new SourcesService(prisma as never, { get: () => "25" } as never)
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) =>
            init?.signal?.addEventListener("abort", () => reject(new Error("timeout")))
          )
      )
    const rss = jest
      .spyOn(RssAdapter.prototype, "search")
      .mockResolvedValue([
        { sourceName: "Feed", sourceType: "rss", title: "Example", url: "https://example.com/post" }
      ])
    const progress = jest.fn()
    try {
      expect(await service.searchAll("example", progress)).toEqual([
        expect.objectContaining({ sourceId: "feed" })
      ])
      expect(progress).toHaveBeenCalledWith(
        2,
        expect.objectContaining({ name: "HN", status: "timeout" })
      )
      expect(progress).toHaveBeenCalledWith(
        2,
        expect.objectContaining({ name: "Feed", status: "ok" })
      )
    } finally {
      rss.mockRestore()
      fetchMock.mockRestore()
    }
  })

  it("deletes a source by id", async () => {
    const { prisma, service } = createService({
      id: "source-3",
      name: "Example Feed",
      type: "rss",
      url: "https://example.com/feed.xml"
    })

    await expect(service.deleteSource("source-3")).resolves.toMatchObject({ id: "source-3" })
    expect(prisma.source.delete).toHaveBeenCalledWith({ where: { id: "source-3" } })
  })
})
