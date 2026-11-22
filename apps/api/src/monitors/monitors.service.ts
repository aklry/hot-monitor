import { Injectable, Logger, NotFoundException } from "@nestjs/common"
import { CreateMonitorSchema, UpdateMonitorSchema } from "@hots-monitor/shared"
import type {
  CreateMonitorInput,
  UpdateMonitorInput,
  ParsedKeywordAnalysis
} from "@hots-monitor/shared"
import { ContentAnalysisService } from "../ai/content-analysis.service"
import { AiBudgetExceeded } from "../ai/ai-usage.service"
import { PrismaService } from "../database/prisma.service"
import { NotificationBatchService } from "../notifications/notification-batch.service"
import { NotificationsService } from "../notifications/notifications.service"
import { SourcesService } from "../sources/sources.service"
import { storeCandidate } from "../sources/store-candidate"
import { ActiveScans } from "../scheduler/active-scans"
import { shouldNotifyKeywordHit, shouldNotifyRiskAlert } from "./monitor-thresholds"

@Injectable()
export class MonitorsService {
  private readonly scans = new ActiveScans()

  private readonly logger = new Logger(MonitorsService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly sources: SourcesService,
    private readonly contentAnalysis: ContentAnalysisService,
    private readonly notifications: NotificationsService,
    private readonly batchService: NotificationBatchService
  ) {}

  list() {
    return this.prisma.monitorKeyword.findMany({ orderBy: { createdAt: "desc" } })
  }

  create(input: CreateMonitorInput) {
    const data = CreateMonitorSchema.parse(input)
    return this.prisma.monitorKeyword.create({ data })
  }

  update(id: string, input: UpdateMonitorInput) {
    const data = UpdateMonitorSchema.parse(input)
    return this.prisma.monitorKeyword.update({ where: { id }, data })
  }

  delete(id: string) {
    return this.prisma.monitorKeyword.delete({ where: { id } })
  }

  runNow(id: string) {
    return this.scans.run(id, () => this.scan(id))
  }

  private async scan(id: string) {
    const monitor = await this.prisma.monitorKeyword.findUnique({ where: { id } })
    if (!monitor) {
      throw new NotFoundException("Monitor not found")
    }

    const candidates = await this.sources.searchAll(`${monitor.keyword} ${monitor.scope}`)
    let analyzed = 0
    let skipped = 0
    let notifications = 0
    let totalTokens = 0

    for (const candidate of candidates.slice(0, 25)) {
      if (!matchesKeyword(candidate.title, candidate.summary, monitor.keyword)) {
        skipped += 1
        continue
      }

      const item = await storeCandidate(this.prisma, candidate)

      const cached = await this.prisma.aiAnalysis.findFirst({
        where: {
          itemId: item.id,
          keywordId: monitor.id,
          taskType: "keyword_monitor"
        },
        orderBy: { createdAt: "desc" }
      })
      let analysis: ParsedKeywordAnalysis
      if (cached) {
        analysis = JSON.parse(cached.rawJson)
      } else {
        let result
        try {
          result = await this.contentAnalysis.analyzeKeyword({
            keyword: monitor.keyword,
            scope: monitor.scope,
            title: candidate.title,
            url: candidate.url,
            summary: candidate.summary,
            content: candidate.content
          })
        } catch (error) {
          if (!(error instanceof AiBudgetExceeded)) throw error
          this.logger.warn(error.message)
          break
        }
        analysis = result.analysis
        const usage = result.usage
        totalTokens += usage.totalTokens
        await this.prisma.aiAnalysis.create({
          data: {
            itemId: item.id,
            keywordId: monitor.id,
            taskType: "keyword_monitor",
            model: "deepseek",
            isRelevant: analysis.isRelevant,
            isImpersonation: analysis.isImpersonation,
            confidence: analysis.confidence,
            riskLevel: analysis.riskLevel,
            topic: analysis.topic,
            reason: analysis.reason,
            rawJson: JSON.stringify(analysis),
            promptTokens: usage.promptTokens,
            completionTokens: usage.completionTokens,
            totalTokens: usage.totalTokens
          }
        })
      }
      analyzed++
      if (shouldNotifyRiskAlert(analysis)) {
        const created = await this.createRiskNotifications(
          monitor.id,
          item.id,
          monitor.keyword,
          analysis.topic,
          analysis.reason
        )
        notifications += Number(created)
      } else if (shouldNotifyKeywordHit(analysis)) {
        const created = await this.batchService.bufferHit(
          monitor.id,
          monitor.keyword,
          item.id,
          analysis.topic,
          analysis.reason
        )
        notifications += Number(Boolean(created))
      }
    }

    await this.prisma.monitorKeyword.update({
      where: { id: monitor.id },
      data: { lastCheckedAt: new Date() }
    })

    return { candidates: candidates.length, analyzed, skipped, notifications, totalTokens }
  }

  private async createRiskNotifications(
    monitorId: string,
    itemId: string,
    keyword: string,
    topic: string,
    reason: string
  ) {
    let created = false
    for (const channel of ["in_app", "browser", "email"]) {
      const row = await this.notifications.createOnce({
        monitorId,
        type: "risk_alert",
        title: `Risk alert: ${keyword}`,
        message: `${topic}: ${reason}`,
        channel,
        status: channel === "in_app" ? "sent" : "pending",
        relatedItemId: itemId
      })
      if (row) created = true
    }
    return created
  }
}

function matchesKeyword(title: string, summary: string | undefined, keyword: string): boolean {
  const lowerKeyword = keyword.toLowerCase()
  const lowerTitle = title.toLowerCase()
  const lowerSummary = (summary ?? "").toLowerCase()
  return lowerTitle.includes(lowerKeyword) || lowerSummary.includes(lowerKeyword)
}
