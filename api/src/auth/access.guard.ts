/**
 * Проверка доступа на каждом запросе (глобально).
 *
 *   @Public()             — без входа (вход, регистрация, страницы, приём событий станка, health)
 *   @Roles("admin", ...)  — только эти роли
 *   без декораторов        — чтение: любой вошедший, а при AUTH_REQUIRED=false — и без входа
 *
 * Вошедший пользователь кладётся в request.user (см. @CurrentUser).
 */
import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import type { AuthUser } from "../contracts";
import { AuthService } from "./auth.service";
import { access, Role } from "./roles";

const PUBLIC = "auth:public";
const ROLES = "auth:roles";

/** Маршрут доступен без входа. */
export const Public = () => SetMetadata(PUBLIC, true);
/** Маршрут доступен только перечисленным ролям. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);
/** Вошедший пользователь в обработчике: @CurrentUser() user: AuthUser | null */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>().user ?? null,
);

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser | null }>();
    const user = await this.auth.userFromHeader(req.headers.authorization);
    req.user = user;
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, targets);
    const verdict = access(user?.role ?? null, required, this.auth.required);
    if (verdict === "login") throw new UnauthorizedException("Требуется вход");
    if (verdict === "forbidden") throw new ForbiddenException("Недостаточно прав для этого действия");
    return true;
  }
}
