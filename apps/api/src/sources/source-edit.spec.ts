import { ConfigService } from "@nestjs/config"
import Database from "better-sqlite3"
import { mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PrismaService } from "../database/prisma.service"
import { SourceSeedService } from "./source-seed.service"
import { SourcesService } from "./sources.service"

it("adopts an existing preset and retains its edited configuration and articles across startup", async () => {
  const directory = mkdtempSync(join(tmpdir(), "hots-source-edit-"))
  const file = join(directory, "test.db")
  const db = new Database(file)
  const migrations = join(__dirname, "../../prisma/migrations")
  try {
    for (const folder of readdirSync(migrations, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()) {
      db.exec(readFileSync(join(migrations, folder, "migration.sql"), "utf8"))
    }
  } finally {
    db.close()
  }
  const config = new ConfigService({ DATABASE_URL: "file:" + file })
  const prisma = new PrismaService(config)
  try {
    const seed = new SourceSeedService(prisma, config)
    const sources = new SourcesService(prisma, config)
    const original = await sources.createRssSource({
      name: "Old",
      url: "https://github.blog/feed/"
    })
    const item = await prisma.collectedItem.create({
      data: {
        sourceId: original.id,
        title: "Article",
        url: "https://example.org/post",
        hash: "article"
      }
    })
    await seed.onModuleInit()
    const changes = { name: "Updated", weight: 90, url: "https://example.org/feed" }
    await sources.updateSource(original.id, changes)
    await seed.onModuleInit()
    expect(
      await prisma.source.findUnique({ where: { id: original.id }, include: { items: true } })
    ).toMatchObject({ ...changes, items: [{ id: item.id }] })
    expect(await prisma.source.count({ where: { url: original.url } })).toBe(0)
    const builtin = await prisma.source.findUniqueOrThrow({ where: { seedKey: "hacker-news" } })
    await expect(sources.updateSource(builtin.id, { url: changes.url })).rejects.toThrow("Only RSS")
    await expect(
      sources.updateSource(original.id, { url: "https://openai.com/news/rss.xml" })
    ).rejects.toThrow("already in use")
    await expect(sources.updateSource(original.id, { seedKey: "other" })).rejects.toThrow()
  } finally {
    await prisma.$disconnect()
    unlinkSync(file)
    rmdirSync(directory)
  }
})
