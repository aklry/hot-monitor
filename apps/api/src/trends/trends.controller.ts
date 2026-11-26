import { Body, Controller, Get, HttpCode, Param, Post, Query } from "@nestjs/common"
import { TrendsService } from "./trends.service"

@Controller("trends")
export class TrendsController {
  constructor(private readonly trends: TrendsService) {}

  @Get()
  list(@Query("scope") scope?: string) {
    return this.trends.list(scope)
  }

  @Post("scans")
  @HttpCode(202)
  startScan(@Body() body: { scope: string }) {
    return this.trends.startScan(body.scope)
  }

  @Get("scans/:id")
  scanStatus(@Param("id") id: string) {
    return this.trends.scanStatus(id)
  }

  @Get(":id")
  get(@Param("id") id: string) {
    return this.trends.get(id)
  }

  @Post("run-now")
  runNow(@Body() body: { scope: string }) {
    return this.trends.runNow(body.scope)
  }
}
