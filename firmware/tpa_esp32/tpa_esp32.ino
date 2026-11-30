/*
 * AniloP · контроллер ТПА на ESP32-S3 — «живой станок»
 *
 * Плата изображает контроллер термопластавтомата и сама проживает смену, как настоящий станок:
 *   - цикл литья с естественным разбросом (норма CYCLE_S) и серии медленных циклов
 *     (перегрев формы — охлаждение дольше, цикл на треть длиннее);
 *   - параметры процесса на каждом цикле: температура расплава и формы, давление впрыска, подушка;
 *   - автоотбраковка: брак по каждому циклу, его вероятность зависит от параметров процесса
 *     (холодная форма после остановки, недолив при падении давления, облой при перегреве);
 *   - остановки по сценариям с сообщением контроллера. Перед поломкой параметры заранее уходят от нормы
 *     (давление падает, температура растёт) — по ним видно, что станок скоро встанет:
 *       падение давления в контуре   → поломка
 *       перегрев зоны цилиндра       → поломка
 *       нижний уровень в бункере     → ожидание сырья (перед ним — предупреждение о низком уровне)
 *       режим настройки              → переналадка
 *       автоматический цикл прерван  → причину уточняет мастер
 *
 * Кнопка BOOT (GPIO0): короткое нажатие — пуск / остановка (во время остановки — пуск после ремонта),
 * долгое (больше 1 с) — замедление вручную.
 * Встроенный RGB-светодиод: зелёный — работа, жёлтый — медленно, оранжевый — параметры уходят от нормы,
 * красный — остановка; мигает синим — Wi-Fi, жёлтым — брокер.
 *
 * Связь: если плату выключить или она потеряет сеть, брокер сам публикует её «последнюю волю»
 * (LWT: tpa/<станок>/status = offline), и система фиксирует потерю связи (NO_SIGNAL).
 *
 * Топики:
 *   tpa/<MACHINE_ID>/status  online | offline   (retained, LWT)
 *   tpa/<MACHINE_ID>/events  {"type":"hello","ideal_cycle_s":30,"cavities":2,"norms":{...}}
 *                            {"type":"state","state":"RUN"|"STOP"}
 *                            {"type":"cycle","cycle_no":1,"duration_s":30.1,"produced":2,"rejected":0,
 *                             "params":{"melt_c":230.4,"mold_c":45.1,"inj_bar":1148,"cushion_mm":6.02}}
 *                            {"type":"message","text":"Зафиксировано падение давления в контуре"}
 * Время событий ставит сервер при приёме: у платы нет часов реального времени.
 *
 * Сборка и прошивка — см. firmware/README.md.
 */
#include <PubSubClient.h>
#include <WiFi.h>

#include "config.h"

#ifndef MQTT_USER  // старый config.h без логина брокера
#define MQTT_USER ""
#define MQTT_PASS ""
#endif

// ---------- настройки симуляции; можно переопределить в config.h
#ifndef AUTO_INCIDENTS
#define AUTO_INCIDENTS 1  // 1 — станок сам останавливается по сценариям, 0 — только кнопка
#endif
#ifndef INCIDENT_MIN_CYCLES
#define INCIDENT_MIN_CYCLES 25  // между остановками, циклов
#endif
#ifndef INCIDENT_MAX_CYCLES
#define INCIDENT_MAX_CYCLES 60
#endif
#ifndef STOP_MIN_CYCLES
#define STOP_MIN_CYCLES 4  // длительность остановки, в нормах цикла
#endif
#ifndef STOP_MAX_CYCLES
#define STOP_MAX_CYCLES 12
#endif

// ------------------------------------------------------------------ пины
const int BUTTON_PIN = 0;  // кнопка BOOT на плате, активный уровень — LOW
#ifndef RGB_BUILTIN
#define RGB_BUILTIN 48  // встроенный WS2812 на ESP32-S3-DevKitC-1
#endif

