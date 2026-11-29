import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { compute, minutesByReason, ShiftReport, Stop } from "../domain/oee";
import type { AskAnswer, Decision, Prediction, Report, ReportStop, Summary } from "../contracts";
import { Shift, shiftKey } from "../domain/types";
import { MlClient } from "../ml/ml.client";
import { PrismaService } from "../prisma.service";
import { ShiftRepository } from "./shift.repository";

const STATE_NAMES: Record<string, string> = {
  RUN: "работа",
  STOP: "остановка",
  BREAK: "перерыв",
  NO_SIGNAL: "нет связи",
};

const decisionDto = (d: {
  shiftKey: string;
  stopId: string;
  category: string;
  modelCategory: string | null;
  master: string | null;
  comment: string | null;
  decidedAt: Date;
}): Decision => ({
  shift_key: d.shiftKey,
  stop_id: d.stopId,
  category: d.category,
  model_category: d.modelCategory,
  master: d.master,
  comment: d.comment,
  decided_at: d.decidedAt.toISOString(),
});

/** Отчёт смены = расчёт OEE + причины остановок (ML) + решения мастера. */
@Injectable()
export class ReportService {
  private readonly log = new Logger(ReportService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly shifts: ShiftRepository,
    private readonly ml: MlClient,
  ) {}

  async shift(key: string): Promise<Shift> {
    const s = await this.shifts.get(key);
    if (!s) throw new NotFoundException(`Смена ${key} не найдена`);
    return s;
  }

  // ------------------------------------------------------------ причины остановок
  private context(shift: Shift, stop: Stop) {
    const i = shift.states.findIndex((s) => s.recordId === stop.record_id);
    const fmt = (k: number) => {
      const s = shift.states[k];
      return s ? `${STATE_NAMES[s.state] ?? s.state} ${Math.round((s.end - s.start) / 60000)} мин` : null;
    };
    return {
      start: stop.start,
      end: stop.end,
      minutes: stop.minutes,
      product: shift.product,
      machine_id: shift.machineId,
      before: i > 0 ? fmt(i - 1) : null,
      after: i >= 0 ? fmt(i + 1) : null,
    };
  }

  /** Решения мастеров вместе с исходными текстами — для обучения и для примеров языковой модели. */
  async feedback(): Promise<{ message: string | null; note: string | null; category: string }[]> {
    const decisions = await this.db.decision.findMany({ orderBy: { decidedAt: "asc" } });
    const cache = new Map<string, ShiftReport | null>();
    const out = [];
    for (const d of decisions) {
      if (!cache.has(d.shiftKey)) {
        const s = await this.shifts.get(d.shiftKey);
        cache.set(d.shiftKey, s && compute(s));
      }
      const st = cache.get(d.shiftKey)?.stops.find((x) => x.record_id === d.stopId);
      if (st) out.push({ message: st.message?.text ?? null, note: st.note?.comment ?? null, category: d.category });
    }
    return out;
  }

  /** Дообучает локальную модель на решениях мастеров и сбрасывает её устаревшие предсказания. */
  async retrain(): Promise<void> {
    await this.ml.post("/retrain", { decisions: await this.feedback() });
    await this.db.prediction.deleteMany({ where: { engine: "local" } });
  }

  private fallback(reason: string): Prediction {
    return {
      category: "иное",
      confidence: 0,
      explanation: reason,
      conflict: false,
      needs_review: true,
      question: "",
      by_source: {},
      evidence: [],
      engine: "нет модели",
    };
  }

  async predict(shift: Shift, stop: Stop, engine: string, llm: boolean, cache = true): Promise<Prediction> {
    const key = shiftKey(shift);
    if (cache) {
      const hit = await this.db.prediction.findUnique({
        where: { shiftKey_stopId_engine: { shiftKey: key, stopId: stop.record_id, engine } },
      });
      const payload = hit?.payload as Prediction | undefined;
      if (payload?.evidence) return payload; // кэш без evidence — от старой версии
    }
    try {
      const pred = await this.ml.post<Prediction>("/classify", {
        message: stop.message?.text ?? null,
        note: stop.note?.comment ?? null,
        message_id: stop.message?.record_id ?? null,
        note_id: stop.note?.record_id ?? null,
        context: llm ? this.context(shift, stop) : null,
        examples: llm ? await this.feedback() : null,
      });
      if (cache) {
        const data = {
          shiftKey: key,
          stopId: stop.record_id,
          engine: pred.engine_key ?? engine,
          payload: pred as unknown as Prisma.InputJsonValue,
        };
        await this.db.prediction.upsert({
          where: { shiftKey_stopId_engine: { shiftKey: key, stopId: stop.record_id, engine: data.engine } },
          create: data,
          update: { payload: data.payload, createdAt: new Date() },
        });
      }
      return pred;
    } catch (e) {
      this.log.warn((e as Error).message);
      return this.fallback("ML-сервис недоступен — причину укажите вручную.");
    }
  }

