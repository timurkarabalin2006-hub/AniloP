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

// ---------- симуляция «живого станка» (необязательно: без этих строк действуют значения ниже)
// 1 — станок сам останавливается по сценариям (поломка, сырьё, переналадка, прерванный цикл), 0 — только кнопка
#define AUTO_INCIDENTS 1
// Между остановками: от и до столько циклов (при CYCLE_S 30 — 12–30 мин, при CYCLE_S 5 — 2–5 мин)
#define INCIDENT_MIN_CYCLES 25
#define INCIDENT_MAX_CYCLES 60
// Длительность остановки в нормах цикла (при CYCLE_S 30 — 2–6 мин)
#define STOP_MIN_CYCLES 4
#define STOP_MAX_CYCLES 12
