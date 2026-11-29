// Вход с ролями, почасовой сменный лист и отчёты смены. Запуск: npm test
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import ExcelJS from "exceljs";
import { join } from "path";
import { AuthService } from "../src/auth/auth.service";
import type { Report } from "../src/contracts";
import { loadAll } from "../src/domain/csv";
import { compute, minutesByReason } from "../src/domain/oee";
import { renderHtml, renderXlsx } from "../src/reports/report.render";

const S01 = loadAll(join(__dirname, "..", "..", "data", "kdr")).get("TPA-01/S01")!;

describe("вход: роли master и viewer", () => {
  const env = { ...process.env };
  const auth = new AuthService();

  beforeEach(() => {
    Object.assign(process.env, {
      JWT_SECRET: "test-secret-key-for-unit-tests-32b",
      DEMO_MASTER_USER: "master_test",
      DEMO_MASTER_PASS: "m-pass",
      DEMO_VIEWER_USER: "viewer_test",
      DEMO_VIEWER_PASS: "v-pass",
      AUTH_REQUIRED: "true",
    });
  });
  afterEach(() => {
    process.env = { ...env };
  });

  test("неверный пароль не пускает", () => {
    expect(auth.authenticate("master_test", "wrong")).toBeNull();
    expect(auth.authenticate("nobody", "m-pass")).toBeNull();
  });

  test("мастер может править, руководитель — нет", () => {
    const master = auth.decodeToken(auth.createToken(auth.authenticate("master_test", "m-pass")!));
    const viewer = auth.decodeToken(auth.createToken(auth.authenticate("viewer_test", "v-pass")!));
    expect(master.role).toBe("master");
    expect(() => auth.assertMaster(master)).not.toThrow();
    expect(() => auth.assertMaster(viewer)).toThrow(ForbiddenException);
  });

  test("без входа при AUTH_REQUIRED=true — 401, при false — можно", () => {
    expect(() => auth.assertMaster(null)).toThrow(UnauthorizedException);
    process.env.AUTH_REQUIRED = "false";
    expect(() => auth.assertMaster(null)).not.toThrow();
  });

  test("подделанный токен отклоняется", () => {
    const token = auth.createToken({ username: "x", role: "master", title: "" });
    expect(() => auth.userFromHeader(`Bearer ${token}x`)).toThrow(UnauthorizedException);
    expect(() => auth.userFromHeader("Basic abc")).toThrow(UnauthorizedException);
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