  async report(shift: Shift, cache = true): Promise<Report> {
    const key = shiftKey(shift);
    const cfg = await this.ml.config();
    const r = compute(shift);
    const decisions: Record<string, Decision> = cache
      ? Object.fromEntries(
          (await this.db.decision.findMany({ where: { shiftKey: key } })).map((d) => [d.stopId, decisionDto(d)]),
        )
      : {};
    const stops: ReportStop[] = [];
    for (const st of r.stops) {
      const model = cfg.available
        ? await this.predict(shift, st, cfg.engine, cfg.llm_enabled, cache)
        : this.fallback("ML-сервис недоступен — причину укажите вручную.");
      const d = decisions[st.record_id] ?? null;
      stops.push({
        ...st,
        model,
        decision: d,
        final_category: d ? d.category : model.category,
        status: d ? "подтверждено мастером" : model.needs_review ? "требует проверки" : "модель",
      });
    }
    return { ...r, stops, minutes_by_reason: minutesByReason(stops), llm_enabled: cfg.llm_enabled };
  }

  async reclassify(key: string, stopId: string): Promise<Report> {
    const shift = await this.shift(key);
    const stop = compute(shift).stops.find((s) => s.record_id === stopId);
    if (!stop) throw new NotFoundException("Остановка не найдена");
    const cfg = await this.ml.config();
    const pred = await this.predict(shift, stop, cfg.engine, cfg.llm_enabled, false);
    if (pred.engine !== "нет модели") {
      const data = {
        shiftKey: key,
        stopId,
        engine: pred.engine_key ?? cfg.engine,
        payload: pred as unknown as Prisma.InputJsonValue,
      };
      await this.db.prediction.upsert({
        where: { shiftKey_stopId_engine: { shiftKey: key, stopId, engine: data.engine } },
        create: data,
        update: { payload: data.payload, createdAt: new Date() },
      });
    }
    return this.report(shift);
  }

  // ------------------------------------------------------------ решения мастера
  async decide(key: string, stopId: string, category: string, master?: string | null, comment?: string | null) {
    const shift = await this.shift(key);
    const r = await this.report(shift);
    const stop = r.stops.find((s) => s.record_id === stopId);
    if (!stop) throw new NotFoundException(`Остановка ${stopId} не найдена`);
    const data = {
      category,
      modelCategory: stop.model.category ?? null,
      master: master ?? null,
      comment: comment ?? null,
      decidedAt: new Date(),
    };
    await this.db.$transaction([
      this.db.decision.upsert({
        where: { shiftKey_stopId: { shiftKey: key, stopId } },
        create: { shiftKey: key, stopId, ...data },
        update: data,
      }),
      this.db.decisionLog.create({ data: { shiftKey: key, stopId, ...data } }),
    ]);
    await this.retrainSafe(); // модель сразу учится на решении мастера
    return this.report(shift);
  }

  async undo(key: string, stopId: string) {
    const shift = await this.shift(key);
    await this.db.decision.deleteMany({ where: { shiftKey: key, stopId } });
    await this.retrainSafe();
    return this.report(shift);
  }

  async history(key: string, stopId: string) {
    const rows = await this.db.decisionLog.findMany({ where: { shiftKey: key, stopId }, orderBy: { id: "desc" } });
    return rows.map(decisionDto);
  }

  async retrainSafe() {
    try {
      await this.retrain();
    } catch (e) {
      this.log.warn(`Дообучение пропущено: ${(e as Error).message}`);
    }
  }

  // ------------------------------------------------------------ сводка и вопросы
  async peers(shift: Shift) {
    // средний OEE станка — только по сменам с полными данными
    const same = (await this.shifts.all({ machineId: shift.machineId }))
      .map((s) => compute(s))
      .filter((r) => r.oee_defined)
      .map((r) => r.oee);
    return same.length ? { avg_oee: same.reduce((a, b) => a + b, 0) / same.length, count: same.length } : null;
  }

  async summary(key: string) {
    const shift = await this.shift(key);
    const r = await this.report(shift);
    const cfg = await this.ml.config();
    const cacheId = `_summary:${r.stops.map((s) => `${s.record_id}=${s.final_category}`).join("|")}`;
    const where = { shiftKey_stopId_engine: { shiftKey: key, stopId: cacheId, engine: cfg.engine } };
    if (cfg.llm_enabled) {
      const hit = await this.db.prediction.findUnique({ where });
      if (hit) return hit.payload as unknown as Summary;
    }
    const out = await this.ml.post<Summary>("/summary", { report: r, peers: await this.peers(shift) });
    if (cfg.llm_enabled && out.engine !== "правила") {
      await this.db.prediction.upsert({
        where,
        create: {
          shiftKey: key,
          stopId: cacheId,
          engine: cfg.engine,
          payload: out as unknown as Prisma.InputJsonValue,
        },
        update: { payload: out as unknown as Prisma.InputJsonValue },
      });
    }
    return out;
  }

  async ask(key: string, question: string) {
    const shift = await this.shift(key);
    return this.ml.post<AskAnswer>("/ask", {
      report: await this.report(shift),
      question,
      peers: await this.peers(shift),
    });
  }
}
