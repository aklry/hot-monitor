import type { CollectedCandidate } from "@hots-monitor/shared"
import type { PrismaService } from "../database/prisma.service"
import { candidateHash } from "./source-normalizer"

export function storeCandidate(
  prisma: PrismaService,
  candidate: CollectedCandidate & { sourceId: string }
) {
  const hash = candidateHash(candidate.title, candidate.url)
  return prisma.collectedItem.upsert({
    where: { hash },
    update: {},
    create: {
      hash,
      sourceId: candidate.sourceId,
      externalId: candidate.externalId,
      title: candidate.title,
      url: candidate.url,
      author: candidate.author,
      summary: candidate.summary,
      content: candidate.content,
      publishedAt: candidate.publishedAt ? new Date(candidate.publishedAt) : undefined
    },
    include: { source: { select: { id: true, weight: true } } }
  })
}
