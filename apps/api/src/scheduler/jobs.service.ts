import { Injectable, Logger } from "@nestjs/common"
import { Cron, CronExpression } from "@nestjs/schedule"
import { PrismaService } from "../database/prisma.service"
import { AiBudgetExceeded } from "../ai/ai-usage.service"
import { MonitorsService } from "../monitors/monitors.service"
import { NotificationBatchService } from "../notifications/notification-batch.service"
import { NotificationsService } from "../notifications/notifications.service"
import { SettingsService } from "../settings/settings.service"
import { TrendsService } from "../trends/trends.service"

@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name)
  private ticking = false
  private delivering = false
  private lastTrendRunAt: Date | null = null

  constructor(
    private readonly prisma: PrismaService,
    private readonly monitors: MonitorsService,
    private readonly trends: TrendsService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly batchService: NotificationBatchService
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    if (this.ticking) return
    this.ticking = true
    try {
      await this.runDueMonitors()
      await this.runDueTrendDiscovery()
    } finally {
      this.ticking = false
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async deliverNotifications() {
    if (this.delivering) return
    this.delivering = true
    try {
      await this.flushDueBatches()
      await this.notifications.deliverDueEmails()
    } finally {
      this.delivering = false
    }
  }

  private async runDueMonitors() {
    const monitors = await this.prisma.monitorKeyword.findMany({ where: { enabled: true } })
    const now = new Date()

    for (const monitor of monitors) {
      const intervalMs = monitor.checkIntervalMinutes * 60_000
      const due =
        !monitor.lastCheckedAt || now.getTime() - monitor.lastCheckedAt.getTime() >= intervalMs

      if (!due) {
        continue
      }

      try {
        await this.monitors.runNow(monitor.id)
      } catch (error) {
        this.logger.error(`Monitor ${monitor.id} failed: ${(error as Error).message}`)
      }
    }
  }

  private async flushDueBatches() {
    try {
      await this.batchService.flushDueBatches()
    } catch (error) {
      this.logger.error(`Batch flush failed: ${(error as Error).message}`)
    }
  }

  private async runDueTrendDiscovery() {
    const interval = Number((await this.settings.getRaw("TRENDS_INTERVAL_MINUTES")) ?? 60)
    const scope = (await this.settings.getRaw("TRENDS_DEFAULT_SCOPE")) ?? "ai programming"
    const now = new Date()

    if (this.lastTrendRunAt && now.getTime() - this.lastTrendRunAt.getTime() < interval * 60_000) {
      return
    }

    try {
      await this.trends.runNow(scope)
      this.lastTrendRunAt = now
    } catch (error) {
      if (error instanceof AiBudgetExceeded) {
        this.lastTrendRunAt = now
        this.logger.warn(error.message)
        return
      }
      this.logger.error(`Trend discovery failed: ${(error as Error).message}`)
    }
  }
}
