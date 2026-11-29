# Плата ESP32-S3 — контроллер ТПА

Плата изображает контроллер термопластавтомата и шлёт события в OEE-систему по MQTT.
Проводов не нужно: используются кнопка **BOOT** и встроенный RGB-светодиод платы ESP32-S3-DevKitC-1.

| Что | Как |
|---|---|
| Пуск / остановка станка | кнопка **BOOT** (GPIO0), короткое нажатие |
| Замедление (цикл на треть длиннее нормы) | **BOOT**, держать больше 1 с; светодиод жёлтый. Через 5 медленных циклов на `/live` — «Станок работает медленно». Для демо удобно `CYCLE_S 5` |
| Работа | светодиод зелёный, каждые `CYCLE_S` секунд — вспышка и цикл литья (`CAVITIES` деталей) |
| Остановка | светодиод красный, контроллер пишет «Цикл остановлен с панели» |
| Подключение к Wi-Fi / брокеру | мигает синим / жёлтым |
| Потеря связи | выключите плату или Wi-Fi: через ~7 с брокер публикует LWT `offline`, на экране — «нет связи» |

## Прошивка

1. Запустить систему: `docker compose up --build` (в ней есть MQTT-брокер Mosquitto на порту 1883).
2. Узнать IP ноутбука в Wi-Fi: `ipconfig` → «IPv4-адрес».
3. Скопировать `tpa_esp32/config.example.h` в `tpa_esp32/config.h` и вписать сеть Wi-Fi (только 2,4 ГГц) и IP ноутбука в `MQTT_HOST`. Плата и ноутбук должны быть в одной сети.
4. Подключить плату по USB (разъём **USB**, не UART) и прошить.

   **Arduino IDE:** открыть `tpa_esp32/tpa_esp32.ino`, плата **ESP32S3 Dev Module**, *USB CDC On Boot: Enabled*, порт платы → «Загрузить». Нужна библиотека **PubSubClient** (Менеджер библиотек).

   **Командная строка** (arduino-cli лежит внутри Arduino IDE):
   ```bat
   set CLI="C:\Program Files\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe"
   %CLI% lib install PubSubClient
   %CLI% compile --fqbn esp32:esp32:esp32s3:CDCOnBoot=cdc firmware/tpa_esp32
   %CLI% upload  --fqbn esp32:esp32:esp32s3:CDCOnBoot=cdc -p COM5 firmware/tpa_esp32
   %CLI% monitor -p COM5 -c baudrate=115200
   ```
   Номер порта — в «Диспетчере устройств» → «Порты (COM и LPT)». Если плата не прошивается: зажать BOOT, нажать RESET, отпустить BOOT.

5. Открыть http://localhost:8000/live → «Подключиться к плате».

## Если плата не подключается к брокеру

- В мониторе порта `MQTT: ошибка -2` — плата не достучалась до ноутбука: проверьте `MQTT_HOST` и что брандмауэр Windows разрешает входящие на порт 1883 (PowerShell от администратора):
  ```powershell
  New-NetFirewallRule -DisplayName "MQTT 1883" -Direction Inbound -Protocol TCP -LocalPort 1883 -Action Allow
  ```
- Проверить брокер с ноутбука: `docker compose logs mosquitto`.

## Сообщения платы

Время ставит сервер при приёме: у платы нет часов реального времени.

```
tpa/TPA-01/status  online | offline                          (retained; offline — последняя воля, LWT)
tpa/TPA-01/events  {"type":"state","state":"RUN"}            пуск
                   {"type":"state","state":"STOP"}           остановка
                   {"type":"message","text":"Цикл остановлен с панели"}
                   {"type":"cycle","cycle_no":12,"duration_s":30.0,"produced":2}
```

Мост `bridge/` пересылает их в Kafka (топик `tpa.events`, ключ — станок), основной API (`api/src/mqtt/mqtt.bridge.ts`) читает Kafka и превращает их в те же события, что шлёт эмулятор, поэтому OEE, лента смены и причины остановок для платы считаются тем же кодом. Реальный станок подключается так же: адаптер OPC UA / EUROMAP 77 публикует эти сообщения в брокер.