// ------------------------------------------------------------------ нормы процесса (изделие «Корпус», ПП)
const float MELT_NORM = 230.0f;     // температура расплава, °C
const float MOLD_NORM = 45.0f;      // температура формы, °C
const float INJ_NORM = 1150.0f;     // давление впрыска, бар
const float CUSHION_NORM = 6.0f;    // подушка (остаток расплава перед шнеком), мм
const float BASE_SCRAP = 0.015f;    // брак при нормальном процессе: 1,5 %

// ------------------------------------------------------------------ состояние
WiFiClient net;
PubSubClient mqtt(net);

const String TOPIC_STATUS = String("tpa/") + MACHINE_ID + "/status";
const String TOPIC_EVENTS = String("tpa/") + MACHINE_ID + "/events";

bool running = true;               // станок работает (RUN) или стоит (STOP)
bool slowManual = false;           // замедление вручную (долгое нажатие)
unsigned long cycleStartedMs = 0;  // начало текущего цикла
unsigned long cycleMs = 0;         // длительность текущего цикла, мс
unsigned long cycleNo = 0;         // номер цикла с момента включения платы

float moldC = MOLD_NORM;  // форма остывает при остановке и прогревается после пуска

// сценарии остановок
enum Incident { NONE, PRESSURE, OVERHEAT, HOPPER, CHANGEOVER, INTERRUPTED };
Incident pending = NONE;           // что назревает
int precursorTotal = 0;            // сколько циклов параметры уходят от нормы перед остановкой
int precursorLeft = 0;
long cyclesToIncident = 0;         // циклов до начала следующего сценария
bool autoStopped = false;          // остановка по сценарию (а не кнопкой)
unsigned long stopUntilMs = 0;     // когда станок сам запустится после остановки
int slowLeft = 0;                  // циклов осталось в серии медленных циклов
long cyclesToSlow = 0;             // циклов до следующей серии

// ------------------------------------------------------------------ случайности
/** Нормальный шум с отклонением sd: сумма трёх равномерных на [-1, 1] имеет дисперсию 1. */
float noise(float sd) {
  float s = 0;
  for (int i = 0; i < 3; i++) s += random(-1000, 1001) / 1000.0f;
  return s * sd;
}

long between(long a, long b) { return random(a, b + 1); }

bool slowActive() { return slowManual || slowLeft > 0; }

/** Доля пути к остановке: 0 — параметры в норме, 1 — сейчас станок встанет. */
float drift() { return (pending != NONE && precursorTotal > 0) ? 1.0f - (float)precursorLeft / precursorTotal : 0.0f; }

// ------------------------------------------------------------------ светодиод
void led(uint8_t r, uint8_t g, uint8_t b) { rgbLedWrite(RGB_BUILTIN, r, g, b); }

/** Цвет по состоянию станка. */
void showState() {
  if (!running)
    led(60, 0, 0);
  else if (drift() > 0.3f)
    led(70, 20, 0);  // параметры уходят от нормы
  else if (slowActive())
    led(50, 35, 0);
  else
    led(0, 40, 0);
}

/** Мигание во время подключения: true/false чередуются каждые 250 мс. */
bool blinkPhase() { return (millis() / 250) % 2 == 0; }

// ------------------------------------------------------------------ MQTT
void publishEvent(const String& json) {
  if (!mqtt.publish(TOPIC_EVENTS.c_str(), json.c_str())) Serial.println("MQTT: не отправлено (буфер или связь)");
  Serial.println("-> " + json);
}

void publishState() {
  publishEvent(String("{\"type\":\"state\",\"state\":\"") + (running ? "RUN" : "STOP") + "\"}");
}

