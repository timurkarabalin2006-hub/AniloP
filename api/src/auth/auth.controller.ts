import { Body, Controller, Delete, Get, Headers, Ip, Param, ParseIntPipe, Patch, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthMe, AuthUser, LoginResponse } from "../contracts";
import { CurrentUser, Public, Roles } from "./access.guard";
import { AuthService } from "./auth.service";

const credentials = {
  type: "object" as const,
  required: ["username", "password"],
  properties: { username: { type: "string" as const }, password: { type: "string" as const } },
};

@ApiTags("auth")
@Controller("api/auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  private token(user: AuthUser): LoginResponse {
    return { access_token: this.auth.createToken(user), token_type: "bearer", user };
  }

  @Post("login")
  @Public()
  @ApiOperation({ summary: "Вход: выдаёт JWT-токен" })
  @ApiBody({ schema: credentials })
  async login(@Body() body: { username?: string; password?: string }, @Ip() ip: string): Promise<LoginResponse> {
    return this.token(await this.auth.login(body?.username ?? "", body?.password ?? "", ip));
  }

  @Post("register")
  @Public()
  @ApiOperation({ summary: "Регистрация: новый пользователь получает роль viewer (просмотр)" })
  @ApiBody({
    schema: { ...credentials, properties: { ...credentials.properties, title: { type: "string" as const } } },
  })
  async register(
    @Body() body: { username?: string; password?: string; title?: string },
    @Ip() ip: string,
  ): Promise<LoginResponse> {
    return this.token(await this.auth.register(body?.username ?? "", body?.password ?? "", body?.title ?? "", ip));
  }

  @Post("demo")
  @Public()
  @ApiOperation({ summary: "Демо: войти в роль без пароля (только если включён DEMO_ROLE_SWITCH)" })
  @ApiBody({ schema: { type: "object", required: ["role"], properties: { role: { type: "string" as const } } } })
  async demo(@Body() body: { role?: string }, @Ip() ip: string): Promise<LoginResponse> {
    return this.token(await this.auth.demoLogin(body?.role ?? "", ip));
  }

  @Get("me")
  @Public()
  @ApiOperation({ summary: "Кто вошёл, обязателен ли вход, открыта ли регистрация" })
  async me(@Headers("authorization") header?: string): Promise<AuthMe> {
    let user: AuthUser | null = null;
    try {
      user = await this.auth.userFromHeader(header);
    } catch {
      user = null; // истёкший токен: интерфейс просто покажет «Войти»
    }
    return {
      authenticated: user !== null,
      auth_required: this.auth.required,
      registration_open: this.auth.registrationOpen,
      demo_roles: this.auth.demoRoles,
      user,
    };
  }
}

/** Пользователи и роли — только администратор. */
@ApiTags("users")
@ApiBearerAuth()
@Controller("api/users")
@Roles("admin")
export class UsersController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  @ApiOperation({ summary: "Все пользователи и их роли" })
  list() {
    return this.auth.list();
  }

  @Patch(":id")
  @ApiOperation({ summary: "Изменить роль (admin, manager, master, viewer) или имя" })
  @ApiBody({
    schema: {
      type: "object",
      properties: { role: { enum: ["admin", "manager", "master", "viewer"] }, title: { type: "string" } },
    },
  })
  update(
    @CurrentUser() actor: AuthUser,
    @Param("id", ParseIntPipe) id: number,
    @Body() body: { role?: string; title?: string },
  ) {
    return this.auth.update(actor, id, body ?? {});
  }

  @Delete(":id")
  @ApiOperation({ summary: "Удалить пользователя" })
  remove(@CurrentUser() actor: AuthUser, @Param("id", ParseIntPipe) id: number) {
    return this.auth.remove(actor, id);
  }
}
