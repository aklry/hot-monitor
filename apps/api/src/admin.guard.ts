import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  SetMetadata,
  UnauthorizedException
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Reflector } from "@nestjs/core"
import { createHash, timingSafeEqual } from "node:crypto"

const ADMIN_ONLY = "hots-monitor:admin"
export const AdminOnly = () => SetMetadata(ADMIN_ONLY, true)

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly reflector: Reflector
  ) {}

  canActivate(context: ExecutionContext) {
    const request = context
      .switchToHttp()
      .getRequest<{ method: string; headers: { authorization?: string } }>()
    if (
      ["GET", "HEAD", "OPTIONS"].includes(request.method) &&
      !this.reflector.getAllAndOverride<boolean>(ADMIN_ONLY, [
        context.getHandler(),
        context.getClass()
      ])
    )
      return true
    const expected = this.config.get<string>("ADMIN_TOKEN")
    if (!expected)
      throw new ServiceUnavailableException(
        "Configure ADMIN_TOKEN on the API server to enable management."
      )
    const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? "")?.[1]
    if (!token || !timingSafeEqual(digest(token), digest(expected)))
      throw new UnauthorizedException("Administrator token required")
    return true
  }
}

function digest(value: string) {
  return createHash("sha256").update(value).digest()
}
