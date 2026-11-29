import { Controller, Get, Res } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { Public } from "./auth/access.guard";
import type { Response } from "express";
import { existsSync } from "fs";
import { join } from "path";

/** Папка собранного React-приложения (frontend → npm run build → frontend/dist). */
export const FRONT_DIST = process.env.FRONT_DIST ?? join(process.cwd(), "..", "frontend", "dist");

const NO_BUILD = `<!doctype html><meta charset=utf-8><title>AniloP</title>
<body style="font-family:system-ui;padding:40px;max-width:640px">
<h1>Интерфейс не собран</h1><p>Выполните в папке <code>frontend</code>:</p>
<pre>npm install
npm run build</pre><p>и обновите страницу. API работает: <a href="/docs">/docs</a>.</p>`;

/** Страницы мастера (одностраничное React-приложение): разбор смены и онлайн-эмулятор. */
@ApiExcludeController()
@Public()
@Controller()
export class WebController {
  private spa(res: Response) {
    const index = join(FRONT_DIST, "index.html");
    if (existsSync(index)) res.sendFile(index);
    else res.status(503).type("html").send(NO_BUILD);
  }

  @Get()
  index(@Res() res: Response) {
    this.spa(res);
  }

  @Get("live")
  live(@Res() res: Response) {
    this.spa(res);
  }

  @Get("users")
  users(@Res() res: Response) {
    this.spa(res);
  }
}