void publishMessage(const char* text) { publishEvent(String("{\"type\":\"message\",\"text\":\"") + text + "\"}"); }

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.printf("Wi-Fi: подключаюсь к %s\n", WIFI_SSID);
  // причина каждого разрыва: 15 / 204 — неверный пароль, 2 / 202 — роутер отклоняет вход, 201 — сеть не найдена
  static bool hooked = false;
  if (!hooked) {
    hooked = true;
    WiFi.onEvent(
        [](WiFiEvent_t, WiFiEventInfo_t info) {
          int r = info.wifi_sta_disconnected.reason;
          const char* hint = (r == 15 || r == 204)  ? " — неверный пароль"
                             : (r == 2 || r == 202) ? " — роутер отклоняет вход (WPA3, фильтр MAC или пароль)"
                             : (r == 201)           ? " — сеть не найдена"
                                                    : "";
          Serial.printf("Wi-Fi: разрыв, код %d%s\n", r, hint);
        },
        ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  }
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long started = millis(), lastLog = 0, lastScan = 0;
  while (WiFi.status() != WL_CONNECTED) {
    blinkPhase() ? led(0, 0, 60) : led(0, 0, 0);
    delay(50);
    // диагностика для монитора порта: статус раз в 3 с, список сетей раз в 15 с
    if (millis() - lastLog > 3000) {
      lastLog = millis();
      Serial.printf("Wi-Fi: жду «%s», статус %d, прошло %lu с\n", WIFI_SSID, WiFi.status(), (millis() - started) / 1000);
    }
    if (millis() - started > 4000 && millis() - lastScan > 30000) {
      lastScan = millis();
      WiFi.disconnect();  // во время попытки подключения сканирование не работает
      delay(100);
      int n = WiFi.scanNetworks();
      Serial.printf("Wi-Fi: плата видит %d сетей (только 2,4 ГГц):\n", n);
      for (int i = 0; i < n; i++) Serial.printf("  %s  (%d dBm)\n", WiFi.SSID(i).c_str(), WiFi.RSSI(i));
      WiFi.scanDelete();
      WiFi.begin(WIFI_SSID, WIFI_PASS);  // после сканирования — снова подключаемся
    }
  }
  Serial.print("Wi-Fi: IP ");
  Serial.println(WiFi.localIP());
}

/** Длительность следующего цикла: норма с разбросом ±0,5 %, в серии медленных — на треть дольше. */
unsigned long nextCycleMs() {
  float s = CYCLE_S * (slowActive() ? 4.0f / 3.0f : 1.0f) * (1.0f + noise(0.005f));
  return (unsigned long)(s * 1000.0f);
}

void startCycle() {
  cycleStartedMs = millis();
  cycleMs = nextCycleMs();
}

void connectMqtt() {
  while (!mqtt.connected()) {
    connectWifi();
    String clientId = String("esp32-") + MACHINE_ID + "-" + String((uint32_t)ESP.getEfuseMac(), HEX);
    Serial.printf("MQTT: подключаюсь к %s:%d\n", MQTT_HOST, MQTT_PORT);
    // последняя воля: если плата пропадёт, брокер сам опубликует offline
    // логин брокера, если задан (на сервере в интернете брокер пускает только по паролю)
    const char* user = strlen(MQTT_USER) ? MQTT_USER : nullptr;
    const char* pass = strlen(MQTT_PASS) ? MQTT_PASS : nullptr;
    if (mqtt.connect(clientId.c_str(), user, pass, TOPIC_STATUS.c_str(), 1, true, "offline")) {
      // первым — норма цикла, гнёзда и нормы процесса: по ним сервер считает производительность и отклонения;
      // reset — причина последнего сброса платы (esp_reset_reason: 1 — питание, 4 — сбой, 6 — сторожевой таймер,
      // 9 — просадка питания, 11 — сброс по USB), для диагностики
      publishEvent(String("{\"type\":\"hello\",\"ideal_cycle_s\":") + CYCLE_S + ",\"cavities\":" + CAVITIES +
                   ",\"reset\":" + (int)esp_reset_reason() + ",\"norms\":{\"melt_c\":" + String(MELT_NORM, 0) +
                   ",\"mold_c\":" + String(MOLD_NORM, 0) + ",\"inj_bar\":" + String(INJ_NORM, 0) +
                   ",\"cushion_mm\":" + String(CUSHION_NORM, 1) + "}}");
      mqtt.publish(TOPIC_STATUS.c_str(), "online", true);
      Serial.println("MQTT: подключено");
      publishState();  // сервер сразу узнаёт, работает станок или стоит
      startCycle();
      showState();
    } else {
      // 4 / 5 — неверный логин или пароль брокера, -2 — брокер недоступен (адрес, брандмауэр)
      Serial.printf("MQTT: ошибка %d, повтор через 2 с\n", mqtt.state());
      for (int i = 0; i < 40; i++) {  // 2 с мигаем жёлтым
        blinkPhase() ? led(50, 30, 0) : led(0, 0, 0);
        delay(50);
      }
    }
  }
}

