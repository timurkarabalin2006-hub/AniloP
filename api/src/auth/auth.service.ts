/**
 * Вход и регистрация (JWT) с четырьмя ролями: admin, manager, master, viewer (см. roles.ts).
 *
 * Пользователи хранятся в PostgreSQL, пароли — хешем scrypt. Новый пользователь получает роль viewer,
 * роль повышает только администратор. Роль проверяется по базе на каждом запросе, поэтому изменение
 * роли действует сразу, без повторного входа.
 *
 * Учётки из .env создаются при старте (ADMIN_*, DEMO_MANAGER_*, DEMO_MASTER_*, DEMO_VIEWER_*).
 * Если администратора нет и ADMIN_* не заданы, создаётся admin со случайным паролем — он печатается в лог.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  UnauthorizedException,
} from "@nestjs/common";
import { randomBytes } from "crypto";
import jwt from "jsonwebtoken";
import type { AuthUser } from "../contracts";
import { PrismaService } from "../prisma.service";
import { hashPassword, isRole, Role, ROLE_TITLES, validateRegistration, verifyPassword } from "./roles";

/** Срок жизни токена. */
const TOKEN_TTL = "24h";

/** Секрет на время работы процесса, если JWT_SECRET не задан (токены не переживут перезапуск). */
const RUNTIME_SECRET = randomBytes(32).toString("base64url");

/** Не больше LOGIN_LIMIT попыток входа с одного адреса за минуту. */
const LOGIN_LIMIT = 10;

type UserRow = { id: number; username: string; role: string; title: string; createdAt: Date };

const toAuthUser = (u: UserRow): AuthUser => ({
  id: u.id,
  username: u.username,
  role: isRole(u.role) ? u.role : "viewer",
  title: u.title,
});

@Injectable()
export class AuthService implements OnApplicationBootstrap {
  private readonly log = new Logger(AuthService.name);
  private readonly attempts = new Map<string, number[]>();

  constructor(private readonly db: PrismaService) {}

  private get secret(): string {
    const fromEnv = process.env.JWT_SECRET;
    // шаблонное значение из .env.example публично известно — игнорируем его (секрет на время работы случайный)
    if (!fromEnv || fromEnv === "change-me-in-production") return RUNTIME_SECRET;
    return fromEnv;
  }

  /** AUTH_REQUIRED=true: без входа нельзя ничего, кроме публичных маршрутов. */
  get required(): boolean {
    return ["1", "true", "yes"].includes((process.env.AUTH_REQUIRED ?? "false").toLowerCase());
  }

  /** Открыта ли самостоятельная регистрация (REGISTRATION_OPEN, по умолчанию да). */
  get registrationOpen(): boolean {
    return !["0", "false", "no"].includes((process.env.REGISTRATION_OPEN ?? "true").toLowerCase());
  }

  /**
   * Демо-переключатель ролей для жюри: роли, в которые можно войти без пароля. DEMO_ROLE_SWITCH:
   * пусто / 0 — выключен (по умолчанию); 1 — мастер, начальник цеха, просмотр; all — ещё и администратор;
   * или список через запятую, например "master,admin".
   * Включайте только на демо-стенде: любой, кто открыл сайт, получает эти права.
   */
  get demoRoles(): Role[] {
    const raw = (process.env.DEMO_ROLE_SWITCH ?? "").trim().toLowerCase();
    if (!raw || ["0", "false", "no"].includes(raw)) return [];
    if (["1", "true", "yes"].includes(raw)) return ["master", "manager", "viewer"];
    if (raw === "all") return ["master", "manager", "admin", "viewer"];
    return raw
      .split(",")
      .map((r) => r.trim())
      .filter(isRole);
  }

  /** Вход в демо-роль без пароля: служебный пользователь demo-<роль> с недоступным паролем. */
  async demoLogin(role: string, ip: string): Promise<AuthUser> {
    this.throttle(ip);
    if (!isRole(role) || !this.demoRoles.includes(role)) {
      throw new ForbiddenException("Переключение в эту роль отключено");
    }
    const username = `demo-${role}`;
    const data = {
      passwordHash: await hashPassword(randomBytes(24).toString("base64url")),
      role,
      title: ROLE_TITLES[role],
    };
    // пароль случайный и нигде не сохраняется: войти в эту учётку обычным входом нельзя
    const u = await this.db.user.upsert({
      where: { username },
      create: { username, ...data },
      update: { role, title: data.title },
    });
    return toAuthUser(u);
  }

  // ------------------------------------------------------------ учётки из .env
  async onApplicationBootstrap() {
    if (this.required && (!process.env.JWT_SECRET || process.env.JWT_SECRET === "change-me-in-production")) {
      this.log.warn(
        "JWT_SECRET не задан (или шаблонный): используется случайный секрет, входы сбросятся при перезапуске",
      );
    }
    const seeds: [string | undefined, string | undefined, Role][] = [
      [process.env.ADMIN_USER, process.env.ADMIN_PASS, "admin"],
      [process.env.DEMO_MANAGER_USER, process.env.DEMO_MANAGER_PASS, "manager"],
      [process.env.DEMO_MASTER_USER, process.env.DEMO_MASTER_PASS, "master"],
      [process.env.DEMO_VIEWER_USER, process.env.DEMO_VIEWER_PASS, "viewer"],
    ];
    for (const [user, pass, role] of seeds) {
      const username = (user ?? "").trim();
      if (!username || !pass) continue;
      // .env — источник правды для этих учёток: пароль и роль обновляются при каждом старте
      const data = { passwordHash: await hashPassword(pass), role, title: ROLE_TITLES[role] };
      await this.db.user.upsert({ where: { username }, create: { username, ...data }, update: data });
    }
    if ((await this.db.user.count({ where: { role: "admin" } })) === 0) {
      const password = randomBytes(9).toString("base64url");
      await this.db.user.upsert({
        where: { username: "admin" },
        create: {
          username: "admin",
          passwordHash: await hashPassword(password),
          role: "admin",
          title: ROLE_TITLES.admin,
        },
        update: { passwordHash: await hashPassword(password), role: "admin" },
      });
      this.log.warn(`Создан администратор: логин admin, пароль ${password} (задайте ADMIN_USER/ADMIN_PASS в .env)`);
    }
  }

