import { Injectable, NotFoundException } from "@nestjs/common"
import { TrendAnalysisService } from "../ai/trend-analysis.service"
import { PrismaService } from "../database/prisma.service"
import { SourcesService } from "../sources/sources.service"
import { storeCandidate } from "../sources/store-candidate"
import { ActiveScans } from "../scheduler/active-scans"
import { findMatchingTrend, resolveTrendStatus } from "./trend-lifecycle"
import { filterCurrentTrendCandidates } from "./trend-recency"
import { calculateTrendScore } from "./trend-score"

@Injectable()
export class TrendsService {
  private readonly scans = new ActiveScans()

  constructor(
    private readonly prisma: PrismaService,
    private readonly sources: SourcesService,
    private readonly trendAnalysis: TrendAnalysisService
  ) {}

  list(scope?: string) {
    return this.prisma.trendTopic.findMany({
      where: scope ? { scope } : undefined,
      orderBy: [{ hotScore: "desc" }, { lastSeenAt: "desc" }],
      take: 50,
      include: {
        snapshots: {
          orderBy: { capturedAt: "desc" },
          take: 1
        }
      }
    })
  }

  async get(id: string) {
    const trend = await this.prisma.trendTopic.findUnique({
      where: { id },
      include: {
        snapshots: {
          orderBy: { capturedAt: "asc" }
        },
        evidences: {
          include: { item: { include: { source: true } } }
        }
      }
    })
    if (!trend) {
      throw new NotFoundException("Trend not found")
    }
    return trend
  }

  runNow(scope: string, now = new Date()) {
    return this.scans.run(scope, () => this.scan(scope, now))
  }

  private async scan(scope: string, now = new Date()) {
    const candidates = await this.sources.searchAll(scope)
    const current = filterCurrentTrendCandidates(candidates, now)
    const limited = current.candidates.slice(0, 30)

    if (current.recentDatedCount === 0 || limited.length === 0) {
      return { trend: null, candidates: candidates.length, evidence: 0 }
    }

    const { analysis, usage } = await this.trendAnalysis.analyzeTrend(scope, limited, now)

    const items = []
    for (const candidate of limited) {
      const item = await storeCandidate(this.prisma, candidate)
      items.push({
        ...item,
        sourceId: item.source.id,
        sourceWeight: item.source.weight
      })
    }

    const evidenceRows = this.buildEvidenceRows(items, analysis.evidence, analysis.whyNow)
    const evidenceIds = new Set(evidenceRows.map((row) => row.itemId))
    const evidenceItems = items.filter((item) => evidenceIds.has(item.id))
    const weights = new Map(evidenceItems.map((item) => [item.sourceId, item.sourceWeight]))
    const sourceCount = weights.size
    const averageSourceWeight =
      [...weights.values()].reduce((sum, weight) => sum + weight, 0) / sourceCount
    const newest = evidenceItems.reduce<Date>((acc, item) => {
      const published = item.publishedAt ?? item.fetchedAt
      return published > acc ? published : acc
    }, new Date(0))
    const newestItemAgeHours = Math.max(0, (now.getTime() - newest.getTime()) / 36e5)
    const hotScore = calculateTrendScore({
      aiHotScore: analysis.hotScore,
      sourceCount,
      averageSourceWeight,
      newestItemAgeHours
    })

    const existingTrends = await this.prisma.trendTopic.findMany({
      where: { scope },
      orderBy: { lastSeenAt: "desc" },
      take: 50
    })
    const matchingTrend = findMatchingTrend(existingTrends, analysis.title)

    await this.prisma.aiAnalysis.create({
      data: {
        itemId: items[0].id,
        taskType: "trend_discovery",
        model: "deepseek",
        isRelevant: true,
        confidence: 1,
        hotScore: analysis.hotScore,
        riskLevel: "low",
        topic: analysis.title,
        reason: analysis.whyNow,
        rawJson: JSON.stringify(analysis),
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        totalTokens: usage.totalTokens
      }
    })

    if (matchingTrend) {
      const status = resolveTrendStatus({
        previousHotScore: matchingTrend.hotScore,
        hotScore,
        growthScore: analysis.growthScore,
        firstSeenAt: matchingTrend.firstSeenAt,
        lastSeenAt: matchingTrend.lastSeenAt,
        now
      })
      await this.upsertEvidenceRows(matchingTrend.id, evidenceRows)
      const evidenceCount = await this.prisma.trendEvidence.count({
        where: { trendTopicId: matchingTrend.id }
      })
      const trend = await this.prisma.trendTopic.update({
        where: { id: matchingTrend.id },
        data: {
          title: analysis.title,
          summary: analysis.summary,
          hotScore,
          growthScore: analysis.growthScore,
          status,
          evidenceCount,
          lastSeenAt: now
        },
        include: { evidences: true }
      })

      await this.createSnapshot(
        matchingTrend.id,
        hotScore,
        analysis.growthScore,
        evidenceRows.length,
        sourceCount,
        status,
        now
      )

      return { trend, candidates: candidates.length, evidence: evidenceRows.length, merged: true }
    }

    const status = resolveTrendStatus({
      hotScore,
      growthScore: analysis.growthScore,
      firstSeenAt: newest,
      lastSeenAt: now,
      now
    })
    const trend = await this.prisma.trendTopic.create({
      data: {
        scope,
        title: analysis.title,
        summary: analysis.summary,
        hotScore,
        growthScore: analysis.growthScore,
        status,
        evidenceCount: evidenceRows.length,
        firstSeenAt: newest,
        lastSeenAt: now,
        evidences: {
          create: evidenceRows
        }
      },
      include: { evidences: true }
    })

    await this.createSnapshot(
      trend.id,
      hotScore,
      analysis.growthScore,
      evidenceRows.length,
      sourceCount,
      status,
      now
    )

    return { trend, candidates: candidates.length, evidence: evidenceRows.length, merged: false }
  }

