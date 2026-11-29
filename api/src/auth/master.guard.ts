import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { AuthService } from "./auth.service";

/**
 * Охрана действий, которые меняют данные (решение мастера, импорт, запуск эмулятора).
 * Пускает мастера; без входа — только когда AUTH_REQUIRED=false.
 */
@Injectable()
export class MasterGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    this.auth.assertMaster(this.auth.userFromHeader(req.headers.authorization));
    return true;
  }
}
