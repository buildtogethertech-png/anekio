#!/usr/bin/env bash
# Double-click in Finder to set up an Anekio beacon on an ESP32 plugged into this Mac.
# Installs everything it needs the first time, then flashes and checks the board. Loops for more boards.
cd "$(dirname "$0")" || exit 1
clear
echo "=== Anekio beacon setup ==="
echo "Plug the board into this Mac with a USB data cable."
echo
printf "Paste the school's beacon key from Anekio Settings (hidden), then press Return: "
read -rs ANEKIO_BEACON_KEY
echo
export ANEKIO_BEACON_KEY
while true; do
  echo
  read -rp "Beacon name [Anekio-Gate-1]: " NAME
  NAME="${NAME:-Anekio-Gate-1}"
  bash ./flash.sh --name "$NAME"
  echo
  read -rp "Flash another board? Plug it in, then type y (or press Return to close): " MORE
  [[ "$MORE" =~ ^[Yy] ]] || break
done