// ------------------------------------------------------------------ кнопка
/** Нажатие кнопки BOOT с подавлением дребезга: 0 — нет, 1 — короткое, 2 — долгое (больше 1 с). */
int buttonPress() {
  static bool down = false;
  static unsigned long pressedMs = 0;
  bool pressed = digitalRead(BUTTON_PIN) == LOW;
  if (pressed && !down) {
    down = true;
    pressedMs = millis();
  } else if (!pressed && down) {
    down = false;
    unsigned long held = millis() - pressedMs;
    if (held > 1000) return 2;
    if (held > 30) return 1;
  }
  return 0;
}

// ------------------------------------------------------------------ сценарии остановок
void scheduleIncident() { cyclesToIncident = between(INCIDENT_MIN_CYCLES, INCIDENT_MAX_CYCLES); }

/** Начинает назревать следующая остановка: выбор сценария и сколько циклов параметры будут уходить от нормы. */
void beginIncident() {
  long r = random(0, 100);
  if (r < 30) {
    pending = PRESSURE;  // течь в гидросистеме: давление и подушка падают, растёт недолив
    precursorTotal = 6;
  } else if (r < 45) {
    pending = OVERHEAT;  // отказ регулятора зоны: температура расплава растёт, облой
    precursorTotal = 5;
  } else if (r < 70) {
    pending = HOPPER;  // материал кончается: питание шнека хуже, подушка падает
    precursorTotal = 3;
    publishMessage("Низкий уровень материала в загрузчике");  // предупреждение до остановки
  } else if (r < 85) {
    pending = CHANGEOVER;  // плановая переналадка: без предвестников
    precursorTotal = 0;
  } else {
    pending = INTERRUPTED;  // причина не названа — уточняет мастер
    precursorTotal = 0;
  }
  precursorLeft = precursorTotal;
  Serial.printf("Сценарий: %d, предвестников %d циклов\n", (int)pending, precursorTotal);
}

/** Станок встаёт по сценарию: состояние STOP, затем сообщение контроллера (оно попадает в интервал остановки). */
void stopByIncident() {
  static const char* TEXT[] = {"", "Зафиксировано падение давления в контуре", "Аварийный останов: перегрев зоны 3",
                               "Нижний уровень в бункере", "Выбран режим настройки", "Автоматический цикл прерван"};
  long cycles = between(STOP_MIN_CYCLES, STOP_MAX_CYCLES);
  if (pending == CHANGEOVER) cycles = cycles * 3 / 2;  // смена формы дольше
  running = false;
  autoStopped = true;
  stopUntilMs = millis() + (unsigned long)cycles * CYCLE_S * 1000UL;
  publishState();
  publishMessage(TEXT[pending]);
  pending = NONE;
  precursorTotal = precursorLeft = 0;
  showState();
}

/** Пуск после остановки: форма успела остыть — первые циклы дают пусковой брак, пока она прогревается. */
void startRunning() {
  running = true;
  autoStopped = false;
  moldC = MOLD_NORM - 12.0f;
  scheduleIncident();
  publishState();
  startCycle();
  showState();
}

void toggleRun() {
  if (running) {
    running = false;
    autoStopped = false;
    publishState();
    publishMessage("Цикл остановлен с панели");  // сообщение контроллера, как в журнале реального ТПА
    showState();
  } else {
    startRunning();  // пуск кнопкой, в том числе досрочно после остановки по сценарию
  }
}

void toggleSlow() {
  slowManual = !slowManual;
  Serial.println(slowManual ? "Замедление вручную: цикл на треть длиннее нормы" : "Замедление выключено");
  showState();
}

