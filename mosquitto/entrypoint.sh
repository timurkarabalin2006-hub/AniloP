#!/bin/sh
# Запуск Mosquitto. Если в .env заданы MQTT_USER и MQTT_PASS — вход только по паролю
# (обязательно на сервере в интернете), иначе — анонимный режим для локальной разработки.
set -e
CONF=/tmp/mosquitto.conf
cp /mosquitto/config/mosquitto.conf "$CONF"
if [ -n "$MQTT_USER" ] && [ -n "$MQTT_PASS" ]; then
  # после перезапуска контейнера (Stop/Start сервера) старый файл остаётся в /tmp,
  # а mosquitto_passwd -c не перезаписывает существующий файл — удаляем его заранее
  rm -f /tmp/passwd
  mosquitto_passwd -b -c /tmp/passwd "$MQTT_USER" "$MQTT_PASS"
  chown mosquitto:mosquitto /tmp/passwd 2>/dev/null || true
  chmod 0700 /tmp/passwd
  sed -i 's/^allow_anonymous true/allow_anonymous false/' "$CONF"
  echo "password_file /tmp/passwd" >> "$CONF"
  echo "mosquitto: вход по паролю (пользователь $MQTT_USER)"
else
  echo "mosquitto: анонимный режим (MQTT_USER не задан) — только для локальной сети"
fi
exec mosquitto -c "$CONF"
