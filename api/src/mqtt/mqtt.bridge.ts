/**
 * Мост MQTT → онлайн-события: подключённый станок (ESP32 или реальный контроллер) в OEE-системе.
 *
 * Плата шлёт простые сообщения без времени (у неё нет часов), мост ставит время приёма
 * и превращает их в те же события, что шлёт эмулятор (shift_start, state_start/state_end, cycle, message).
 * Дальше онлайн-экран считает OEE тем же кодом, что и для истории.
 *
 * Топики:
 *   tpa/<станок>/status  online | offline        — offline публикует брокер по LWT, когда плата пропала
 *   tpa/<станок>/events  {"type":"hello","ideal_cycle_s":30,"cavities":2,"norms":{"melt_c":230,...}}
 *                          — первым сообщением после подключения; norms — нормы параметров процесса
 *                        {"type":"state","state":"RUN"|"STOP"}
 *                        {"type":"cycle","cycle_no":1,"duration_s":30.0,"produced":2,
 *                         "rejected":0,"params":{"melt_c":230.4,"mold_c":45.1,"inj_bar":1148,"cushion_mm":6.02}}
 *                          — rejected (автоотбраковка) и params (параметры процесса) необязательны
 *                        {"type":"message","text":"Цикл остановлен с панели"}
 *
 * Каждое подключение станка после старта API — отдельный сеанс (run_id), как запуск эмулятора.
 *
 * Откуда приходят сообщения (EVENT_SOURCE):
 *   kafka — из топика Kafka `tpa.events` (его наполняет сервис bridge/ из MQTT); ключ сообщения = станок,
 *           поэтому события одного станка идут по порядку, а станков может быть сколько угодно;
 *   mqtt  — напрямую из брокера Mosquitto (запуск без Kafka, для разработки).
 */
import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import { Consumer, Kafka, logLevel } from "kafkajs";
import { connect, MqttClient } from "mqtt";
import type { LiveEvent } from "../contracts";
import { toIso } from "../domain/time";
import { PrismaService } from "../prisma.service";

/** Сеанс подключённого станка. */
interface Session {
  runId: string;
  machineId: string;
  tz: number; // смещение местного времени, минуты (из данных станка)
  online: boolean;
  openState: { recordId: string; state: string } | null; // текущее состояние станка
  seq: number; // счётчик для record_id
  cycleNo: number;
}

/** Топик Kafka с сообщениями станков (наполняет сервис bridge/). */
export const KAFKA_TOPIC = process.env.KAFKA_TOPIC ?? "tpa.events";

/** Длина «смены» живого сеанса: 8 часов от подключения станка. */
const SHIFT_MS = 8 * 3_600_000;

/**
 * Числовые параметры из сообщения станка: не больше 12, ключи — латиница, цифры и «_», значения — конечные числа.
 * Всё остальное отбрасывается, чтобы кривое сообщение не попало в базу.
 */
export function numericParams(x: unknown): Record<string, number> | undefined {
  if (!x || typeof x !== "object" || Array.isArray(x)) return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(x as Record<string, unknown>).slice(0, 12)) {
    const n = Number(v);
    if (/^[a-z0-9_]{1,24}$/.test(k) && typeof v !== "boolean" && v !== null && Number.isFinite(n)) out[k] = n;
  }
  return Object.keys(out).length ? out : undefined;
}

