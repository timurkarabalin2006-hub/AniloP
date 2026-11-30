#!/bin/bash
# Setup Script для NVIDIA Brev (VM Mode): вставить в поле «Paste Script» или загрузить через «File Upload».
# Клонирует проект в /opt/AniloP и запускает deploy/setup.sh.
# Ход установки: tail -f /var/log/anilop-setup.log
set -euo pipefail
DIR=/opt/AniloP
LOG=/var/log/anilop-setup.log
sudo touch "$LOG" && sudo chmod 644 "$LOG"
exec > >(sudo tee -a "$LOG") 2>&1

if [ ! -d "$DIR/.git" ]; then
  sudo mkdir -p "$DIR" && sudo chown "$(id -u):$(id -g)" "$DIR"
  git clone https://github.com/timurkarabalin2006-hub/AniloP "$DIR"
fi
cd "$DIR"
bash deploy/setup.sh
