/**
 * Anilop · OEE термопластавтоматов — основной API (NestJS).
 *
 * Запуск:  npm run start:dev   (нужны PostgreSQL и ML-сервис, см. README)
 */
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { AppModule } from "./app.module";
import { HttpErrorFilter } from "./http-exception.filter";
import { FRONT_DIST } from "./web.controller";

// .env из корня репозитория (тот же файл, что читает ML-сервис)
for (const p of [join(process.cwd(), ".env"), join(process.cwd(), "..", ".env")]) {
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.enableCors();
  app.useBodyParser("json", { limit: "20mb" });
  app.useGlobalFilters(new HttpErrorFilter());
  // сборка React (Vite) ссылается на /assets/…
  app.useStaticAssets(join(FRONT_DIST, "assets"), { prefix: "/assets" });

  const doc = new DocumentBuilder()
    .setTitle("Anilop OEE API")
    .setDescription("Разбор смены ТПА: OEE, остановки, причины, решения мастера, эмулятор. ИИ — в ML-сервисе (Python).")
    .setVersion("2.0")
    .build();
  SwaggerModule.setup("docs", app, SwaggerModule.createDocument(app, doc));

  const port = Number(process.env.PORT ?? 8000);
  await app.listen(port, "0.0.0.0");
  console.log(`Anilop API: http://127.0.0.1:${port}  ·  Swagger: http://127.0.0.1:${port}/docs`);
}
bootstrap();
