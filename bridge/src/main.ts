/**
 * Мост MQTT → Kafka для станков.
 *
 * Подписывается на сообщения всех станков в Mosquitto и пересылает их в Kafka:
 *   tpa/<станок>/status, tpa/<станок>/events  →  топик tpa.events
 *
 * Ключ сообщения Kafka = станок: все события одного станка попадают в одну партицию и читаются
 * строго по порядку, а разные станки обрабатываются параллельно — так подключается весь парк цеха.
 * Значение: { mqtt_topic, payload, received_at } — received_at ставится здесь, в момент приёма,
 * поэтому время события не зависит от задержки в очереди.
 *
 * Kafka хранит поток: его читает OEE-API (consumer group oee-api), а другие системы
 * (1С:ERP, аналитика, архив) могут подключиться своей группой и прочитать те же события.
 */
import { Kafka, logLevel, Partitioners, Producer } from "kafkajs";
import { connect } from "mqtt";

const MQTT_URL = process.env.MQTT_URL ?? "mqtt://127.0.0.1:1883";
const KAFKA_BROKERS = (process.env.KAFKA_BROKERS ?? "127.0.0.1:9092").split(",");
const TOPIC = process.env.KAFKA_TOPIC ?? "tpa.events";
const PARTITIONS = Number(process.env.KAFKA_PARTITIONS ?? 6);

const log = (...args: unknown[]) => console.log(new Date().toISOString(), "bridge", ...args);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Чистая функция: сообщение MQTT → запись Kafka или null, если топик не наш. */
export function toKafka(mqttTopic: string, payload: Buffer, receivedAt: number) {
  const [root, machine, kind] = mqttTopic.split("/");
  if (root !== "tpa" || !machine || (kind !== "status" && kind !== "events")) return null;
  return {
    key: machine,
    value: JSON.stringify({ mqtt_topic: mqttTopic, payload: payload.toString("utf8"), received_at: receivedAt }),
  };
}

/** Подключение к Kafka с ожиданием: брокер может стартовать позже моста. */
async function kafkaProducer(): Promise<Producer> {
  const kafka = new Kafka({ clientId: "tpa-bridge", brokers: KAFKA_BROKERS, logLevel: logLevel.WARN });
  for (;;) {
    try {
      const admin = kafka.admin();
      await admin.connect();
      // топик с несколькими партициями: станки распределяются по ним по ключу
      const created = await admin.createTopics({ topics: [{ topic: TOPIC, numPartitions: PARTITIONS }] });
      if (created) log(`создан топик ${TOPIC}, партиций: ${PARTITIONS}`);
      await admin.disconnect();
      const producer = kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner, idempotent: true });
      await producer.connect();
      log(`Kafka: ${KAFKA_BROKERS.join(",")} → ${TOPIC}`);
      return producer;
    } catch (e) {
      log(`жду Kafka (${(e as Error).message})`);
      await sleep(3000);
    }
  }
}

async function main() {
  const producer = await kafkaProducer();
  const stats = { in: 0, out: 0, err: 0 };

  const mqtt = connect(MQTT_URL, {
    clientId: "tpa-kafka-bridge",
    reconnectPeriod: 2000,
    // логин брокера (на сервере в интернете вход только по паролю)
    username: process.env.MQTT_USER || undefined,
    password: process.env.MQTT_PASS || undefined,
  });
  mqtt.on("connect", () => {
    mqtt.subscribe(["tpa/+/status", "tpa/+/events"], { qos: 1 });
    log(`MQTT: ${MQTT_URL}, подписка tpa/+/{status,events}`);
  });
  mqtt.on("error", (e) => log(`MQTT: ${e.message}`));

  // порядок сохраняется: следующая запись уходит в Kafka после подтверждения предыдущей
  let chain = Promise.resolve();
  mqtt.on("message", (topic, payload) => {
    stats.in += 1;
    const record = toKafka(topic, payload, Date.now());
    if (!record) return;
    chain = chain
      .then(() => producer.send({ topic: TOPIC, acks: -1, messages: [record] }))
      .then(() => void (stats.out += 1))
      .catch((e) => {
        stats.err += 1;
        log(`Kafka: не отправлено ${topic}: ${(e as Error).message}`);
      });
  });

  setInterval(() => log(`переслано: принято=${stats.in} отправлено=${stats.out} ошибок=${stats.err}`), 60_000).unref();

  const stop = async () => {
    log("остановка");
    await mqtt.endAsync();
    await chain;
    await producer.disconnect();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

if (require.main === module) void main();
