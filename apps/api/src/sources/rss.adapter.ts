import Parser from "rss-parser"
import type { CollectedCandidate } from "@hots-monitor/shared"
import type { SourceAdapter } from "./source-adapter"

export class RssAdapter implements SourceAdapter {
  readonly type = "rss"
  private readonly parser = new Parser()

  constructor(
    private readonly name: string,
    private readonly feedUrl: string
  ) {}

  private async fetchFeed(signal: AbortSignal) {
    const response = await fetch(this.feedUrl, { signal })
    if (!response.ok) throw new Error(`RSS fetch failed with ${response.status}`)
    return this.parser.parseString(await response.text())
  }

  async search(query: string, signal?: AbortSignal): Promise<CollectedCandidate[]> {
    const feed = signal ? await this.fetchFeed(signal) : await this.parser.parseURL(this.feedUrl)
    const normalizedQuery = query.trim().toLowerCase()

    return feed.items
      .filter((item) => {
        const text = `${item.title ?? ""} ${item.contentSnippet ?? ""}`.toLowerCase()
        return text.includes(normalizedQuery)
      })
      .map((item) => ({
        sourceName: this.name,
        sourceType: this.type,
        externalId: item.guid ?? item.link,
        title: item.title ?? "Untitled RSS item",
        url: item.link ?? this.feedUrl,
        author: item.creator,
        summary: item.contentSnippet,
        content: item.content,
        publishedAt: item.isoDate
      }))
  }
}
