import { Controller, Get, Post, type INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { APP_GUARD } from "@nestjs/core"
import { Test } from "@nestjs/testing"
import request from "supertest"
import { AdminGuard, AdminOnly } from "./admin.guard"

@Controller()
class Routes {
  @Get("dashboard") dashboard() {
    return { ok: true }
  }
  @AdminOnly() @Get("settings") settings() {
    return {}
  }
  @Post("monitors") create() {
    return {}
  }
}

describe("management access", () => {
  let app: INestApplication
  const config = { get: jest.fn() }
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [Routes],
      providers: [
        { provide: ConfigService, useValue: config },
        { provide: APP_GUARD, useClass: AdminGuard }
      ]
    }).compile()
    app = module.createNestApplication()
    await app.init()
  })
  afterAll(() => app.close())
  it("serves the public dashboard while locking management if the token is unconfigured", async () => {
    config.get.mockReturnValue(undefined)
    await request(app.getHttpServer()).get("/dashboard").expect(200)
    await request(app.getHttpServer()).post("/monitors").expect(503)
  })
  it("checks settings reads and mutations before dispatch", async () => {
    config.get.mockReturnValue("local-test-token")
    await request(app.getHttpServer()).get("/settings").expect(401)
    await request(app.getHttpServer())
      .post("/monitors")
      .set("Authorization", "Bearer wrong")
      .expect(401)
    await request(app.getHttpServer())
      .post("/monitors")
      .set("Authorization", "Bearer local-test-token")
      .expect(201)
  })
})
