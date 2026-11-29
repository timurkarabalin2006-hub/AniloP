import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { MasterGuard } from "../auth/master.guard";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { randomBytes } from "crypto";
import type { LiveState, LiveStop, Prediction } from "../contracts";
import { buildShift, LiveEvt } from "../domain/live";
import { compute, minutesByReason } from "../domain/oee";
import { MlClient } from "../ml/ml.client";
import { PrismaService } from "../prisma.service";
import { ShiftRepository } from "../shifts/shift.repository";

/** Онлайн-режим: события эмулятора / станка и состояние «живой» смены. */
@ApiTags("live")
@Controller("api/live")
export class LiveController {
  constructor(
    private readonly db: PrismaService,
    private readonly ml: MlClient,
    private readonly shifts: ShiftRepository,
  ) {}

  @Post("events")
  @ApiOperation({ summary: "Приём пачки событий от эмулятора или станка" })
  async events(@Query("run_id") runId: string, @Body() body: { events: LiveEvt[] }) {
    const events = body?.events ?? [];
    await this.db.liveEvent.createMany({
      data: events.map((ev) => ({
        runId,
        machineId: ev.machine_id ?? "",
        shiftId: ev.shift_id ?? "",
        type: ev.type,
        time: ev.time,
        payload: ev,
      })),
    });
    return { accepted: events.length };
  }

  @Post("start")
  @UseGuards(MasterGuard)
  @ApiOperation({ summary: "Запустить эмулятор ТПА: воспроизведение смены в ускоренном времени" })
  async start(@Body() body: { shift?: string; speed?: number }) {
    const shift = body?.shift ?? "S01";
    if (!(await this.shifts.findByShiftId(shift))) throw new NotFoundException(`Смена ${shift} не найдена`);
    const runId = `${shift}-${randomBytes(3).toString("hex")}`;
    // ML-сервис запускает эмулятор, эмулятор шлёт события обратно в этот API
    const server = process.env.API_URL_FOR_EMULATOR ?? `http://127.0.0.1:${process.env.PORT ?? 8000}`;
    await this.ml.post("/emulate", { shift, speed: body?.speed ?? 120, run_id: runId, server });
    return { run_id: runId };
  }

  @Get(":runId")
  @ApiOperation({ summary: "Состояние живой смены: новые события и отчёт на текущий момент" })
  async state(
    @Param("runId") runId: string,
    @Query("after", new DefaultValuePipe(0), ParseIntPipe) after: number,
  ): Promise<LiveState> {
    const rows = await this.db.liveEvent.findMany({ where: { runId }, orderBy: { id: "asc" } });
    const events = rows.map((r) => ({ ...(r.payload as object), id: r.id }) as LiveEvt & { id: number });
    const { shift, now, finished } = buildShift(events);
    if (!shift || now === null) return { run_id: runId, ready: false, events: [], last_id: 0 };
    const r = compute(shift);
    const stops: LiveStop[] = [];
    for (const st of r.stops) {
      // онлайн — быстрая локальная модель
      const model: LiveStop["model"] = await this.ml
        .post<Prediction>("/classify", {
          message: st.message?.text ?? null,
          note: st.note?.comment ?? null,
          message_id: st.message?.record_id ?? null,
          note_id: st.note?.record_id ?? null,
          use_llm: false,
          explain: false,
        })
        .catch(() => ({
          category: "иное",
          confidence: 0,
          explanation: "ML-сервис недоступен",
          needs_review: true,
          evidence: [],
        }));
      stops.push({ ...st, model, final_category: st.message || st.note ? model.category : "не определено" });
    }
    const fresh = events.filter((e) => e.id > after && e.type !== "cycle");
    return {
      run_id: runId,
      ready: true,
      finished,
      now: r.end,
      event_count: events.length,
      events: fresh.slice(-50),
      last_id: events[events.length - 1].id,
      report: { ...r, stops, minutes_by_reason: minutesByReason(stops) },
    };
  }
}
