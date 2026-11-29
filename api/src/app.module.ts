import { Logger, Module, OnApplicationBootstrap } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AccessGuard } from "./auth/access.guard";
import { AuthController, UsersController } from "./auth/auth.controller";
import { AuthService } from "./auth/auth.service";
import { ImportController } from "./import/import.controller";
import { ImportService } from "./import/import.service";
import { LiveController } from "./live/live.controller";
import { MlClient } from "./ml/ml.client";
import { MqttBridge } from "./mqtt/mqtt.bridge";
import { PrismaService } from "./prisma.service";
import { ReportsController } from "./reports/reports.controller";
import { ReportService } from "./shifts/report.service";
import { ShiftRepository } from "./shifts/shift.repository";
import { ShiftsController } from "./shifts/shifts.controller";
import { WebController } from "./web.controller";

@Module({
  controllers: [
    AuthController,
    UsersController,
    ShiftsController,
    ReportsController,
    ImportController,
    LiveController,
    WebController,
  ],
  providers: [
    PrismaService,
    ShiftRepository,
    MlClient,
    ReportService,
    ImportService,
    AuthService,
    { provide: APP_GUARD, useClass: AccessGuard },
    MqttBridge,
  ],
})
export class AppModule implements OnApplicationBootstrap {
  private readonly log = new Logger("Bootstrap");

  constructor(
    private readonly importer: ImportService,
    private readonly reports: ReportService,
  ) {}

  async onApplicationBootstrap() {
    // Выданные CSV попадают в БД при каждом старте (те же смены перезаписываются, решения мастера сохраняются).
    if (process.env.IMPORT_ON_START !== "false") await this.importer.importDataDir();
    void this.retrainWhenMlReady();
  }

  /** ML-сервис может стартовать позже API: ждём его и передаём накопленные решения мастеров. */
  private async retrainWhenMlReady(attempts = 30) {
    for (let i = 0; i < attempts; i++) {
      try {
        await this.reports.retrain();
        this.log.log("Локальная модель дообучена на решениях мастеров");
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    this.log.warn("ML-сервис так и не ответил — дообучение пропущено");
  }
}
