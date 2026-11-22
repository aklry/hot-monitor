import { Injectable, Logger } from "@nestjs/common"
import { Subject } from "rxjs"
import { PrismaService } from "../database/prisma.service"
import { MailerService } from "./mailer.service"

export interface CreateNotificationInput {
  type: string
  title: string
  message: string
  channel: string
  status?: string
  target?: string
  relatedItemId?: string
  relatedTrendId?: string
  monitorId?: string
  batchEndsAt?: Date
  batchId?: string
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name)
  private readonly maxAttempts = 3
  private readonly stream = new Subject<MessageEvent>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: MailerService
  ) {}

  async create(input: CreateNotificationInput) {
    const notification = await this.prisma.notification.create({
      data: {
        type: input.type,
        title: input.title,
        message: input.message,
        channel: input.channel,
        status: input.status ?? "pending",
        target: input.target,
        relatedItemId: input.relatedItemId,
        relatedTrendId: input.relatedTrendId,
        batchId: input.batchId,
        monitorId: input.monitorId,
        batchEndsAt: input.batchEndsAt,
        nextAttemptAt: input.channel === "email" ? new Date() : undefined
      },
      include: {
        relatedItem: true
      }
    })
    if (notification.status !== "buffered") this.publish(notification)
    return notification
  }

  publish(notification: unknown) {
    this.stream.next({ data: notification } as MessageEvent)
  }

  async createOnce(input: CreateNotificationInput & { monitorId: string; relatedItemId: string }) {
    try {
      return await this.create(input)
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") return null
      throw error
    }
  }

  list() {
    return this.prisma.notification.findMany({
      where: { status: { not: "buffered" } },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: {
        relatedItem: true
      }
    })
  }

  async markRead(id: string) {
    return this.prisma.notification.update({
      where: { id },
      data: { readAt: new Date() }
    })
  }

  streamEvents() {
    return this.stream.asObservable()
  }

  emitBrowserNotification(payload: {
    type: string
    title: string
    message: string
    relatedItemId?: string
  }) {
    this.stream.next({
      data: {
        id: `browser-${Date.now()}`,
        ...payload,
        channel: "browser",
        status: "pending"
      }
    } as MessageEvent)
  }

  async deliverDueEmails(now = new Date()) {
    const due = await this.prisma.notification.findMany({
      where: {
        channel: "email",
        nextAttemptAt: { lte: now },
        status: { in: ["pending", "failed", "sending"] }
      },
      orderBy: { nextAttemptAt: "asc" },
      take: 25,
      select: { id: true }
    })
    for (const { id } of due) {
      try {
        await this.deliver(id, false)
      } catch (error) {
        this.logger.error(`Email delivery ${id} failed: ${(error as Error).message}`)
      }
    }
  }

  async retry(id: string) {
    return this.deliver(id, true)
  }

  private async deliver(id: string, manual: boolean) {
    const row = await this.prisma.notification.findUniqueOrThrow({ where: { id } })
    if (row.channel !== "email") {
      return this.prisma.notification.update({
        where: { id },
        data: { status: "pending", error: null }
      })
    }
    const now = new Date()
    const due = row.nextAttemptAt && row.nextAttemptAt <= now
    if (
      !["failed", "pending", "sending"].includes(row.status) ||
      (!manual && !due) ||
      (row.status === "sending" && !due)
    )
      return row
    const where = { id, status: row.status, attempts: row.attempts }
    if (!manual && row.attempts >= this.maxAttempts) {
      await this.prisma.notification.updateMany({
        where,
        data: { status: "failed", nextAttemptAt: null, error: "Delivery attempts exhausted" }
      })
      return this.prisma.notification.findUniqueOrThrow({ where: { id } })
    }
    const attempt = row.attempts + 1
    const claim = await this.prisma.notification.updateMany({
      where,
      data: {
        status: "sending",
        attempts: attempt,
        nextAttemptAt: new Date(now.getTime() + 10 * 60_000)
      }
    })
    if (claim.count) {
      const owner = { id, status: "sending", attempts: attempt }
      let failure: string | undefined
      try {
        await this.mailer.send({ to: row.target, subject: row.title, text: row.message })
      } catch (error) {
        failure = (error as Error).message || "SMTP delivery failed"
      }
      await this.prisma.notification.updateMany({
        where: owner,
        data: failure
          ? {
              status: "failed",
              error: failure,
              nextAttemptAt:
                attempt < this.maxAttempts ? new Date(Date.now() + attempt * 60_000) : null
            }
          : { status: "sent", sentAt: new Date(), error: null, nextAttemptAt: null }
      })
    }
    return this.prisma.notification.findUniqueOrThrow({ where: { id } })
  }
}