  // ------------------------------------------------------------ вход и регистрация
  /** Ограничение частоты входа: защита от подбора пароля. */
  private throttle(ip: string) {
    const now = Date.now();
    const recent = (this.attempts.get(ip) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= LOGIN_LIMIT) {
      throw new HttpException("Слишком много попыток входа, подождите минуту", HttpStatus.TOO_MANY_REQUESTS);
    }
    recent.push(now);
    this.attempts.set(ip, recent);
  }

  async login(username: string, password: string, ip: string): Promise<AuthUser> {
    this.throttle(ip);
    const u = await this.db.user.findUnique({ where: { username: (username ?? "").trim() } });
    // одинаковый ответ для «нет пользователя» и «неверный пароль»
    if (!u || !(await verifyPassword(password ?? "", u.passwordHash))) {
      throw new UnauthorizedException("Неверный логин или пароль");
    }
    return toAuthUser(u);
  }

  async register(username: string, password: string, title: string, ip: string): Promise<AuthUser> {
    if (!this.registrationOpen) throw new ForbiddenException("Регистрация закрыта: обратитесь к администратору");
    this.throttle(ip);
    const name = (username ?? "").trim();
    const error = validateRegistration(name, password ?? "", title ?? "");
    if (error) throw new BadRequestException(error);
    if (await this.db.user.findUnique({ where: { username: name } }))
      throw new ConflictException("Такой логин уже занят");
    const u = await this.db.user.create({
      data: { username: name, passwordHash: await hashPassword(password), role: "viewer", title: title.trim() },
    });
    this.log.log(`Зарегистрирован пользователь ${name} (просмотр)`);
    return toAuthUser(u);
  }

  createToken(user: AuthUser): string {
    return jwt.sign({ sub: String(user.id), username: user.username }, this.secret, {
      algorithm: "HS256",
      expiresIn: TOKEN_TTL,
    });
  }

  /** Пользователь из заголовка Authorization: Bearer …; роль — из базы. Без заголовка — null. */
  async userFromHeader(header: string | undefined): Promise<AuthUser | null> {
    if (!header) return null;
    if (!header.toLowerCase().startsWith("bearer ")) throw new UnauthorizedException("Ожидается Bearer-токен");
    let id: number;
    try {
      const data = jwt.verify(header.slice(7).trim(), this.secret, { algorithms: ["HS256"] }) as jwt.JwtPayload;
      id = Number(data.sub);
    } catch {
      throw new UnauthorizedException("Недействительный или истёкший токен");
    }
    const u = Number.isInteger(id) ? await this.db.user.findUnique({ where: { id } }) : null;
    if (!u) throw new UnauthorizedException("Пользователь удалён — войдите заново");
    return toAuthUser(u);
  }

  // ------------------------------------------------------------ пользователи (для администратора)
  async list() {
    const rows = await this.db.user.findMany({ orderBy: { createdAt: "asc" } });
    return rows.map((u) => ({ ...toAuthUser(u), created_at: u.createdAt.toISOString() }));
  }

  /** Смена роли или имени. Себя понизить нельзя, последнего администратора — тоже. */
  async update(actor: AuthUser, id: number, patch: { role?: string; title?: string }) {
    const u = await this.db.user.findUnique({ where: { id } });
    if (!u) throw new NotFoundException("Пользователь не найден");
    const data: { role?: Role; title?: string } = {};
    if (patch.role !== undefined) {
      if (!isRole(patch.role)) throw new BadRequestException("Роль: admin, manager, master или viewer");
      if (u.role === "admin" && patch.role !== "admin") {
        if (u.id === actor.id) throw new BadRequestException("Нельзя снять роль администратора с себя");
        if ((await this.db.user.count({ where: { role: "admin" } })) <= 1) {
          throw new BadRequestException("Нельзя понизить последнего администратора");
        }
      }
      data.role = patch.role;
    }
    if (patch.title !== undefined) {
      const t = patch.title.trim();
      if (!t || t.length > 80) throw new BadRequestException("Имя: от 1 до 80 символов");
      data.title = t;
    }
    const saved = await this.db.user.update({ where: { id }, data });
    this.log.log(`${actor.username}: пользователь ${saved.username} → ${saved.role}`);
    return { ...toAuthUser(saved), created_at: saved.createdAt.toISOString() };
  }

  async remove(actor: AuthUser, id: number) {
    const u = await this.db.user.findUnique({ where: { id } });
    if (!u) throw new NotFoundException("Пользователь не найден");
    if (u.id === actor.id) throw new BadRequestException("Нельзя удалить себя");
    if (u.role === "admin" && (await this.db.user.count({ where: { role: "admin" } })) <= 1) {
      throw new BadRequestException("Нельзя удалить последнего администратора");
    }
    await this.db.user.delete({ where: { id } });
    return { ok: true };
  }
}
