import { BadRequestException, Body, Controller, Delete, Get, Param, Post } from "@nestjs/common";
import { CurrentUser, Public, Roles } from "../auth/access.guard";
import { EDITORS } from "../auth/roles";
import { ApiBody, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthUser, Config, Report, ShiftListItem } from "../contracts";
import { compute } from "../domain/oee";
import { CATEGORIES, shiftKey } from "../domain/types";
import { DATA_DIR } from "../import/import.service";
import { MlClient } from "../ml/ml.client";
import { PrismaService } from "../prisma.service";
import { ReportService } from "./report.service";
import { ShiftRepository } from "./shift.repository";

const key = (m: string, s: string) => `${m}/${s}`;

@ApiTags("shifts")
@Controller("api")
export class ShiftsController {
  constructor(
    private readonly reports: ReportService,
    private readonly shifts: ShiftRepository,
    private readonly ml: MlClient,
    private readonly db: PrismaService,
  ) {}

  @Get("health")
  @Public()
  health() {
    return { ok: true };
  }

  @Get("config")
  @Public()
  async config(): Promise<Config> {
    const cfg = await this.ml.config();
    return {
      categories: [...CATEGORIES],
      llm_enabled: cfg.llm_enabled,
      provider: cfg.provider,
      model: cfg.model,
      ml_available: cfg.available,
      data_dir: DATA_DIR,
      feedback: await this.db.decision.count(),
    };
  }

  @Get("shifts")
  @ApiOperation({ summary: "Все смены и станки: OEE, составляющие, недовыпуск, качество данных" })
  async list(): Promise<ShiftListItem[]> {
    return (await this.shifts.all()).map((s) => {
      const r = compute(s);
      return {
        key: shiftKey(s),
        machine_id: s.machineId,
        shift_id: s.shiftId,
        product: s.product,
        date: r.start.slice(0, 10),
        source: s.source,
        oee: r.oee,
        oee_defined: r.oee_defined,
        availability: r.availability,
        performance: r.performance,
        quality: r.quality,
        good: r.good,
        target_good: r.target_good,
        shortfall: r.shortfall,
        stop_min: r.stop_min,
        coverage: r.data_coverage,
        warnings: r.warnings.length,
      };
    });
  }

  @Get("shifts/:machine/:shift")
  @ApiOperation({ summary: "Отчёт смены: OEE, остановки с причинами, минуты по причинам" })
  async get(@Param("machine") m: string, @Param("shift") s: string): Promise<Report> {
    return this.reports.report(await this.reports.shift(key(m, s)));
  }

  @Post("shifts/:machine/:shift/stops/:stop/decision")
  @Roles(...EDITORS)
  @ApiOperation({ summary: "Решение мастера: подтвердить или исправить категорию" })
  @ApiBody({
    schema: {
      type: "object",
      required: ["category"],
      properties: {
        category: { enum: [...CATEGORIES] },
        master: { type: "string" },
        comment: { type: "string" },
      },
    },
  })
  decide(
    @Param("machine") m: string,
    @Param("shift") s: string,
    @Param("stop") stop: string,
    @Body() body: { category: string; master?: string | null; comment?: string | null },
    @CurrentUser() actor: AuthUser | null,
  ) {
    if (!(CATEGORIES as readonly string[]).includes(body?.category))
      throw new BadRequestException(`Категория должна быть одной из: ${CATEGORIES.join(", ")}`);
    // кто подтвердил — из токена, а не из тела запроса (в демо без входа берём введённое имя)
    const master = actor ? `${actor.title} (${actor.username})` : body.master;
    return this.reports.decide(key(m, s), stop, body.category, master, body.comment);
  }

  @Delete("shifts/:machine/:shift/stops/:stop/decision")
  @Roles(...EDITORS)
  @ApiOperation({ summary: "Отменить решение мастера (вернуть вариант ИИ)" })
  undo(@Param("machine") m: string, @Param("shift") s: string, @Param("stop") stop: string) {
    return this.reports.undo(key(m, s), stop);
  }

  @Get("shifts/:machine/:shift/stops/:stop/history")
  @ApiOperation({ summary: "История решений по остановке" })
  history(@Param("machine") m: string, @Param("shift") s: string, @Param("stop") stop: string) {
    return this.reports.history(key(m, s), stop);
  }

  @Post("shifts/:machine/:shift/stops/:stop/reclassify")
  @Roles(...EDITORS)
  @ApiOperation({ summary: "Повторно запросить модель (например, после добавления ключа LLM)" })
  reclassify(@Param("machine") m: string, @Param("shift") s: string, @Param("stop") stop: string) {
    return this.reports.reclassify(key(m, s), stop);
  }

  @Get("shifts/:machine/:shift/summary")
  @ApiOperation({ summary: "ИИ-сводка смены: итог, что съело выпуск, действия, что уточнить" })
  summary(@Param("machine") m: string, @Param("shift") s: string) {
    return this.reports.summary(key(m, s));
  }

  @Post("shifts/:machine/:shift/ask")
  @ApiOperation({ summary: "Свободный вопрос мастера по смене" })
  @ApiBody({ schema: { type: "object", required: ["question"], properties: { question: { type: "string" } } } })
  ask(@Param("machine") m: string, @Param("shift") s: string, @Body() body: { question?: string }) {
    const q = (body?.question ?? "").trim();
    if (!q) throw new BadRequestException("Пустой вопрос");
    return this.reports.ask(key(m, s), q.slice(0, 1000));
  }
}
