import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import AdmZip from "adm-zip";
import { basename } from "path";
import { buildShifts, loadAll, parseCsv, Table, TABLES } from "../domain/csv";
import { ReportService } from "../shifts/report.service";
import { ShiftRepository } from "../shifts/shift.repository";

export const DATA_DIR = process.env.DATA_DIR ?? `${process.cwd()}/../data/kdr`;

/** Перенос данных: выданные CSV при старте и новые выгрузки (CSV или zip) через API. */
@Injectable()
export class ImportService {
  private readonly log = new Logger(ImportService.name);

  constructor(
    private readonly shifts: ShiftRepository,
    private readonly reports: ReportService,
  ) {}

  /** Загружает все наборы CSV из DATA_DIR (basic/S01, advanced). Повторный запуск перезаписывает те же смены. */
  async importDataDir(): Promise<number> {
    const found = loadAll(DATA_DIR);
    await this.shifts.replace(found.values());
    this.log.log(`Импортировано смен из ${DATA_DIR}: ${found.size}`);
    return found.size;
  }

  async importFiles(files: { originalname: string; buffer: Buffer }[]) {
    const raw: Partial<Record<Table, Buffer>> = {};
    const take = (name: string, data: Buffer) => {
      const t = basename(name)
        .toLowerCase()
        .replace(/\.csv$/, "") as Table;
      if ((TABLES as readonly string[]).includes(t)) raw[t] = data;
    };
    for (const f of files) {
      const name = f.originalname.toLowerCase();
      if (name.endsWith(".zip")) {
        for (const e of new AdmZip(f.buffer).getEntries())
          if (!e.isDirectory && e.entryName.toLowerCase().endsWith(".csv") && !e.entryName.includes(".."))
            take(e.entryName, e.getData());
      } else if (name.endsWith(".csv")) take(name, f.buffer);
    }
    if (!raw.shifts)
      throw new BadRequestException(
        "Нужен как минимум shifts.csv (и states.csv, messages.csv, notes.csv, quality.csv)",
      );

    const before = new Set((await this.shifts.all()).map((s) => `${s.machineId}/${s.shiftId}`));
    let parsed;
    try {
      const rows = Object.fromEntries(Object.entries(raw).map(([t, b]) => [t, parseCsv(b!)]));
      parsed = buildShifts(rows, `upload/${new Date().toISOString().slice(0, 19)}`);
    } catch (e) {
      throw new BadRequestException(`Не удалось разобрать CSV: ${(e as Error).message}`);
    }
    const keys = await this.shifts.replace(parsed.values(), new Set(Object.keys(raw) as Table[]));
    await this.reports.retrainSafe();
    return {
      saved: Object.keys(raw).map((t) => `${t}.csv`),
      new_shifts: keys.filter((k) => !before.has(k)).sort(),
      total: await this.shifts.count(),
    };
  }
}
