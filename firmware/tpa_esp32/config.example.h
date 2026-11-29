// Настройки платы. Скопируйте этот файл в config.h и впишите свои значения.
// config.h не попадает в репозиторий (пароль Wi-Fi).
#pragma once

// Wi-Fi (только 2,4 ГГц: ESP32 не видит сети 5 ГГц)
#define WIFI_SSID "your-wifi"
#define WIFI_PASS "your-password"

// MQTT-брокер Mosquitto: IP ноутбука, где запущен docker compose (ipconfig → IPv4)
#define MQTT_HOST "192.168.0.2"
#define MQTT_PORT 1883
// Логин брокера: как MQTT_USER / MQTT_PASS в .env сервера. Пусто — брокер без пароля (локальная сеть).
#define MQTT_USER ""
#define MQTT_PASS ""

// Какой станок изображает плата (должен быть в данных: TPA-01 или TPA-02)
#define MACHINE_ID "TPA-01"

// Длительность цикла литья, секунды. Норма TPA-01 — 30 с; меньше — быстрее видно на демо.
#define CYCLE_S 30
// Деталей за цикл (активные гнёзда формы). У TPA-01 — 2.
#define CAVITIES 2
