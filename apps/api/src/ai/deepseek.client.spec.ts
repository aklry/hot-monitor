jest.mock("../database/prisma.service", () => ({ PrismaService: class {} }))
const mockCompletion = jest.fn()
jest.mock("openai", () =>
  jest
    .fn()
    .mockImplementation(({ baseURL }) => ({
      baseURL,
      chat: { completions: { create: mockCompletion } }
    }))
)
import { ConfigService } from "@nestjs/config"
import { DeepSeekClient } from "./deepseek.client"
import { AiBudgetExceeded } from "./ai-usage.service"

it("checks the shared budget after the preceding model call has been recorded", async () => {
  const usage = {
    isWithinBudget: jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false),
    recordUsage: jest.fn()
  }
  mockCompletion.mockResolvedValue({
    choices: [{ message: { content: "{}" } }],
    usage: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 }
  })
  const client = new DeepSeekClient(
    new ConfigService({ DEEPSEEK_STRICT_MODEL: "strict" }),
    usage as never
  )
  const [keyword, trend] = await Promise.allSettled([
    client.completeJson("keyword"),
    client.completeJson("trend", { strict: true })
  ])
  expect(keyword.status).toBe("fulfilled")
  expect(trend).toMatchObject({ status: "rejected", reason: expect.any(AiBudgetExceeded) })
  expect(mockCompletion).toHaveBeenCalledTimes(1)
  expect(usage.recordUsage).toHaveBeenCalledWith({
    promptTokens: 8,
    completionTokens: 2,
    totalTokens: 10
  })
})

it("disables thinking for a Radar request to the official V4 model", async () => {
  mockCompletion.mockResolvedValue({ choices: [{ message: { content: "{}" } }] })
  const client = new DeepSeekClient(
    new ConfigService({ DEEPSEEK_STRICT_MODEL: "deepseek-v4-pro" }),
    { isWithinBudget: async () => true, recordUsage: jest.fn() } as never
  )
  await client.completeJson("trend", { strict: true, disableThinking: true })
  expect(mockCompletion).toHaveBeenLastCalledWith(
    expect.objectContaining({
      model: "deepseek-v4-pro",
      thinking: { type: "disabled" }
    })
  )
  await client.completeJson("keyword")
  expect(mockCompletion.mock.lastCall[0]).not.toHaveProperty("thinking")
})
