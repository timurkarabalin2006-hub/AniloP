#!/usr/bin/env bash
# Установка AniloP на сервер с Ubuntu 22.04 / 24.04 (x86 или ARM): NVIDIA Brev, любое облако или машина в цеху.
#
#   git clone https://github.com/timurkarabalin2006-hub/AniloP && cd AniloP
#   bash deploy/setup.sh
#
# Скрипт: ставит Docker, при необходимости открывает порты 80 (сайт) и 1883 (MQTT для плат)
# в брандмауэре Ubuntu, создаёт .env с паролями (если его нет) и запускает систему.
# Повторный запуск безопасен. Инструкция — deploy/DEPLOY.md.
set -euo pipefail
cd "$(dirname "$0")/.."

say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }

# ---------- 1. Docker ----------
if ! command -v docker >/dev/null 2>&1; then
  say "Устанавливаю Docker"
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "${USER:-$(id -un)}"
fi
DOCKER="docker"
docker info >/dev/null 2>&1 || DOCKER="sudo docker"
# в некоторых образах Docker стоит без плагина compose
if ! $DOCKER compose version >/dev/null 2>&1; then
  say "Ставлю плагин docker compose"
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq docker-compose-plugin \
    || sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq docker-compose-v2
fi

# ---------- 1б. подкачка ----------
# На небольшой машине (2 vCPU, 8 ГБ и меньше) первая сборка образов упирается в память: добавляем 4 ГБ swap.
if ! swapon --show | grep -q /swapfile; then
  say "Добавляю файл подкачки 4 ГБ"
  sudo fallocate -l 4G /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count=4096
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile >/dev/null
  sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

# ---------- 2. брандмауэр Ubuntu ----------
# В некоторых образах Ubuntu (например, Oracle Cloud) входящие порты закрыты правилами iptables (REJECT), кроме SSH.
# Обычно (NVIDIA Brev, GCP, AWS) цепочка INPUT пуста, а порты открываются в консоли облака.
if sudo iptables -S INPUT | grep -qE -- '-j (REJECT|DROP)|^-P INPUT DROP'; then
  say "Открываю порты 80 и 1883 в iptables"
  for port in 80 1883; do
    if ! sudo iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null; then
      sudo iptables -I INPUT 1 -p tcp --dport "$port" -j ACCEPT
    fi
  done
  if ! command -v netfilter-persistent >/dev/null 2>&1; then
    sudo apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq iptables-persistent >/dev/null
  fi
  sudo netfilter-persistent save >/dev/null
else
  say "iptables не закрывает порты — пропускаю (открыть 80 и 1883 в консоли облака)"
fi

# ---------- 3. .env с паролями ----------
if [ ! -f .env ]; then
  say "Создаю .env (пароли — случайные)"
  rnd() { openssl rand -base64 18 | tr -dc 'A-Za-z0-9' | head -c 16; }
  cat > .env <<EOF
# Сайт мастера на порту 80
WEB_PORT=80

# MQTT: платы и контроллеры подключаются только с этим логином (впишите его в config.h платы)
MQTT_USER=tpa
MQTT_PASS=$(rnd)

# Вход: admin — всё, manager — начальник цеха, master — мастер, viewer — просмотр.
# Регистрация на сайте выдаёт viewer; роль повышает admin в разделе «Пользователи».
JWT_SECRET=$(rnd)$(rnd)
AUTH_REQUIRED=true
REGISTRATION_OPEN=true
ADMIN_USER=admin
ADMIN_PASS=$(rnd)
DEMO_MANAGER_USER=manager
DEMO_MANAGER_PASS=$(rnd)
DEMO_MASTER_USER=master
DEMO_MASTER_PASS=$(rnd)
DEMO_VIEWER_USER=viewer
DEMO_VIEWER_PASS=$(rnd)

# Модель причин остановок: ensemble (CatBoost + Байес), catboost или nb
LOCAL_MODEL=ensemble
EOF
  chmod 600 .env
else
  say ".env уже есть — оставляю как есть"
fi

# ---------- 4. запуск ----------
say "Собираю и запускаю (первый раз — 10–30 минут)"
# образы собираются по одному: так сборке хватает памяти на маленькой машине
$DOCKER compose build ml
$DOCKER compose build bridge
$DOCKER compose build api
$DOCKER compose up -d

say "Жду готовности API"
for _ in $(seq 1 90); do
  curl -fs http://127.0.0.1:"$(grep -E '^WEB_PORT=' .env | cut -d= -f2 || echo 8000)"/api/health >/dev/null && break
  sleep 5
done
$DOCKER compose ps

IP=$(curl -fs https://ifconfig.me || echo "<IP сервера>")
say "Готово"
cat <<EOF
Сайт:        http://$IP
Онлайн:      http://$IP/live
Swagger:     http://$IP/docs
MQTT платы:  $IP:1883, логин и пароль — MQTT_USER / MQTT_PASS в .env
Вход:        логины и пароли admin / manager / master / viewer — в .env
Kafka UI:    ssh -L 8080:localhost:8080 $(id -un)@$IP  →  http://localhost:8080

Порты 80 и 1883 должны быть открыты в консоли облака (в NVIDIA Brev — на странице инстанса) — см. deploy/DEPLOY.md.
EOF
