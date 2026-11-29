import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { Table, TABLES } from "../domain/csv";
import { Shift, shiftKey } from "../domain/types";

const INCLUDE = {
  breaks: true,
  states: { orderBy: { start: "asc" } },
  messages: { orderBy: { time: "asc" } },
  notes: { orderBy: { start: "asc" } },
  cycles: { orderBy: { cycleNo: "asc" } },
} satisfies Prisma.ShiftInclude;

type ShiftRow = Prisma.ShiftGetPayload<{ include: typeof INCLUDE }>;

const t = (d: Date) => d.getTime();

function toDomain(r: ShiftRow): Shift {
  return {
    machineId: r.machineId,
    shiftId: r.shiftId,
    product: r.product,
    start: t(r.start),
    end: t(r.end),
    tz: r.tzOffsetMin,
    plannedSeconds: r.plannedSeconds,
    idealCycleS: r.idealCycleS,
    activeCavities: r.activeCavities,
    targetGood: r.targetGood,
    breaks: r.breaks.map((b) => [t(b.start), t(b.end)] as [number, number]),
    states: r.states.map((s) => ({ recordId: s.recordId, start: t(s.start), end: t(s.end), state: s.state })),
    messages: r.messages.map((m) => ({ recordId: m.recordId, time: t(m.time), text: m.text })),
    notes: r.notes.map((n) => ({ recordId: n.recordId, start: t(n.start), end: t(n.end), comment: n.comment })),
    cycles: r.cycles.map((c) => ({ cycleNo: c.cycleNo, end: t(c.end), durationS: c.durationS, produced: c.produced })),
    qualityScope: r.qualityScope,
    produced: r.produced,
    rejected: r.rejected,
    source: r.source,
  };
}

/** Исходные данные смен (CSV кейса) в PostgreSQL. */
@Injectable()
export class ShiftRepository {
  constructor(private readonly db: PrismaService) {}

  async get(key: string): Promise<Shift | null> {
    const r = await this.db.shift.findUnique({ where: { key }, include: INCLUDE });
    return r && toDomain(r);
  }

  async all(where: Prisma.ShiftWhereInput = {}): Promise<Shift[]> {
    const rows = await this.db.shift.findMany({
      where,
      include: INCLUDE,
      orderBy: [{ start: "asc" }, { machineId: "asc" }],
    });
    return rows.map(toDomain);
  }

  async findByShiftId(shiftId: string): Promise<Shift | null> {
    const r = await this.db.shift.findFirst({ where: { shiftId }, include: INCLUDE });
    return r && toDomain(r);
  }

  count() {
    return this.db.shift.count();
  }

  /**
   * Записывает смены. Заменяются только таблицы из `tables` (по умолчанию — все):
   * выгрузка из одного states.csv обновит журнал состояний и не сотрёт сообщения, заметки и циклы.
   * Решения мастера хранятся отдельно и не трогаются.
   */
  async replace(shifts: Iterable<Shift>, tables: ReadonlySet<Table> = new Set(TABLES)): Promise<string[]> {
    const keys: string[] = [];
    const d = (x: number) => new Date(x);
    for (const s of shifts) {
      const key = shiftKey(s);
      const where = { shiftKey: key };
      const head = {
        machineId: s.machineId,
        shiftId: s.shiftId,
        product: s.product,
        start: d(s.start),
        end: d(s.end),
        tzOffsetMin: s.tz,
        plannedSeconds: s.plannedSeconds,
        idealCycleS: s.idealCycleS,
        activeCavities: s.activeCavities,
        targetGood: s.targetGood,
        source: s.source,
      };
      const quality = { qualityScope: s.qualityScope, produced: s.produced, rejected: s.rejected };
      const ops: Prisma.PrismaPromise<unknown>[] = [
        this.db.shift.upsert({
          where: { key },
          create: { key, ...head, ...quality },
          update: tables.has("quality") ? { ...head, ...quality } : head,
        }),
      ];
      if (tables.has("planned_breaks"))
        ops.push(
          this.db.plannedBreak.deleteMany({ where }),
          this.db.plannedBreak.createMany({
            data: s.breaks.map(([a, b]) => ({ shiftKey: key, start: d(a), end: d(b) })),
          }),
        );
      if (tables.has("states"))
        ops.push(
          this.db.stateRecord.deleteMany({ where }),
          this.db.stateRecord.createMany({
            data: s.states.map((x) => ({
              shiftKey: key,
              recordId: x.recordId,
              start: d(x.start),
              end: d(x.end),
              state: x.state,
            })),
          }),
        );
      if (tables.has("messages"))
        ops.push(
          this.db.message.deleteMany({ where }),
          this.db.message.createMany({
            data: s.messages.map((x) => ({ shiftKey: key, recordId: x.recordId, time: d(x.time), text: x.text })),
          }),
        );
      if (tables.has("notes"))
        ops.push(
          this.db.note.deleteMany({ where }),
          this.db.note.createMany({
            data: s.notes.map((x) => ({
              shiftKey: key,
              recordId: x.recordId,
              start: d(x.start),
              end: d(x.end),
              comment: x.comment,
            })),
          }),
        );
      if (tables.has("cycles"))
        ops.push(
          this.db.cycle.deleteMany({ where }),
          this.db.cycle.createMany({
            data: s.cycles.map((x) => ({
              shiftKey: key,
              cycleNo: x.cycleNo,
              end: d(x.end),
              durationS: x.durationS,
              produced: x.produced,
            })),
          }),
        );
      await this.db.$transaction(ops);
      keys.push(key);
    }
    return keys;
  }
}
