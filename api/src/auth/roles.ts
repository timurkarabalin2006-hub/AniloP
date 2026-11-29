/**
 * Роли и правила доступа. Чистые функции — проверяются тестами без базы данных.
 *
 *   admin   — администратор: всё, включая пользователей и загрузку данных
 *   manager — начальник цеха: все смены, отчёты, может исправить причину после мастера
 *   master  — мастер смены: подтверждает и исправляет причины остановок, запускает эмулятор
 *   viewer  — просмотр (руководство, ОТК, гости); эту роль получает каждый новый пользователь
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "crypto";
import { promisify } from "util";

export const ROLES = ["admin", "manager", "master", "viewer"] as const;
export type Role = (typeof ROLES)[number];

/** Кто может менять данные смены: решение по причине, повторный разбор, запуск эмулятора. */
export const EDITORS: Role[] = ["admin", "manager", "master"];

export const ROLE_TITLES: Record<Role, string> = {
  admin: "Администратор",
  manager: "Начальник цеха",
  master: "Мастер смены",
  viewer: "Просмотр",
};

export const isRole = (x: unknown): x is Role => typeof x === "string" && (ROLES as readonly string[]).includes(x);

/**
 * Решение о доступе к маршруту.
 * @param role     роль вошедшего пользователя, null — не вошёл
 * @param required роли, которым разрешён маршрут; undefined — маршрут на чтение
 * @param authRequired AUTH_REQUIRED: без входа нельзя ничего, кроме публичных маршрутов
 * @returns "ok" | "login" (нужно войти, 401) | "forbidden" (не хватает прав, 403)
 */
export function access(
  role: Role | null,
  required: Role[] | undefined,
  authRequired: boolean,
): "ok" | "login" | "forbidden" {
  if (role === null) {
    if (authRequired) return "login";
    // демо-режим без входа: читать и править данные смены можно, админку — нельзя
    if (!required || required.some((r) => EDITORS.includes(r) && r !== "admin")) return "ok";
    return "login";
  }
  if (!required || required.includes(role)) return "ok";
  return "forbidden";
}

// ------------------------------------------------------------ пароли
const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;
const KEY_LEN = 32;

/** Хеш пароля для хранения: scrypt$<соль base64>$<хеш base64>. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, KEY_LEN);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

/** Проверка пароля за постоянное время. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, saltB64, hashB64] = stored.split("$");
  if (kind !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// ------------------------------------------------------------ проверка данных регистрации
export const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;
export const MIN_PASSWORD = 8;

/** Текст ошибки для мастера или null, если данные регистрации в порядке. */
export function validateRegistration(username: string, password: string, title: string): string | null {
  if (!USERNAME_RE.test(username)) return "Логин: 3–32 символа, латиница, цифры, точка, дефис, подчёркивание";
  if (password.length < MIN_PASSWORD) return `Пароль: не короче ${MIN_PASSWORD} символов`;
  if (password.length > 128) return "Пароль слишком длинный";
  if (!title.trim() || title.length > 80) return "Укажите имя или должность (до 80 символов)";
  return null;
}