  private createSnapshot(
    trendTopicId: string,
    hotScore: number,
    growthScore: number,
    evidenceCount: number,
    sourceCount: number,
    status: string,
    capturedAt: Date
  ) {
    return this.prisma.trendSnapshot.create({
      data: {
        trendTopicId,
        hotScore,
        growthScore,
        evidenceCount,
        sourceCount,
        status,
        capturedAt
      }
    })
  }

  private buildEvidenceRows(
    items: Array<{
      id: string
      url: string
      sourceId: string
      sourceWeight: number
    }>,
    evidence: Array<{ itemUrl: string; reason: string }>,
    fallbackReason: string
  ) {
    const itemsByUrl = new Map(items.map((item) => [item.url, item]))
    const rows: Array<{ itemId: string; sourceWeight: number; aiReason: string }> = []
    const seenItemIds = new Set<string>()
    const seenSourceKeys = new Set<string>()

    for (const entry of evidence) {
      const item = itemsByUrl.get(entry.itemUrl)
      if (!item || seenItemIds.has(item.id)) {
        continue
      }

      rows.push({
        itemId: item.id,
        sourceWeight: item.sourceWeight,
        aiReason: entry.reason
      })
      seenItemIds.add(item.id)
      seenSourceKeys.add(item.sourceId)
    }

    for (const item of items) {
      const sourceKey = item.sourceId
      if (seenItemIds.has(item.id) || seenSourceKeys.has(sourceKey)) {
        continue
      }

      rows.push({
        itemId: item.id,
        sourceWeight: item.sourceWeight,
        aiReason: fallbackReason
      })
      seenItemIds.add(item.id)
      seenSourceKeys.add(sourceKey)
    }

    for (const item of items) {
      if (rows.length >= 10) {
        break
      }
      if (seenItemIds.has(item.id)) {
        continue
      }

      rows.push({
        itemId: item.id,
        sourceWeight: item.sourceWeight,
        aiReason: fallbackReason
      })
      seenItemIds.add(item.id)
    }

    return rows
  }

  private async upsertEvidenceRows(
    trendTopicId: string,
    rows: Array<{ itemId: string; sourceWeight: number; aiReason: string }>
  ) {
    for (const row of rows) {
      await this.prisma.trendEvidence.upsert({
        where: {
          trendTopicId_itemId: {
            trendTopicId,
            itemId: row.itemId
          }
        },
        update: {
          sourceWeight: row.sourceWeight,
          aiReason: row.aiReason
        },
        create: {
          trendTopicId,
          itemId: row.itemId,
          sourceWeight: row.sourceWeight,
          aiReason: row.aiReason
        }
      })
    }
  }
}
