import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";

export interface MlConfig {
  categories: string[];
  llm_enabled: boolean;
  provider: string | null;
  model: string | null;
  engine: string;
}

/** HTTP-клиент Python ML-сервиса (backend/ml_service.py). */
@Injectable()
export class MlClient {
  private readonly log = new Logger(MlClient.name);
  readonly url = (process.env.ML_URL ?? "http://127.0.0.1:8001").replace(/\/$/, "");

  async post<T = any>(path: string, body: unknown, timeoutMs = 60_000): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.url}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new ServiceUnavailableException(`ML-сервис недоступен (${this.url}): ${(e as Error).message}`);
    }
    if (!res.ok) {
      const text = await res.text();
      throw new ServiceUnavailableException(`ML-сервис ответил ${res.status}: ${text.slice(0, 300)}`);
    }
    return res.json() as Promise<T>;
  }

  /** Конфигурация модели; если сервис недоступен — локальный режим без LLM. */
  async config(): Promise<MlConfig & { available: boolean }> {
    try {
      const res = await fetch(`${this.url}/config`, { signal: AbortSignal.timeout(3000) });
      if (res.ok) return { ...((await res.json()) as MlConfig), available: true };
    } catch {
      /* ниже — ответ по умолчанию */
    }
    this.log.warn(`ML-сервис недоступен: ${this.url}`);
    return { categories: [], llm_enabled: false, provider: null, model: null, engine: "local", available: false };
  }
}
