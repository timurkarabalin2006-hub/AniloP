// Вход с ролями, почасовой сменный лист и отчёты смены. Запуск: npm test
import ExcelJS from "exceljs";
import { join } from "path";
import { access, EDITORS, hashPassword, Role, ROLES, validateRegistration, verifyPassword } from "../src/auth/roles";
import type { Report } from "../src/contracts";
import { loadAll } from "../src/domain/csv";
import { compute, minutesByReason } from "../src/domain/oee";
import { renderHtml, renderXlsx } from "../src/reports/report.render";

const S01 = loadAll(join(__dirname, "..", "..", "data", "kdr")).get("TPA-01/S01")!;

describe("роли и доступ", () => {
  const EDIT: Role[] = [...EDITORS]; // решение по причине, эмулятор
  const ADMIN: Role[] = ["admin"]; // пользователи, загрузка данных

  test("чтение: любой вошедший; без входа — только если вход не обязателен", () => {
    for (const r of ROLES) expect(access(r, undefined, true)).toBe("ok");
    expect(access(null, undefined, false)).toBe("ok");
    expect(access(null, undefined, true)).toBe("login");
  });

  test("правка причины: admin, manager, master — да; viewer — нет", () => {
    expect(access("admin", EDIT, true)).toBe("ok");
    expect(access("manager", EDIT, true)).toBe("ok");
    expect(access("master", EDIT, true)).toBe("ok");
    expect(access("viewer", EDIT, true)).toBe("forbidden");
  });

  test("пользователи и загрузка данных — только admin, даже в демо-режиме без входа", () => {
    expect(access("admin", ADMIN, true)).toBe("ok");
    for (const r of ["manager", "master", "viewer"] as Role[]) expect(access(r, ADMIN, false)).toBe("forbidden");
    expect(access(null, ADMIN, false)).toBe("login");
  });

  test("демо-режим без входа: править причины можно", () => {
    expect(access(null, EDIT, false)).toBe("ok");
    expect(access(null, EDIT, true)).toBe("login");
  });
});

describe("пароли и регистрация", () => {
  test("пароль хранится хешем со случайной солью и проверяется", async () => {
    const a = await hashPassword("s3cret-pass");
    const b = await hashPassword("s3cret-pass");
    expect(a).not.toContain("s3cret-pass");
    expect(a).not.toBe(b); // разная соль
    expect(await verifyPassword("s3cret-pass", a)).toBe(true);
    expect(await verifyPassword("wrong-pass", a)).toBe(false);
    expect(await verifyPassword("s3cret-pass", "мусор")).toBe(false);
  });

  test("проверка данных регистрации", () => {
    expect(validateRegistration("ivanov", "password1", "Иванов И.")).toBeNull();
    expect(validateRegistration("ab", "password1", "Иванов")).toMatch(/Логин/);
    expect(validateRegistration("иванов", "password1", "Иванов")).toMatch(/Логин/);
    expect(validateRegistration("ivanov", "short", "Иванов")).toMatch(/Пароль/);
    expect(validateRegistration("ivanov", "password1", "  ")).toMatch(/имя/);
  });
});

describe("почасовой сменный лист S01", () => {
  const hours = compute(S01).hourly;

  test("8 часов по местному времени 08:00–16:00", () => {
    expect(hours).toHaveLength(8);
    expect(hours[0].hour).toBe("2026-11-01T08:00:00+05:00");
    expect(hours[7].end).toBe("2026-11-01T16:00:00+05:00");
  });

  test("сумма часов сходится со сменой", () => {
    const sum = (k: "run_min" | "stop_min" | "break_min" | "produced") => hours.reduce((a, h) => a + h[k], 0);
    expect(Math.round(sum("stop_min"))).toBe(50);
    expect(Math.round(sum("break_min"))).toBe(30);
    expect(sum("produced")).toBe(1440);
    // в 09:00–10:00 остановка 09:40–10:10 даёт 20 мин простоя
    expect(hours[1].stop_min).toBe(20);
  });
});

/** Отчёт S01 в форме ответа API, без ML-сервиса. */
function s01Report(): Report {
  const r = compute(S01);
  const stops = r.stops.map((s, i) => ({
    ...s,
    model: {
      category: i ? "ожидание сырья" : "поломка",
      confidence: 0.9,
      explanation: "",
      conflict: false,
      needs_review: false,
      evidence: [],
      engine: "test",
    },
    decision: null,
    final_category: i ? "ожидание сырья" : "поломка",
    status: "модель" as const,
  }));
  return { ...r, stops, minutes_by_reason: minutesByReason(stops), llm_enabled: false };
}

describe("отчёты смены", () => {
  test("HTML: ключевые цифры и экранирование", () => {
    const html = renderHtml(s01Report());
    expect(html).toContain("76,0 %");
    expect(html).toContain("88,9 %");
    expect(html).toContain("Зафиксировано падение давления в контуре");
    expect(html).toContain("Разобрать отказ с ремонтной службой"); // главная причина — поломка
    const evil = s01Report();
    evil.product = "<script>alert(1)</script>";
    expect(renderHtml(evil)).not.toContain("<script>alert");
  });

  test("Excel: три листа и OEE в процентах", async () => {
    const buf = await renderXlsx(s01Report());
    expect(buf.subarray(0, 2).toString()).toBe("PK");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Итог смены", "Остановки", "По причинам"]);
    const oee = wb.getWorksheet("Итог смены")!.getRow(10);
    expect(oee.getCell(1).value).toBe("OEE");
    expect(oee.getCell(2).numFmt).toBe("0.00%");
    expect(wb.getWorksheet("Остановки")!.rowCount).toBe(3);
  });
});
