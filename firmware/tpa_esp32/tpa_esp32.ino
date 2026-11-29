/*
 * AniloP · контроллер ТПА на ESP32-S3
 *
 * Плата изображает контроллер термопластавтомата и шлёт события в OEE-систему по MQTT:
 *   - кнопка BOOT (GPIO0): короткое нажатие — пуск / остановка станка,
 *     долгое (больше 1 с) — замедление: цикл на треть длиннее нормы (для показа потерь скорости);
 *   - встроенный RGB-светодиод — состояние:
 *       зелёный — работа, жёлтый — работа с замедлением, красный — остановка,
 *       мигает синим — подключение к Wi-Fi, мигает жёлтым — подключение к брокеру;
 *   - во время работы каждые CYCLE_S секунд — завершённый цикл литья (CAVITIES деталей);
 *   - при остановке — сообщение контроллера «Цикл остановлен с панели».
 *
 * Связь: если плату выключить или она потеряет сеть, брокер сам публикует её «последнюю волю»
 * (LWT: tpa/<станок>/status = offline), и система фиксирует потерю связи (NO_SIGNAL).
 *
 * Топики:
 *   tpa/<MACHINE_ID>/status  online | offline   (retained, LWT)
 *   tpa/<MACHINE_ID>/events  {"type":"hello",...} | {"type":"state","state":"RUN"} | {"type":"cycle",...} |
 *                            {"type":"message",...}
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

// ------------------------------------------------------------------ пины
const int BUTTON_PIN = 0;  // кнопка BOOT на плате, активный уровень — LOW
#ifndef RGB_BUILTIN
#define RGB_BUILTIN 48  // встроенный WS2812 на ESP32-S3-DevKitC-1
#endif

// ------------------------------------------------------------------ состояние
WiFiClient net;
PubSubClient mqtt(net);

const String TOPIC_STATUS = String("tpa/") + MACHINE_ID + "/status";
const String TOPIC_EVENTS = String("tpa/") + MACHINE_ID + "/events";

bool running = true;               // станок работает (RUN) или стоит (STOP)
bool slow = false;                 // замедление: цикл длиннее нормы
unsigned long cycleStartedMs = 0;  // начало текущего цикла
unsigned long cycleNo = 0;         // номер цикла с момента включения платы

// ------------------------------------------------------------------ светодиод
void led(uint8_t r, uint8_t g, uint8_t b) { rgbLedWrite(RGB_BUILTIN, r, g, b); }

/** Цвет по состоянию станка: зелёный — работа, красный — остановка. */
void showState() {
  if (!running)
    led(60, 0, 0);
  else if (slow)
    led(50, 35, 0);
  else
    led(0, 40, 0);
}

/** Мигание во время подключения: true/false чередуются каждые 250 мс. */
bool blinkPhase() { return (millis() / 250) % 2 == 0; }

// ------------------------------------------------------------------ MQTT
void publishEvent(const String& json) {
  mqtt.publish(TOPIC_EVENTS.c_str(), json.c_str());
  Serial.println("-> " + json);
}

void publishState() {
  publishEvent(String("{\"type\":\"state\",\"state\":\"") + (running ? "RUN" : "STOP") + "\"}");
}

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
      // первым — норма цикла и гнёзда: по ним сервер считает производительность
      publishEvent(String("{\"type\":\"hello\",\"ideal_cycle_s\":") + CYCLE_S + ",\"cavities\":" + CAVITIES + "}");
      mqtt.publish(TOPIC_STATUS.c_str(), "online", true);
      Serial.println("MQTT: подключено");
      publishState();  // сервер сразу узнаёт, работает станок или стоит
      cycleStartedMs = millis();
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

/** Долгое нажатие: включить или выключить замедление цикла. */
void toggleSlow() {
  slow = !slow;
  Serial.println(slow ? "Замедление: цикл на треть длиннее нормы" : "Замедление выключено");
  showState();
}

void toggleRun() {
  running = !running;
  publishState();
  if (!running) {
    // сообщение контроллера, как в журнале реального ТПА
    publishEvent("{\"type\":\"message\",\"text\":\"Цикл остановлен с панели\"}");
  } else {
    cycleStartedMs = millis();  // после пуска цикл начинается заново
  }
  showState();
}

// ------------------------------------------------------------------ основной цикл
void setup() {
  Serial.begin(115200);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  led(0, 0, 0);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setKeepAlive(5);  // брокер заметит пропажу платы примерно за 7 с
  connectMqtt();
}

void loop() {
  if (!mqtt.connected()) connectMqtt();
  mqtt.loop();

  int press = buttonPress();
  if (press == 1) toggleRun();
  if (press == 2) toggleSlow();

  // во время работы — завершённый цикл литья
  unsigned long cycleMs = (unsigned long)CYCLE_S * 1000UL * (slow ? 4 : 3) / 3;  // замедление: ×4/3
  if (running && millis() - cycleStartedMs >= cycleMs) {
    float duration = (millis() - cycleStartedMs) / 1000.0f;
    cycleStartedMs = millis();
    cycleNo++;
    publishEvent(String("{\"type\":\"cycle\",\"cycle_no\":") + cycleNo + ",\"duration_s\":" + String(duration, 1) +
                 ",\"produced\":" + CAVITIES + "}");
    led(0, 120, 0);  // короткая вспышка на каждый цикл
    delay(60);
    showState();
  }
}
