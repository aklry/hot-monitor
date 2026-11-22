import { Injectable, Logger } from "@nestjs/common"
import { PrismaService } from "../database/prisma.service"
import { NotificationsService } from "./notifications.service"
import { SettingsService } from "../settings/settings.service"

@Injectable()
export class NotificationBatchService {
  private readonly logger = new Logger(NotificationBatchService.name)
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService
  ) {}

  async bufferHit(
    monitorId: string,
    keyword: string,
    itemId: string,
    topic: string,
    reason: string
  ) {
    const windowMs = await this.windowMs()
    const batchEndsAt = new Date((Math.floor(Date.now() / windowMs) + 1) * windowMs)
    const hit = await this.notifications.createOnce({
      type: "keyword_hit",
      title: `Keyword hit: ${keyword}`,
      message: `${topic}: ${reason}`,
      channel: "in_app",
      status: "buffered",
      monitorId,
      relatedItemId: itemId,
      batchId: `${monitorId}:${batchEndsAt.getTime()}`,
      batchEndsAt
    })
    if (hit)
      this.notifications.emitBrowserNotification({
        type: hit.type,
        title: hit.title,
        message: hit.message,
        relatedItemId: itemId
      })
    return hit
  }

  async flushDueBatches(now = new Date()) {
    const cutoff = new Date(now.getTime() - (await this.windowMs()))
    const due = await this.prisma.notification.findMany({
      where: {
        status: "buffered",
        OR: [{ batchEndsAt: { lte: now } }, { batchEndsAt: null, createdAt: { lte: cutoff } }]
      },
      select: { id: true, batchId: true }
    })
    const batches = new Map(due.map((row) => [row.batchId ?? row.id, row]))
    for (const row of batches.values()) {
      try {
        const email = await this.prisma.$transaction(async (tx) => {
          const hits = await tx.notification.findMany({
            where: {
              status: "buffered",
              ...(row.batchId ? { batchId: row.batchId } : { id: row.id })
            },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }]
          })
          const first = hits[0]
          if (!first) return null
          const keyword = first.title.replace(/^Keyword hit: /, "")
          const title =
            hits.length === 1 ? first.title : `Keyword hits: ${keyword} (${hits.length} items)`
          const message =
            hits.length === 1
              ? first.message
              : hits.map((hit, i) => `${i + 1}. ${hit.message}`).join("\n")
          await tx.notification.updateMany({
            where: { id: { in: hits.map((hit) => hit.id) } },
            data: { status: "sent" }
          })
          if (hits.length > 1)
            await tx.notification.update({ where: { id: first.id }, data: { title, message } })
          return tx.notification.create({
            data: {
              type: "keyword_hit",
              title,
              message,
              channel: "email",
              status: "pending",
              nextAttemptAt: now,
              relatedItemId: hits.length === 1 ? first.relatedItemId : null,
              batchId: row.batchId
            },
            include: { relatedItem: true }
          })
        })
        if (email) this.notifications.publish(email)
      } catch (error) {
        this.logger.error(
          `Flush batch ${row.batchId ?? row.id} failed: ${(error as Error).message}`
        )
      }
    }
  }

  private async windowMs() {
    const minutes = Number(await this.settings.getRaw("NOTIFICATION_AGGREGATE_WINDOW_MINUTES"))
    return (Number.isSafeInteger(minutes) && minutes > 0 ? minutes : 10) * 60_000
  }
}
