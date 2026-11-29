/**
 * JWT-авторизация с двумя ролями:
 *   master — мастер смены, может подтверждать и исправлять причины, загружать данные, запускать эмулятор;
 *   viewer — руководитель, только просмотр.
 *
 * Учётные записи читаются из переменных окружения (DEMO_MASTER_*, DEMO_VIEWER_*), паролей в коде нет.
 * По умолчанию вход не обязателен (AUTH_REQUIRED=false): правки доступны всем, как в демо.
 */
import { ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { randomBytes, timingSafeEqual } from "crypto";
import jwt from "jsonwebtoken";
import type { AuthUser } from "../contracts";

/** Срок жизни токена. */
const TOKEN_TTL = "24h";

/** Секрет на время работы процесса, если JWT_SECRET не задан (токены не переживут перезапуск). */
const RUNTIME_SECRET = randomBytes(32).toString("base64url");

interface Account extends AuthUser {
  password: string;
}

@Injectable()
export class AuthService {
  private get secret(): string {
    return process.env.JWT_SECRET || RUNTIME_SECRET;
  }

  /** Обязателен ли вход для правок. */
  get required(): boolean {
    return ["1", "true", "yes"].includes((process.env.AUTH_REQUIRED ?? "false").toLowerCase());
  }

  /** Демо-учётки из окружения. */
  private accounts(): Map<string, Account> {
    const out = new Map<string, Account>();
    const add = (user: string | undefined, password: string | undefined, role: AuthUser["role"], title: string) => {
      const username = (user ?? "").trim();
      if (username && password) out.set(username, { username, password, role, title });
    };
    add(process.env.DEMO_MASTER_USER, process.env.DEMO_MASTER_PASS, "master", "Мастер смены");
    add(process.env.DEMO_VIEWER_USER, process.env.DEMO_VIEWER_PASS, "viewer", "Руководитель");
    return out;
  }

  /** Проверка логина и пароля; сравнение пароля — за постоянное время. */
  authenticate(username: string, password: string): AuthUser | null {
    const acc = this.accounts().get((username ?? "").trim());
    if (!acc) return null;
    const a = Buffer.from(acc.password);
    const b = Buffer.from(password ?? "");
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return { username: acc.username, role: acc.role, title: acc.title };
  }

  createToken(user: AuthUser): string {
    return jwt.sign({ sub: user.username, role: user.role, title: user.title }, this.secret, {
      algorithm: "HS256",
      expiresIn: TOKEN_TTL,
    });
  }

  decodeToken(token: string): AuthUser {
    try {
      const data = jwt.verify(token, this.secret, { algorithms: ["HS256"] }) as jwt.JwtPayload;
      return { username: String(data.sub), role: data.role, title: String(data.title ?? "") };
    } catch {
      throw new UnauthorizedException("Недействительный или истёкший токен");
    }
  }

  /** Пользователь из заголовка Authorization: Bearer …; без заголовка — null. */
  userFromHeader(header: string | undefined): AuthUser | null {
    if (!header) return null;
    if (!header.toLowerCase().startsWith("bearer ")) throw new UnauthorizedException("Ожидается Bearer-токен");
    return this.decodeToken(header.slice(7).trim());
  }

  /** Право на правку: мастер; без входа — только если вход не обязателен. */
  assertMaster(user: AuthUser | null): void {
    if (user === null) {
      if (this.required) throw new UnauthorizedException("Требуется авторизация");
      return;
    }
    if (user.role !== "master") throw new ForbiddenException("Действие доступно только мастеру");
  }
}
