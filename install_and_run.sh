#!/usr/bin/env sh
# «Знание в коробке» — установка и запуск в один клик (Linux, macOS, Raspberry Pi).
# Запуск: двойной щелчок (если система разрешает) или в терминале:  sh install_and_run.sh
cd "$(dirname "$0")" || exit 1
echo ""
echo " =========================================================="
echo "   ЗНАНИЕ В КОРОБКЕ  /  ҚОРАПТАҒЫ БІЛІМ  /  KNOWLEDGE IN A BOX"
echo " =========================================================="
PY=""
for c in python3 python; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' 2>/dev/null; then PY="$c"; break; fi
done
if [ -z "$PY" ]; then
  echo " Python 3.10+ не найден / табылмады / not found."
  if command -v apt-get >/dev/null 2>&1; then
    printf " Установить через apt? / apt арқылы орнату? / Install with apt? [y/N] "
    read -r ans
    case "$ans" in y|Y|д|Д) sudo apt-get update && sudo apt-get install -y python3 && PY=python3 ;; esac
  elif command -v brew >/dev/null 2>&1; then
    printf " Установить через Homebrew? / Install with Homebrew? [y/N] "
    read -r ans
    case "$ans" in y|Y|д|Д) brew install python && PY=python3 ;; esac
  fi
  [ -z "$PY" ] && { echo " https://www.python.org/downloads/"; exit 1; }
fi
exec "$PY" scripts/launcher.py "$@"
