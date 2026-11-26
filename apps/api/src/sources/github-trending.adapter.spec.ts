import { GithubTrendingAdapter } from "./github-trending.adapter"

describe("GithubTrendingAdapter", () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it("only returns repositories whose name or description contains the keyword", async () => {
    const html = [
      ["/obra/superpowers", "An agentic skills framework"],
      ["/example/interviews", "黄仁勋访谈记录"],
      ["/example/Jensen-Huang", "Collected interviews"]
    ]
      .map(
        ([path, summary]) =>
          `<article class="Box-row"><h2><a href="${path}"></a></h2><p>${summary}</p></article>`
      )
      .join("")
    jest.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(html))
    const adapter = new GithubTrendingAdapter()
    expect((await adapter.search("黄仁勋")).map((item) => item.title)).toEqual([
      "example/interviews"
    ])
    expect((await adapter.search(" jensen ")).map((item) => item.title)).toEqual([
      "example/Jensen-Huang"
    ])
  })
})
