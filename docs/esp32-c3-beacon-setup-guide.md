# Anekio Beacon Setup (ESP32-C3 Super Mini, Mac)

One script does everything: installs the tools, puts the Anekio firmware on the board, and checks it works.

## You need
- ESP32-C3 Super Mini (HW-466AB)
- A USB-C **data** cable (charge-only cables will not work)
- A MacBook with the Anekio repo
- The school's admin login in Anekio
- A 5 V phone charger for the school

## Step 1 – Get the school's key (Anekio, 1 minute)
1. Open https://app.anekio.com/school?tab=staffAttendance (Settings → HR & Payroll → Staff attendance).
2. Choose **Bluetooth beacon**, turn **Rotating code** on, pick **2 m** or **5 m**, and click **Save**.
3. Click **Show beacon key** and copy it. Treat it like a password: don't share it in WhatsApp, email or screenshots.

## Step 2 – Flash the board (Mac, 2 minutes)
1. Plug the board into the Mac with the data cable. If the Mac asks, click **Allow**.
2. In Finder, open the Anekio repo → `hardware` → `esp32-beacon`, and double-click **Flash Anekio Beacon.command**.
3. Paste the key and press Return. Nothing shows while you paste; that is normal.
4. Type a beacon name, or press Return for `Anekio-Gate-1`. Give each board in a school its own name: `Anekio-Gate-2`, `Anekio-Office` …
5. Wait for **OK: beacon is sending with the school key.** The first run also installs the tools, which takes about 5 minutes.
6. To flash another board for the same school, plug it in and type `y`.

Prefer Terminal? Run `bash hardware/esp32-beacon/flash.sh` from the repo folder.

## Step 3 – Install at the school
1. Put a label on the board: school name, beacon name, "Anekio attendance – do not unplug".
2. Plug it into a phone charger on a wall socket, at chest height near the office desk. Don't use a laptop USB port, and don't put it in a metal cupboard.
3. In the Anekio phone app, go to **Settings → Staff attendance → Test beacon here**, standing where staff will check in.
4. Staff need the latest Anekio app and must allow **Bluetooth (Nearby devices)** and **Location**.

## If something goes wrong
| Message | Fix |
|---|---|
| `No ESP32 found` | Use another cable (it is probably charge-only) or another USB port. |
| `Could not talk to the board` / upload fails | On the board, hold **BOOT**, tap **RST**, let go of **BOOT**, then run again. |
| `no rotating code seen` | Unplug the board, plug it back in, and run again. |
| "That is not your school's beacon" | The board has another school's key. Flash it again with this school's key. |
| "Beacon too far" | Choose **Room** or **Walls** in Settings, or flash with `bash hardware/esp32-beacon/flash.sh --power P3`. |
| Not in iPhone Bluetooth settings | Normal. Check with the **nRF Connect** app or the Anekio beacon tester. |
| Key leaked | Settings → **New key (if it leaked)**, then flash every beacon of that school again. |

The full manual guide (Arduino IDE steps, settings, and the firmware code) is in `docs/esp32-c3-beacon-setup-guide-detailed.md`.
