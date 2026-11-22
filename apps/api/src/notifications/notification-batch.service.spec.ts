import Database from "better-sqlite3"
import { mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { ConfigService } from "@nestjs/config"
import { PrismaService } from "../database/prisma.service"
import { MonitorsService } from "../monitors/monitors.service"
import { NotificationBatchService } from "./notification-batch.service"
import { NotificationsService } from "./notifications.service"

describe("monitor notification delivery", () => {
  let directory: string
  let prisma: PrismaService
  let notifications: NotificationsService
  let batches: NotificationBatchService
  const mailer = { send: jest.fn() }

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), "hots-notifications-"))
    const file = join(directory, "test.db")
    const db = new Database(file)
    const migrations = join(__dirname, "../../prisma/migrations")
    try {
      for (const folder of readdirSync(migrations, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort()) {
        db.exec(readFileSync(join(migrations, folder, "migration.sql"), "utf8"))
      }
    } finally {
      db.close()
    }
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: "file:" + file }))
    mailer.send.mockReset()
    notifications = new NotificationsService(prisma, mailer as never)
    batches = new NotificationBatchService(prisma, notifications, {
      getRaw: async () => "10"
    } as never)
  })
  afterEach(async () => {
    jest.restoreAllMocks()
    await prisma.$disconnect()
    unlinkSync(join(directory, "test.db"))
    rmdirSync(directory)
  })

  it("includes all three arrivals in one closed window and delivers the digest once", async () => {
    const source = await prisma.source.create({
      data: { name: "Feed", type: "rss", url: "https://example.com/feed" }
    })
    const start = Date.UTC(2020, 0, 1, 10)
    for (const minute of [0, 1, 9]) {
      const title = "topic " + minute
      const item = await prisma.collectedItem.create({
        data: { sourceId: source.id, hash: title, title, url: "https://example.com/" + minute }
      })
      jest.spyOn(Date, "now").mockReturnValue(start + minute * 60000)
      await batches.bufferHit("monitor", "AI", item.id, title, "reason")
    }
    await batches.flushDueBatches(new Date(start + 9 * 60000))
    expect(await prisma.notification.count({ where: { status: "buffered" } })).toBe(3)
    await batches.flushDueBatches(new Date(start + 10 * 60000))
    await batches.flushDueBatches(new Date(start + 11 * 60000))
    const emails = await prisma.notification.findMany({ where: { channel: "email" } })
    expect(emails).toHaveLength(1)
    expect(emails[0].title).toBe("Keyword hits: AI (3 items)")
    for (const minute of [0, 1, 9]) expect(emails[0].message).toContain("topic " + minute)
    await notifications.markRead(emails[0].id)
    await Promise.all([notifications.deliverDueEmails(), notifications.retry(emails[0].id)])
    await notifications.deliverDueEmails()
    expect(mailer.send).toHaveBeenCalledTimes(1)
    expect(await prisma.notification.findUnique({ where: { id: emails[0].id } })).toMatchObject({
      status: "sent",
      attempts: 1,
      readAt: expect.any(Date)
    })
  })

  it("automatically sends new email and stops after three failed deliveries", async () => {
    const input = { type: "risk_alert", title: "Alert", message: "Details", channel: "email" }
    const first = await notifications.create(input)
    await notifications.deliverDueEmails()
    expect(await prisma.notification.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({
      status: "sent",
      attempts: 1
    })
    mailer.send.mockRejectedValue(new Error("SMTP unavailable"))
    const failed = await notifications.create(input)
    for (let attempt = 1; attempt <= 3; attempt++) {
      await notifications.deliverDueEmails()
      const row = await prisma.notification.findUniqueOrThrow({ where: { id: failed.id } })
      expect(row).toMatchObject({ status: "failed", attempts: attempt })
      if (attempt < 3) {
        expect(row.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now())
        await prisma.notification.update({
          where: { id: failed.id },
          data: { nextAttemptAt: new Date(0) }
        })
      } else expect(row.nextAttemptAt).toBeNull()
    }
    await notifications.deliverDueEmails()
    expect(mailer.send).toHaveBeenCalledTimes(4)
  })

  it.each([true, false])("deduplicates serial and overlapping scans (risk=%s)", async (risk) => {
    const source = await prisma.source.create({
      data: { name: "Feed", type: "rss", url: "https://example.com/feed", weight: 80 }
    })
    const monitor = await prisma.monitorKeyword.create({ data: { keyword: "AI", scope: "tools" } })
    const sources = {
      searchAll: jest.fn().mockResolvedValue([
        {
          sourceId: source.id,
          sourceType: "rss",
          sourceName: "Feed",
          title: "AI news",
          url: "https://example.com/ai"
        }
      ])
    }
    const ai = {
      analyzeKeyword: jest.fn().mockResolvedValue({
        analysis: {
          isRelevant: true,
          isImpersonation: risk,
          confidence: 1,
          riskLevel: risk ? "high" : "low",
          topic: "AI",
          reason: "reason"
        },
        usage: { promptTokens: 2, completionTokens: 1, totalTokens: 3 }
      })
    }
    const service = new MonitorsService(
      prisma,
      sources as never,
      ai as never,
      notifications,
      batches
    )
    const [first] = await Promise.all([service.runNow(monitor.id), service.runNow(monitor.id)])
    expect(first.notifications).toBe(1)
    await batches.flushDueBatches(new Date(Date.now() + 20 * 60000))
    expect((await service.runNow(monitor.id)).notifications).toBe(0)
    expect(ai.analyzeKeyword).toHaveBeenCalledTimes(1)
    expect(sources.searchAll).toHaveBeenCalledTimes(2)
    expect(await prisma.notification.count({ where: { channel: "in_app" } })).toBe(1)
    expect(await prisma.notification.count({ where: { channel: "email" } })).toBe(1)
    expect(await prisma.source.count()).toBe(1)
    expect((await prisma.collectedItem.findFirstOrThrow()).sourceId).toBe(source.id)
  })
})
