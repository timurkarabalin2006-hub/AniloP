import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  BadRequestException,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from "@nestjs/common";
import { Public, Roles } from "../auth/access.guard";
import { EDITORS } from "../auth/roles";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { randomBytes } from "crypto";
import type { LiveProcess, LiveState, LiveStop, Prediction } from "../contracts";
import { buildShift, LiveEvt } from "../domain/live";
import { compute, minutesByReason } from "../domain/oee";
import { toIso } from "../domain/time";
import type { Shift } from "../domain/types";
import { MlClient } from "../ml/ml.client";
import { MqttBridge } from "../mqtt/mqtt.bridge";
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
    private readonly mqtt: MqttBridge,
  ) {}

  @Post("events")
  @Public()
  @ApiOperation({ summary: "Приём пачки событий от эмулятора или станка" })
  async events(@Query("run_id") runId: string, @Body() body: { events: LiveEvt[] }) {
    const events = body?.events ?? [];
    // публичный приём: отсекаем мусор, чтобы кривое событие не роняло живой монитор
    if (!runId || runId.length > 128 || !Array.isArray(events) || events.length > 5000) {
      throw new BadRequestException("Некорректная пачка событий");
    }
    const valid = (ev: LiveEvt) =>
      ev && typeof ev.type === "string" && typeof ev.time === "string" && !Number.isNaN(Date.parse(ev.time));
    if (!events.every(valid)) throw new BadRequestException("Событие без type или с неверным time");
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
  @Roles(...EDITORS)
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

  @Get("devices")
  @ApiOperation({ summary: "Станки, подключённые по MQTT (ESP32 или контроллер), и их сеансы" })
  devices() {
    return this.mqtt.devices();
  }

  @Get("device/:machine")
  @ApiOperation({ summary: "Текущий сеанс подключённого станка: run_id для онлайн-экрана" })
  device(@Param("machine") machine: string) {
    const d = this.mqtt.device(machine);
    if (!d) throw new NotFoundException(`Станок ${machine} ещё не подключался по MQTT`);
    return d;
  }

  @Get(":runId")
  @ApiOperation({ summary: "Состояние живой смены: новые события и отчёт на текущий момент" })
  async state(
    @Param("runId") runId: string,
    @Query("after", new DefaultValuePipe(0), ParseIntPipe) after: number,
  ): Promise<LiveState> {
    const rows = await this.db.liveEvent.findMany({ where: { runId }, orderBy: { id: "asc" } });
    const events = rows.map((r) => ({ ...(r.payload as object), id: r.id }) as LiveEvt & { id: number });
    // у подключённого станка время идёт по часам сервера, у эмулятора — по его событиям
    const isDevice = this.mqtt.devices().some((d) => d.run_id === runId);
    const { shift, now, finished } = buildShift(events, isDevice ? Date.now() : undefined);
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
    const processInfo = liveProcess(shift);
    return {
      run_id: runId,
      ready: true,
      finished,
      now: r.end,
      event_count: events.length,
      events: fresh.slice(-50),
      last_id: events[events.length - 1].id,
      report: { ...r, stops, minutes_by_reason: minutesByReason(stops) },
      ...(processInfo ? { process: processInfo } : {}),
    };
  }
}

/** Параметры процесса для онлайн-экрана: нормы контроллера и последние 40 циклов; нет параметров — undefined. */
export function liveProcess(shift: Shift): LiveProcess | undefined {
  const withParams = shift.cycles.filter((c) => c.params);
  if (!withParams.length && !shift.processNorms) return undefined;
  return {
    norms: shift.processNorms ?? {},
    recent: withParams.slice(-40).map((c) => ({
      cycle_no: c.cycleNo,
      time: toIso(c.end, shift.tz),
      duration_s: c.durationS,
      produced: c.produced,
      rejected: c.rejected ?? null,
      params: c.params ?? {},
    })),
  };
}