// ------------------------------------------------------------------ цикл литья
/** Завершённый цикл: параметры процесса, брак по вероятности от параметров, затем сценарии на следующий цикл. */
void finishCycle() {
  float duration = (millis() - cycleStartedMs) / 1000.0f;
  cycleNo++;
  float d = drift();

  // форма: стремится к норме (в серии медленных — перегрета, охлаждение дольше)
  float moldTarget = MOLD_NORM + (slowActive() ? 9.0f : 0.0f);
  moldC += (moldTarget - moldC) * 0.25f;
  float mold = moldC + noise(0.3f);
  float melt = MELT_NORM + noise(1.2f);
  float inj = INJ_NORM + noise(12.0f);
  float cushion = CUSHION_NORM + noise(0.15f);
  if (pending == PRESSURE) {
    inj -= 140.0f * d;
    cushion -= 2.0f * d;
  } else if (pending == OVERHEAT) {
    melt += 16.0f * d;
  } else if (pending == HOPPER) {
    cushion -= 2.5f * d;
    inj -= 40.0f * d;
  }

  // вероятность брака на деталь: базовая + вклад каждого отклонения
  float p = BASE_SCRAP;
  if (mold < MOLD_NORM - 5.0f) p += 0.30f;         // холодная форма: недолив, плохой глянец
  if (inj < INJ_NORM - 60.0f) p += 0.35f;          // недолив
  if (cushion < CUSHION_NORM - 1.2f) p += 0.25f;   // утяжины
  if (melt > MELT_NORM + 8.0f) p += 0.25f;         // облой, подгар
  if (p > 0.9f) p = 0.9f;
  int rejected = 0;
  for (int i = 0; i < CAVITIES; i++)
    if (random(0, 10000) < (long)(p * 10000)) rejected++;

  publishEvent(String("{\"type\":\"cycle\",\"cycle_no\":") + cycleNo + ",\"duration_s\":" + String(duration, 1) +
               ",\"produced\":" + CAVITIES + ",\"rejected\":" + rejected + ",\"params\":{\"melt_c\":" +
               String(melt, 1) + ",\"mold_c\":" + String(mold, 1) + ",\"inj_bar\":" + String(inj, 0) +
               ",\"cushion_mm\":" + String(cushion, 2) + "}}");
  led(0, 120, 0);  // короткая вспышка на каждый цикл
  delay(60);

  // серии медленных циклов
  if (slowLeft > 0) slowLeft--;
  if (--cyclesToSlow <= 0) {
    slowLeft = between(5, 10);
    cyclesToSlow = between(30, 70);
  }

  // сценарии остановок
  if (AUTO_INCIDENTS) {
    if (pending != NONE) {
      if (precursorLeft > 0) precursorLeft--;
      if (precursorLeft == 0) {
        stopByIncident();
        return;
      }
    } else if (--cyclesToIncident <= 0) {
      beginIncident();
      if (precursorTotal == 0) {
        stopByIncident();
        return;
      }
    }
  }
  startCycle();
  showState();
}

// ------------------------------------------------------------------ основной цикл
void setup() {
  Serial.begin(115200);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  led(0, 0, 0);
  // randomSeed() не вызываем: он переключает random() на программный генератор,
  // а без него каждый вызов берёт аппаратный esp_random() — сценарии не повторяются после перезагрузки
  scheduleIncident();
  cyclesToSlow = between(20, 50);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setBufferSize(512);  // цикл с параметрами процесса длиннее стандартных 256 байт
  mqtt.setKeepAlive(5);     // брокер заметит пропажу платы примерно за 7 с
  connectMqtt();
}

void loop() {
  if (!mqtt.connected()) connectMqtt();
  mqtt.loop();

  int press = buttonPress();
  if (press == 1) toggleRun();
  if (press == 2) toggleSlow();

  // остановка по сценарию закончилась — ремонт или подвоз сырья выполнены, станок запускается
  if (!running && autoStopped && (long)(millis() - stopUntilMs) >= 0) startRunning();

  if (running && millis() - cycleStartedMs >= cycleMs) finishCycle();
}