@Injectable()
export class MqttBridge implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(MqttBridge.name);
  private client: MqttClient | null = null;
  private consumer: Consumer | null = null;
  /** Источник сообщений станков: kafka или mqtt */
  readonly source = (process.env.EVENT_SOURCE ?? (process.env.KAFKA_BROKERS ? "kafka" : "mqtt")).toLowerCase();
  private readonly sessions = new Map<string, Session>();
  /** Сообщения одного станка обрабатываются строго по порядку. */
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly db: PrismaService) {}

  onModuleInit() {
    if (this.source === "kafka") void this.startKafka();
    else if (this.source === "mqtt") this.startMqtt();
  }

  /** Очередь: сообщения обрабатываются строго по порядку, ошибка одного не останавливает остальные. */
  private enqueue(topic: string, payload: string, receivedAt: number) {
    this.queue = this.queue
      .then(() => this.handle(topic, payload, receivedAt))
      .catch((e) => this.log.warn(`сообщение ${topic} не обработано: ${(e as Error).message}`));
    return this.queue;
  }

  /** Kafka: топик tpa.events, значение — { mqtt_topic, payload, received_at } от сервиса bridge/. */
  private async startKafka() {
    const brokers = (process.env.KAFKA_BROKERS ?? "127.0.0.1:9092").split(",");
    const kafka = new Kafka({ clientId: "oee-api", brokers, logLevel: logLevel.WARN, retry: { retries: 1000 } });
    this.consumer = kafka.consumer({ groupId: process.env.KAFKA_GROUP ?? "oee-api" });
    for (;;) {
      try {
        await this.consumer.connect();
        await this.consumer.subscribe({ topic: KAFKA_TOPIC, fromBeginning: false });
        await this.consumer.run({
          eachMessage: async ({ message }) => {
            const v = JSON.parse(message.value?.toString("utf8") ?? "{}");
            await this.enqueue(String(v.mqtt_topic), String(v.payload ?? ""), Number(v.received_at) || Date.now());
          },
        });
        this.log.log(`Kafka: читаю ${KAFKA_TOPIC} из ${brokers.join(",")}`);
        return;
      } catch (e) {
        this.log.warn(`Kafka недоступна (${(e as Error).message}), повтор через 5 с`);
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }

  /** MQTT напрямую (без Kafka). */
  private startMqtt() {
    const url = process.env.MQTT_URL ?? "mqtt://127.0.0.1:1883";
    this.client = connect(url, {
      reconnectPeriod: 3000,
      connectTimeout: 5000,
      username: process.env.MQTT_USER || undefined,
      password: process.env.MQTT_PASS || undefined,
    });
    this.client.on("connect", () => {
      this.log.log(`MQTT: подключено к ${url}`);
      this.client!.subscribe(["tpa/+/status", "tpa/+/events"], { qos: 1 });
    });
    this.client.on("error", (e) => this.log.warn(`MQTT: ${e.message}`));
    this.client.on("message", (topic, payload) => void this.enqueue(topic, payload.toString("utf8"), Date.now()));
  }

  async onApplicationShutdown() {
    await this.client?.endAsync();
    await this.consumer?.disconnect();
  }

  /** Текущий сеанс станка — для онлайн-экрана. */
  device(machineId: string) {
    const s = this.sessions.get(machineId);
    return s ? { run_id: s.runId, machine_id: s.machineId, online: s.online } : null;
  }

  /** Все станки, которые подключались после старта API. */
  devices() {
    return [...this.sessions.values()].map((s) => ({ run_id: s.runId, machine_id: s.machineId, online: s.online }));
  }

  // ------------------------------------------------------------ разбор сообщений
  /**
   * Одно сообщение станка. receivedAt — когда сообщение принял брокер/мост: время события,
   * даже если оно дошло до API с задержкой через Kafka.
   */
  async handle(topic: string, payload: string, receivedAt = Date.now()) {
    const [, machineId, kind] = topic.split("/");
    if (!machineId) return;
    if (kind === "status") {
      if (payload === "online") await this.online(machineId, receivedAt);
      else if (payload === "offline") await this.offline(machineId, receivedAt);
      return;
    }
    if (kind !== "events") return;
    let msg: {
      type?: string;
      state?: string;
      text?: string;
      cycle_no?: number;
      duration_s?: number;
      produced?: number;
      rejected?: number;
      params?: unknown;
      ideal_cycle_s?: number;
      cavities?: number;
      norms?: unknown;
    };
    try {
      msg = JSON.parse(payload);
    } catch {
      this.log.warn(`не JSON в ${topic}: ${payload.slice(0, 100)}`);
      return;
    }
    // hello: плата сообщает свою норму цикла и число гнёзд — по ним считается производительность
    const hello =
      msg.type === "hello" && Number(msg.ideal_cycle_s) > 0
        ? {
            idealCycleS: Number(msg.ideal_cycle_s),
            cavities: Math.max(1, Number(msg.cavities ?? 1)),
            norms: numericParams(msg.norms),
          }
        : undefined;
    // если сеанс открывает цикл, станок работал уже весь этот цикл — сеанс начинается с его начала
    const since = msg.type === "cycle" ? receivedAt - Number(msg.duration_s ?? 0) * 1000 : receivedAt;
    const s = await this.session(machineId, hello, since);
    if (!s.online) await this.online(machineId, receivedAt); // событие пришло — значит станок на связи
    const now = receivedAt;
    if (msg.type === "state" && (msg.state === "RUN" || msg.state === "STOP")) {
      if (s.openState?.state === msg.state) return; // повтор того же состояния (переподключение)
      await this.setState(s, msg.state, now);
    } else if (msg.type === "cycle") {
      // цикл пришёл, а состояние неизвестно (API перезапускался, плата не переподключалась):
      // станок явно работает — с начала этого цикла
      if (!s.openState || s.openState.state === "NO_SIGNAL") {
        await this.setState(s, "RUN", now - Number(msg.duration_s ?? 0) * 1000);
      }
      s.cycleNo += 1;
      const produced = Number(msg.produced ?? 1);
      const rejected = Number(msg.rejected);
      const params = numericParams(msg.params);
      await this.save(s, [
        {
          type: "cycle",
          time: toIso(now, s.tz),
          cycle_no: s.cycleNo,
          duration_s: Number(msg.duration_s ?? 0),
          produced,
          // брак цикла не может быть больше выпуска цикла
          ...(Number.isFinite(rejected) ? { rejected: Math.min(Math.max(0, Math.trunc(rejected)), produced) } : {}),
          ...(params ? { params } : {}),
        },
      ]);
    } else if (msg.type === "message" && msg.text) {
      await this.save(s, [
        { type: "message", time: toIso(now, s.tz), record_id: this.nextId(s, "A"), text: String(msg.text) },
      ]);
    }
  }

  /**
   * Станок на связи: закрываем «нет связи», если он был потерян.
   * Сеанс здесь не создаётся: его открывает первое событие платы (hello с нормой цикла).
   */
  private async online(machineId: string, at: number) {
    const s = this.sessions.get(machineId);
    if (!s || s.online) return;
    s.online = true;
    if (s.openState?.state === "NO_SIGNAL") await this.closeState(s, at);
    this.log.log(`станок ${machineId} на связи (сеанс ${s.runId})`);
  }

  /** Станок пропал (LWT): текущее состояние закрывается, начинается «нет связи». */
  private async offline(machineId: string, at: number) {
    const s = this.sessions.get(machineId);
    if (!s || !s.online) return;
    s.online = false;
    await this.setState(s, "NO_SIGNAL", at);
    this.log.warn(`станок ${machineId} потерял связь`);
  }

  // ------------------------------------------------------------ сеанс и события
  /**
   * Сеанс станка; при первом событии — новый. Изделие и план — из последней смены этого станка в данных,
   * норма цикла и гнёзда — из hello платы, если она их прислала.
   */
  private async session(
    machineId: string,
    hello?: { idealCycleS: number; cavities: number; norms?: Record<string, number> },
    since = Date.now(),
  ): Promise<Session> {
    const existing = this.sessions.get(machineId);
    if (existing) return existing;
    const template = await this.db.shift.findFirst({ where: { machineId }, orderBy: { start: "desc" } });
    const tz = template?.tzOffsetMin ?? 300;
    const idealCycleS = hello?.idealCycleS ?? template?.idealCycleS ?? 30;
    const cavities = hello?.cavities ?? template?.activeCavities ?? 1;
    // план годных: та же доля от теоретического максимума, что в последней смене станка (у S01 — 1500 из 1800)
    const share = template
      ? template.targetGood / (template.plannedSeconds / (template.idealCycleS / template.activeCavities))
      : 0.83;
    const targetGood = Math.round(((SHIFT_MS / 1000) * cavities * share) / idealCycleS);
    const now = since;
    const stamp = toIso(now, tz).slice(0, 19).replace(/[-:T]/g, "");
    const s: Session = {
      runId: `ESP-${machineId}-${stamp}`,
      machineId,
      tz,
      online: false,
      openState: null,
      seq: 0,
      cycleNo: 0,
    };
    this.sessions.set(machineId, s);
    // «смена» живого сеанса: 8 часов от подключения, параметры изделия — как у станка в данных
    await this.save(s, [
      {
        type: "shift_start",
        time: toIso(now, tz),
        product: template?.product ?? "Изделие",
        start: toIso(now, tz),
        end: toIso(now + SHIFT_MS, tz),
        planned_seconds: SHIFT_MS / 1000,
        ideal_cycle_s: idealCycleS,
        active_cavities: cavities,
        target_good: targetGood,
        breaks: [],
        ...(hello?.norms ? { process_norms: hello.norms } : {}),
      },
    ]);
    this.log.log(`станок: новый сеанс ${s.runId}`);
    return s;
  }

  private nextId(s: Session, prefix: string) {
    s.seq += 1;
    return `${s.machineId}-${prefix}${s.seq}`;
  }

  private async closeState(s: Session, now: number) {
    if (!s.openState) return;
    await this.save(s, [
      { type: "state_end", time: toIso(now, s.tz), record_id: s.openState.recordId, state: s.openState.state },
    ]);
    s.openState = null;
  }

  /** Смена состояния: закрыть текущее и открыть новое (интервалы [start, end) без зазоров). */
  private async setState(s: Session, state: string, now: number) {
    await this.closeState(s, now);
    const recordId = this.nextId(s, state === "STOP" ? "D" : state === "RUN" ? "R" : "NS");
    s.openState = { recordId, state };
    await this.save(s, [{ type: "state_start", time: toIso(now, s.tz), record_id: recordId, state }]);
  }

  private async save(s: Session, events: LiveEvent[]) {
    await this.db.liveEvent.createMany({
      data: events.map((ev) => {
        const full = { ...ev, machine_id: s.machineId, shift_id: s.runId };
        return {
          runId: s.runId,
          machineId: s.machineId,
          shiftId: s.runId,
          type: ev.type,
          time: ev.time,
          payload: full,
        };
      }),
    });
  }
}
