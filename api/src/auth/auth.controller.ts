import { Body, Controller, Get, Headers, Post, UnauthorizedException } from "@nestjs/common";
import { ApiBody, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthMe, LoginResponse } from "../contracts";
import { AuthService } from "./auth.service";

@ApiTags("auth")
@Controller("api/auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post("login")
  @ApiOperation({ summary: "Вход: выдаёт JWT-токен (роль master или viewer)" })
  @ApiBody({
    schema: {
      type: "object",
      required: ["username", "password"],
      properties: { username: { type: "string" }, password: { type: "string" } },
    },
  })
  login(@Body() body: { username?: string; password?: string }): LoginResponse {
    const user = this.auth.authenticate(body?.username ?? "", body?.password ?? "");
    if (!user) throw new UnauthorizedException("Неверный логин или пароль");
    return { access_token: this.auth.createToken(user), token_type: "bearer", user };
  }

  @Get("me")
  @ApiOperation({ summary: "Кто вошёл и обязателен ли вход" })
  me(@Headers("authorization") header?: string): AuthMe {
    const user = this.auth.userFromHeader(header);
    return { authenticated: user !== null, auth_required: this.auth.required, user };
  }
}
