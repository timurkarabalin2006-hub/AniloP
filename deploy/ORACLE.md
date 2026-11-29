# Развёртывание на Oracle Cloud

Итог: система работает по адресу `http://<IP сервера>`, плата ESP32 подключается к `<IP сервера>:1883` из любой сети с интернетом. Время: около 30 минут, из них 10–15 — первая сборка.

## 1. Виртуальная машина

Oracle Cloud → **Compute → Instances → Create instance**:

| Параметр | Значение |
|---|---|
| Образ | Ubuntu 22.04 или 24.04 |
| Форма | **VM.Standard.A1.Flex** (ARM Ampere, бесплатный уровень): от **1 OCPU и 6 ГБ** (в работе система занимает ~3 ГБ; скрипт добавляет 4 ГБ подкачки для первой сборки). Лучше 2 OCPU / 12 ГБ — быстрее сборка. Форма 1 ГБ (E2.1.Micro) — мало |
| Диск | 50 ГБ (по умолчанию) |
| SSH | загрузить свой публичный ключ или скачать сгенерированный |

После создания запишите **Public IP address**.

## 2. Порты в Oracle Cloud

Instance → **Subnet** → **Security Lists** → Default Security List → **Add Ingress Rules**:

| Source CIDR | Protocol | Destination port | Зачем |
|---|---|---|---|
| 0.0.0.0/0 | TCP | 80 | сайт мастера |
| 0.0.0.0/0 | TCP | 1883 | MQTT: платы ESP32 и контроллеры |

Порт 22 (SSH) открыт по умолчанию. Postgres, ML-сервис, Kafka и Kafka UI наружу **не** открываются: в `docker-compose.yml` они слушают только `127.0.0.1` сервера.

## 3. Установка

```bash
ssh -i ключ.key ubuntu@<IP>
git clone https://github.com/timurkarabalin2006-hub/AniloP
cd AniloP
bash deploy/oracle-setup.sh
```

Скрипт ставит Docker, открывает порты 80 и 1883 в брандмауэре Ubuntu (в образах Oracle они закрыты iptables), создаёт `.env` со случайными паролями и запускает всё. В конце печатает адреса.

Пароли смотреть так: `cat .env`. Ключ языковой модели (необязательно) вписать в `.env` → `ANTHROPIC_API_KEY=…`, затем `docker compose up -d`.

## 4. Плата ESP32

В `firmware/tpa_esp32/config.h` на ноутбуке:

```c
#define WIFI_SSID "сеть площадки или телефона"   // 2,4 ГГц, с выходом в интернет
#define WIFI_PASS "…"
#define MQTT_HOST "<IP сервера>"
#define MQTT_USER "tpa"
#define MQTT_PASS "<MQTT_PASS из .env сервера>"
```

Прошить (`firmware/README.md`) → на `http://<IP>/live` нажать «Подключиться к плате». Плате нужен только интернет: ноутбук и сервер могут быть в разных сетях. Самый надёжный вариант на защите — точка доступа телефона на 2,4 ГГц.

## 5. Проверка

```bash
docker compose ps                     # все сервисы Up / healthy
curl http://localhost/api/health      # {"ok":true}
python3 scripts_smoke.py              # сценарий кейса (поменять BASE на http://127.0.0.1:80)
docker compose logs -f api bridge     # события станков в реальном времени
```

Kafka UI — через SSH-туннель: `ssh -L 8080:localhost:8080 ubuntu@<IP>`, затем http://localhost:8080 на своём компьютере.

## Обновление

```bash
cd AniloP && git pull && docker compose up -d --build
```

## Если что-то не работает

| Симптом | Причина |
|---|---|
| Сайт не открывается снаружи, `curl localhost` работает | порт 80 не открыт в Security List Oracle |
| Плата: `MQTT: ошибка -2` | порт 1883 не открыт в Security List или неверный `MQTT_HOST` |
| Плата: `MQTT: ошибка 4` или `5` | неверный `MQTT_USER` / `MQTT_PASS` |
| Сборка падает из-за памяти | форма с 1 ГБ; нужна A1.Flex с 6–12 ГБ |
| Нельзя поменять причину остановки | включён вход (`AUTH_REQUIRED=true`): «Войти» → логин мастера из `.env` |
