import { Controller, Get, Header, Param, Res, ServiceUnavailableException } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { ReportService } from "../shifts/report.service";
import { PdfUnavailableError, renderHtml, renderPdf, renderXlsx } from "./report.render";

/** Отчёт смены для печати и выгрузки: HTML, PDF, Excel. */
@ApiTags("reports")
@Controller("api/shifts/:machine/:shift")
export class ReportsController {
  constructor(private readonly reports: ReportService) {}

  private async load(machine: string, shift: string) {
    return this.reports.report(await this.reports.shift(`${machine}/${shift}`));
  }

  /** Имя файла отчёта: OEE_TPA-01_S01.pdf */
  private static fileName(machine: string, shift: string, ext: string) {
    return `OEE_${machine}_${shift}.${ext}`;
  }

  @Get("report.html")
  @ApiOperation({ summary: "Отчёт смены для печати в браузере" })
  @Header("Content-Type", "text/html; charset=utf-8")
  async html(@Param("machine") m: string, @Param("shift") s: string) {
    return renderHtml(await this.load(m, s));
  }

  @Get("report.pdf")
  @ApiOperation({ summary: "Отчёт смены в PDF (Playwright, безголовый Chromium)" })
  async pdf(@Param("machine") m: string, @Param("shift") s: string, @Res() res: Response) {
    let pdf: Buffer;
    try {
      pdf = await renderPdf(await this.load(m, s));
    } catch (err) {
      if (err instanceof PdfUnavailableError) throw new ServiceUnavailableException(err.message);
      throw err;
    }
    res
      .type("application/pdf")
      .attachment(ReportsController.fileName(m, s, "pdf"))
      .send(pdf);
  }

  @Get("report.xlsx")
  @ApiOperation({ summary: "Отчёт смены в Excel: итог, остановки, причины" })
  async xlsx(@Param("machine") m: string, @Param("shift") s: string, @Res() res: Response) {
    const data = await renderXlsx(await this.load(m, s));
    res
      .type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .attachment(ReportsController.fileName(m, s, "xlsx"))
      .send(data);
  }
}
