# Anekio Bluetooth Beacon – ESP32-C3 Super Mini Setup Guide (Mac)

For: Anekio team (MacBook users). Board: ESP32-C3 Super Mini Development Board, HW-466AB, with soldered headers (Quartz Components, SKU DVB-QC3883).

Time needed: about 30 minutes the first time, 3 minutes per beacon after that.

---

## 0. What this beacon does in Anekio (read once)

Anekio already supports the beacon. You do not need any new code.

- The beacon is a small board plugged into a phone charger in the school office.
- Staff open the Anekio app and tap **Check in**. The app listens for the beacon over Bluetooth. If it is close enough, attendance is marked.
- The beacon does **not** send an iBeacon or Eddystone signal. It sends Anekio's own signal:
  - a **name**, for example `Anekio-Gate-1`;
  - a **rotating code** that changes every 30 seconds. The code is made with that school's secret **beacon key**. A fake beacon app or a copied code does not work.
- Why not iBeacon: iPhones hide iBeacon data from normal apps, so Anekio uses its own format, which both iPhone and Android can read.
- Signal: sent every 100–150 ms. Default power is `N0` (0 dBm, a normal room). You can choose `N12` (shortest range) up to `P9` (longest range).
- The firmware is already in the Anekio repo: `hardware/esp32-beacon/esp32-beacon.ino`. There is also a script that sets the board up for you: `hardware/esp32-beacon/flash.sh`.
- In Anekio, each school has **one key**. Every beacon in that school uses the same key. Each beacon gets its own **name** (`Anekio-Gate-1`, `Anekio-Gate-2` …).

> **Security rule:** the beacon key is like a password. Never put it in WhatsApp, email, screenshots, Google Docs or git. This guide never shows a real key.

---

## 1. What you need

| # | Item | Notes |
|---|---|---|
| 1 | ESP32-C3 Super Mini (HW-466AB) | One per beacon. About ₹248 from quartzcomponents.com. |
| 2 | **USB-C data cable** | Must carry **data**. Many cheap cables only charge, and then the Mac will not see the board. If the board is not detected, try another cable first. |
| 3 | A MacBook | macOS 12 or newer. On a MacBook with only USB-C ports, a USB-C to USB-C data cable works directly. |
| 4 | A 5 V USB phone charger (0.5 A or more) | To power the beacon at the school. Any old phone charger works. |
| 5 | A phone with **nRF Connect for Mobile** (free, by Nordic Semiconductor) | To check that the beacon is sending. Get it from the App Store or Play Store. |
| 6 | Anekio admin login for the school | To turn on the beacon and get the school's beacon key. |
| 7 | (Optional) 3D-printed case | Files are in `hardware/esp32-beacon/case/`. For this board, which has soldered pins, print `anekio-beacon-base-pins.stl` with the normal lid. Do not use a metal box: metal blocks Bluetooth. |
| 8 | Sticker or label + marker | To write the school and beacon name on each board. |

About the board:
- It has two small buttons: **BOOT** (sometimes marked **B** or **9**) and **RST** (sometimes marked **R** or **RESET**).
- It has a USB-C port that the Mac sees directly. **No driver is needed on a Mac.**
- It has **no battery charger**. It must be powered by USB.
- You do not need the pin headers for a beacon. Leave them as they are.

---

## 2. Get the school's beacon key from Anekio (do this first)

Do this as the school's admin, or through a support login, on a laptop or phone.

1. Open **https://app.anekio.com** and log in with the school's admin account.
2. In the left menu, under **ADMIN**, click **Settings**.
3. In the list, under **HR & Payroll**, click **Staff attendance**. Direct link once logged in: **https://app.anekio.com/school?tab=staffAttendance**
   - On the phone app: Office mode → bottom tab **More** → **Settings** → **HR & Payroll** → **Staff attendance**.
4. On the **Bluetooth beacon** card, select the round button **Bluetooth beacon**.
5. Turn **Rotating code (stops fake beacons)** **On**. Always keep it on in production.
6. Click **Show beacon key**. You see a line like:
   `const char* BEACON_KEY = "................................";` (32 characters, 0–9 and a–f).
   Keep this page open. You will paste the key in step 5 or step 6. Do not send it to anyone.
7. **Beacon ID** and **Beacon name**: leave them as they are. With Rotating code on, any beacon name works.
8. **Counts as at school when the beacon is**: choose **2 m** (staff must be at the office desk) or **5 m** to start. You can change this later (**Room**, **Walls**, **Far**).
9. If the school's location point is set (Location card), turn on **Use GPS when the beacon isn't found**. Then check in still works during a power cut.
10. Scroll down and click **Save**.

> Do **not** click **New key (if it leaked)** unless you will reflash every beacon of that school right afterwards. All old beacons stop working when a new key is made.

---

## 3. Choose how to flash (pick ONE)

| | Path A: `flash.sh` script (recommended) | Path B: Arduino IDE (click-by-click) |
|---|---|---|
| Who | Anyone who can open Terminal | People who prefer a window and buttons |
| Key safety | Key is typed in hidden and never saved in a file | Key is pasted into a sketch file. You must delete it afterwards |
| Checks the result for you | Yes, prints **OK** | You check the Serial Monitor yourself |
| Time per beacon | about 2 minutes | about 5 minutes |

Both paths install the same firmware. Use **ESP32 board package version 3.3.13**. Do **not** use 4.x: version 4 renamed the Bluetooth library and the firmware does not build there.

---

## 4. Plug in the board and find its port (both paths)

1. Plug the USB-C data cable into the board, then into the Mac.
2. A small LED on the board may light up. Some boards show nothing, which is fine.
3. If macOS asks **"Allow accessory to connect?"**, click **Allow**.
4. Open **Terminal** (press Cmd + Space, type `Terminal`, press Return).
5. Type this and press Return:

```bash
ls /dev/cu.usbmodem*
```

6. You should see one line like `/dev/cu.usbmodem1101`. That is the board's port.
   - If you see `no matches found`, go to **Troubleshooting → Board not detected**.
   - Ignore `/dev/cu.Bluetooth-Incoming-Port` and `/dev/cu.debug-console`. Those are not the board.

### How to put the board in BOOT (download) mode, only if an upload fails

1. Keep the board plugged in.
2. Press and **hold BOOT**.
3. While still holding BOOT, **tap RST** once (press and release).
4. **Release BOOT**.
5. The board is now waiting for new firmware. The port name may change slightly, so run `ls /dev/cu.usbmodem*` again.
6. Upload again. When the upload is done, **tap RST** once so the new firmware starts.

---

## 5. Path A – flash with the script (recommended)

You need the Anekio repo on your Mac (`git clone`, as usual). In the steps below, `~/anekio` is where the repo is. Change it if yours is somewhere else.

### 5.1 One time per Mac: install the tools

1. Install Homebrew if you don't have it (check with `brew --version`). Instructions: https://brew.sh
2. In Terminal:

```bash
cd ~/anekio
```

```bash
bash hardware/esp32-beacon/flash.sh --setup
```

3. This installs `arduino-cli` and the ESP32 board package 3.3.13. It takes a few minutes the first time. It ends with `==> Tools ready.`

### 5.2 Flash one beacon

1. Plug in the board (step 4). Unplug any other USB serial devices.
2. Run:

```bash
bash hardware/esp32-beacon/flash.sh
```

3. When it says `Paste the school beacon key (32 characters, hidden):`, copy the key from Anekio Settings (step 2.6) and paste it with Cmd + V. **Nothing appears on screen; that is normal.** Press Return. You can paste just the 32-character key or the whole `const char* BEACON_KEY = …` line.
4. The script will:
   - find the board and confirm the chip is `ESP32-C3`;
   - build the firmware with the key in a temporary copy (the repo file never changes);
   - flash it and verify it (`Written and verified.`);
   - listen for 35 seconds and show `slot 0` and `slot 1` (codes are hidden as `********`).
5. It must end with:
   `OK: beacon is sending with the school key.`
6. Unplug the board. Label it (section 9).

Options:

| What you want | Command |
|---|---|
| A second beacon in the same school (another gate or building) | `bash hardware/esp32-beacon/flash.sh --name Anekio-Gate-2` |
| Longer range for a big hall | `bash hardware/esp32-beacon/flash.sh --power P3` (choices: `N12 N9 N6 N3 N0 P3 P6 P9`; default `N0`) |
| More than one USB device plugged in | `bash hardware/esp32-beacon/flash.sh --port /dev/cu.usbmodem1101` |

Names: letters, numbers, `-`, `.`, `_` only, up to 20 characters. Use `Anekio-Gate-1`, `Anekio-Gate-2`, `Anekio-Office`, and so on.

If you used Path A, skip to **section 7 (Check the beacon)**.

---

## 6. Path B – flash with the Arduino IDE 2.x

### 6.1 Install the Arduino IDE (one time per Mac)

1. Go to **https://www.arduino.cc/en/software**.
2. Under **Arduino IDE 2.x**, click **macOS** and choose:
   - **Apple Silicon** if your Mac has an M1, M2, M3, M4 or newer chip (Apple menu  → **About This Mac** → "Chip: Apple M…");
   - **Intel** if it says "Processor: Intel".
3. On the download page, click **Just Download** (a donation is optional).
4. Open the downloaded `.dmg` file from Downloads.
5. Drag **Arduino IDE** into the **Applications** folder.
6. Open **Applications** → double-click **Arduino IDE**. If macOS says it was downloaded from the internet, click **Open**.
7. If it asks to allow network access or install extra drivers, click **Allow** or **Install**.

(Alternative in Terminal: `brew install --cask arduino-ide`.)

### 6.2 Add the ESP32 board package from Espressif (one time per Mac)

1. In Arduino IDE, open the menu **Arduino IDE → Settings…** (or press Cmd + ,).
2. Find **Additional boards manager URLs**. Click the small window icon on the right of it.
3. Paste this on its own line:

```
https://espressif.github.io/arduino-esp32/package_esp32_index.json
```

4. Click **OK**, then **OK** again. Wait for the bottom bar to finish "Downloading index".
5. Click the **Boards Manager** icon on the left sidebar (second icon, looks like a board). Or use **Tools → Board → Boards Manager…**
6. In the search box, type `esp32`.
7. Find **esp32 by Espressif Systems**. Do not pick "Arduino ESP32 Boards", which is a different package.
8. In its version dropdown, choose **3.3.13**. **Do not choose 4.x.**
9. Click **Install**. This takes 3–10 minutes. Wait until it says **3.3.13 installed**.
10. If the IDE later offers "Updates available" for esp32, click **Later** or ignore it. Do not update to 4.x.

### 6.3 Make the sketch (copy outside the repo)

1. In Arduino IDE: **File → New Sketch**.
2. **File → Save As…** Save it in **Documents** (not inside the anekio repo) as `anekio-beacon`. The IDE creates the folder `Documents/anekio-beacon/` with the file `anekio-beacon.ino`.
3. Select everything in the editor (Cmd + A) and delete it.
4. Paste the full sketch from **section 6.7** below.
5. Change the three marked lines (`// <-- CHANGE`):
   - `BEACON_NAME`: `Anekio-Gate-1` for the first beacon in a school, `Anekio-Gate-2` for the second, and so on.
   - `BEACON_KEY`: replace `PASTE_THE_32_CHARACTER_KEY_FROM_ANEKIO` with the school's 32-character key from step 2.6. Keep the quotes.
   - `TX_POWER`: leave `ESP_PWR_LVL_N0` unless the room is big (`ESP_PWR_LVL_P3`) or the school wants a very short range (`ESP_PWR_LVL_N6`).
6. Save (Cmd + S).

### 6.4 Choose the board and settings

Open the **Tools** menu and set these values exactly:

| Tools menu item | Set to |
|---|---|
| **Board** | **esp32 → ESP32C3 Dev Module** |
| **Port** | `/dev/cu.usbmodem…` (the one from step 4) |
| **USB CDC On Boot** | **Enabled** ← important. Without it, the Serial Monitor shows nothing. |
| Upload Speed | 921600 (if uploads fail, choose 115200) |
| CPU Frequency | 160MHz (WiFi) |
| Flash Frequency | 80MHz |
| Flash Mode | QIO (if the board restarts again and again after upload, choose **DIO** and upload again) |
| Flash Size | 4MB (32Mb) |
| Partition Scheme | Default 4MB with spiffs |
| Core Debug Level | None |
| Erase All Flash Before Sketch Upload | Disabled |
| JTAG Adapter | Disabled |
| Zigbee Mode | Disabled |

Tip: you can also click the board dropdown at the top of the window, choose **Select other board and port…**, search `ESP32C3 Dev Module`, and tick the `usbmodem` port.

### 6.5 Upload

1. Click the **✓ Verify** button (top left). Wait for `Done compiling`. Expect about "Sketch uses 639,745 bytes (48%)".
2. Click the **→ Upload** button.
3. Watch the **Output** panel at the bottom. Success looks like:
   `Writing at 0x… (100 %)` → `Hash of data verified.` → `Hard resetting via RTS pin...`
4. If it stops at `Connecting......` or says `Failed to connect`, put the board in BOOT mode (section 4), then click **Upload** again.
5. After a BOOT-mode upload, **tap RST** once so the beacon starts.

### 6.6 Check the Serial Monitor

1. **Tools → Serial Monitor** (or Cmd + Shift + M).
2. In the bottom-right dropdown, choose **115200 baud**.
3. Tap **RST** on the board to see the start messages. You should see:

```
Anekio beacon Anekio-Gate-1, power-on id 1A2B3C4D
slot 0  code 9F31C2A7
slot 1  code 04BE77D1
```

   - A new `slot` line appears every 30 seconds with a new code. This is correct.
   - If you see `BEACON_KEY is not set: sending the name only…`, the key is wrong or missing. Fix it in the sketch and upload again.
4. Close the Serial Monitor.
5. **Delete the key from your Mac:** in the sketch, put `PASTE_THE_32_CHARACTER_KEY_FROM_ANEKIO` back and save, or delete the `Documents/anekio-beacon` folder. Never commit a sketch with a real key.

### 6.7 The complete beacon sketch

This is the same as `hardware/esp32-beacon/esp32-beacon.ino` in the Anekio repo, with the lines to change marked. It was compile-tested for ESP32C3 Dev Module with ESP32 board package 3.3.13 (Arduino CLI 1.6.0).

```cpp
// Anekio school beacon for staff check in (ESP32, Arduino IDE).
//
// Sends its name ("Anekio-Gate-1") and a rotating code that changes every 30 seconds:
//   manufacturer data  FF FF 'A' 'K' <power-on id 4> <slot 4> <code 4>
//   code = first 4 bytes of HMAC-SHA256(BEACON_KEY, "AK" + power-on id + slot)
// No clock needed: every power-on picks a new random id and counts 30 s slots from 0.
// The Anekio server knows the key, checks the code, and refuses old or copied codes.
//
// 1. Anekio → Settings → Staff attendance → Bluetooth beacon → turn on "Rotating code" → Show beacon key.
// 2. Paste the key below, upload to the ESP32, plug it into a phone charger near the office desk.

#include <BLEDevice.h>
#include <BLEAdvertising.h>
#include <esp_bt.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <esp_arduino_version.h>
#include "mbedtls/md.h"

const char* BEACON_NAME = "Anekio-Gate-1";                           // <-- CHANGE: one name per beacon
const char* BEACON_KEY = "PASTE_THE_32_CHARACTER_KEY_FROM_ANEKIO";   // <-- CHANGE: the school's key
// Signal power: ESP_PWR_LVL_N12 (shortest) ... N9, N6, N3, N0 (default), P3, P6, P9 (longest).
const esp_power_level_t TX_POWER = ESP_PWR_LVL_N0;                   // <-- CHANGE: only if needed

const uint64_t SLOT_US = 30ULL * 1000 * 1000;

uint8_t key[16];
bool keyOk = false;
uint32_t bootId;
uint32_t lastSlot = 0xFFFFFFFF;
BLEAdvertising* adv;

static int hexValue(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

static bool readKey() {
  if (strlen(BEACON_KEY) != 32) return false;
  for (int i = 0; i < 16; i++) {
    int hi = hexValue(BEACON_KEY[2 * i]);
    int lo = hexValue(BEACON_KEY[2 * i + 1]);
    if (hi < 0 || lo < 0) return false;
    key[i] = (hi << 4) | lo;
  }
  return true;
}

static void put32(uint8_t* out, uint32_t v) {
  out[0] = v >> 24;
  out[1] = v >> 16;
  out[2] = v >> 8;
  out[3] = v;
}

static void codeFor(uint32_t slot, uint8_t out[4]) {
  uint8_t msg[10] = {'A', 'K'};
  put32(msg + 2, bootId);
  put32(msg + 6, slot);
  uint8_t mac[32];
  mbedtls_md_context_t ctx;
  mbedtls_md_init(&ctx);
  mbedtls_md_setup(&ctx, mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), 1);
  mbedtls_md_hmac_starts(&ctx, key, sizeof key);
  mbedtls_md_hmac_update(&ctx, msg, sizeof msg);
  mbedtls_md_hmac_finish(&ctx, mac);
  mbedtls_md_free(&ctx);
  memcpy(out, mac, 4);
}

#if ESP_ARDUINO_VERSION_MAJOR >= 3
static String bytes(const uint8_t* b, size_t n) {
  String s;
  for (size_t i = 0; i < n; i++) s += (char)b[i];
  return s;
}
#else
static std::string bytes(const uint8_t* b, size_t n) { return std::string((const char*)b, n); }
#endif

static void advertise(uint32_t slot) {
  BLEAdvertisementData data;
  data.setFlags(0x06);
  if (keyOk) {
    uint8_t m[16] = {0xFF, 0xFF, 'A', 'K'};
    put32(m + 4, bootId);
    put32(m + 8, slot);
    codeFor(slot, m + 12);
    data.setManufacturerData(bytes(m, sizeof m));
    Serial.printf("slot %lu  code %02X%02X%02X%02X\n", (unsigned long)slot, m[12], m[13], m[14], m[15]);
  }
  BLEAdvertisementData scan;
  scan.setName(BEACON_NAME);
  adv->stop();
  adv->setAdvertisementData(data);
  adv->setScanResponseData(scan);
  adv->start();
}

void setup() {
  Serial.begin(115200);
  keyOk = readKey();
  if (!keyOk) Serial.println("BEACON_KEY is not set: sending the name only (Rotating code check in won't work).");
  bootId = esp_random();
  Serial.printf("Anekio beacon %s, power-on id %08lX\n", BEACON_NAME, (unsigned long)bootId);

  BLEDevice::init(BEACON_NAME);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_ADV, TX_POWER);
  adv = BLEDevice::getAdvertising();
  adv->setScanResponse(true);
  adv->setMinInterval(160);  // 100 ms (units of 0.625 ms)
  adv->setMaxInterval(240);  // 150 ms
}

void loop() {
  uint32_t slot = (uint32_t)(esp_timer_get_time() / SLOT_US);
  if (slot != lastSlot) {
    lastSlot = slot;
    advertise(slot);
  }
  delay(200);
}
```

---

## 7. Check the beacon is sending

Keep the board powered (by the Mac or a charger) and stand within 1–2 m of it.

### 7.1 With a phone: nRF Connect (iPhone or Android)

1. Install **nRF Connect for Mobile** (Nordic Semiconductor) from the App Store or Play Store.
2. Turn on Bluetooth. On Android, also allow **Nearby devices** and **Location** when asked.
3. Open the app → **Scanner** tab → tap **Scan**.
4. Find **Anekio-Gate-1** (or the name you gave). Use the **Filter** (name contains `Anekio`) if the list is long.
5. Check:
   - **Signal (RSSI)**: about −40 to −60 dBm when the phone is next to the board. The number gets smaller (for example −80) as you walk away.
   - **Manufacturer data**: company `0xFFFF`, data starting with `0x414B…` (`414B` = "AK"). Tap the row to expand it.
   - Wait 30 seconds and look again: the last 4 bytes (the code) change. That means the rotating code works.
6. **Do not tap Connect or Pair.** The beacon only sends signals, and connecting is not needed.

iPhone notes:
- iPhones show this beacon normally because it is **not** an iBeacon. (iOS hides real iBeacon frames from apps like nRF Connect. That is why Anekio does not use iBeacon.)
- The beacon will **not** appear in iPhone **Settings → Bluetooth**. That list only shows devices you can pair. Use nRF Connect.

### 7.2 With the Mac

- **Serial Monitor** (section 6.6) or the script's **OK** (section 5.2) already proves the firmware runs.
- To see the Bluetooth signal from the Mac, install **LightBlue** (by Punch Through, free on the Mac App Store), open it, and look for `Anekio-Gate-1` in the list. It shows the signal and the advertisement data.
- The beacon will **not** appear in **System Settings → Bluetooth**. This is normal.

### 7.3 With the Anekio app (final check, at the school)

1. Log in to the Anekio phone app as the school admin.
2. Go to **Settings → Staff attendance → Bluetooth beacon**.
3. Tap **Test beacon here**, standing where staff will check in. It tells you whether Check in would work there.
4. Tap **Open beacon tester** to see live signal strength and the rotating code.
5. Then ask one staff member to tap **Check in** near the beacon.

(The web browser on a laptop cannot use Bluetooth. These tests are on the phone app only.)

---

## 8. Unique values for each beacon

| Value | Same or different? | Example |
|---|---|---|
| Beacon key | **Same** for every beacon in one school. **Different** between schools. | from Settings |
| Beacon name | **Different** for each beacon in a school | `Anekio-Gate-1`, `Anekio-Gate-2`, `Anekio-Office` |
| TX power | Per location | `N0` default, `P3` big hall |
| Rotating code / power-on id | Automatic, changes by itself | nothing to set |

Never flash a beacon with another school's key. Check in there will say "That is not your school's beacon".

---

## 9. Label and record each beacon

1. Put a sticker on the board or case:
   ```
   ANEKIO ATTENDANCE – DO NOT UNPLUG
   School: <school name>
   Beacon: Anekio-Gate-1
   Flashed: <date>, by <name>, power N0
   ```
2. Add a row to the team's beacon register (a shared sheet). Columns: School, Beacon name, Where it is installed, Power, Flashed on, Flashed by, Board MAC address (shown in nRF Connect on Android), Notes. **Never put the key in the sheet.**
3. Keep flashed beacons for different schools in separate bags or envelopes until they are installed.

---

## 10. Power it at the school

1. Use a normal **5 V USB phone charger** (0.5 A or more) on a wall socket that stays on. The beacon uses very little power (well under 1 W).
2. **Not** a laptop or TV USB port. These turn off when the device sleeps.
3. **Power banks:** they work, but many turn off by themselves when the current is very small, as it is with this beacon. Use one only if it has an "always on" or "low-current" mode, and test it for a few hours first. Use a power bank only as a backup.
4. The board has **no battery charger**. Do not connect a LiPo battery directly to the pins.
5. Placement:
   - About chest height, near where staff check in (office desk or entrance).
   - Not inside a metal cupboard, behind a steel almirah, or on the floor.
   - Away from microwave ovens and Wi-Fi routers if possible.
6. After a power cut the beacon starts again by itself. Nothing needs to be reset; the server accepts the new power-on id.
7. Run **Test beacon here** (section 7.3) after installing.

If the signal is too weak where it should work: in Settings, choose a farther distance (**Room** or **Walls**), or reflash with more power (`--power P3`, or `ESP_PWR_LVL_P3` in the sketch).

---

## 11. Register the beacon in Anekio

There is no per-beacon list to fill in. The beacon is "registered" by:
- turning on **Bluetooth beacon** + **Rotating code** in **Settings → HR & Payroll → Staff attendance** (section 2), and
- flashing the beacon with **that school's key**.

Any beacon flashed with the school's key is accepted, whatever its name. Keep track of which beacons exist in the team's register (section 9).

**Staff phones:**
- Staff need the latest Anekio app from the store, the version **with Bluetooth** (Android build from after 23 Nov 2026). An over-the-air update cannot add Bluetooth to an older install, so they must update from the store.
- On the first Check in, the app asks for **Nearby devices** (Bluetooth) and **Location**. Staff must allow both and keep Bluetooth on.

---

## 12. Troubleshooting

| Problem | What to do |
|---|---|
| **Board not detected** (`ls /dev/cu.usbmodem*` shows nothing, or no port in Arduino IDE) | 1) Use another USB-C cable: most problems are charge-only cables. 2) Try another port on the Mac, or plug in without a hub or dongle. 3) Put the board in BOOT mode (hold BOOT, tap RST, release BOOT) and check again. 4) If macOS asked "Allow accessory to connect?", make sure you clicked Allow (System Settings → Privacy & Security → "Allow accessories to connect"). No driver is needed for this board on a Mac. |
| **Upload stops at `Connecting....`** / `Failed to connect to ESP32-C3` | Hold BOOT, tap RST, release BOOT, then upload again. After it finishes, tap RST. |
| **Port disappears or changes during upload** | Normal for this board. Choose the port again in Tools → Port (it may now be another `usbmodem` number) and upload again. |
| `A fatal error occurred: … No serial data received` | Choose Upload Speed 115200 and try again in BOOT mode. |
| **Board restarts again and again after upload** (Serial Monitor shows repeated boot text) | Tools → Flash Mode → **DIO**, then upload again. Also try another USB cable or port (power issue). |
| **Serial Monitor is empty** | Tools → **USB CDC On Boot → Enabled**, upload again, set 115200 baud, tap RST. |
| **`BLEAdvertising.h: No such file`** or other Bluetooth errors when compiling | The wrong board package version. Install **esp32 by Espressif 3.3.13** (not 4.x), and choose **ESP32C3 Dev Module** as the board. |
| `flash.sh`: `No ESP32 found` | Same as "Board not detected" above. |
| `flash.sh`: `More than one USB device` | Unplug other devices, or add `--port /dev/cu.usbmodem…`. |
| `flash.sh`: `Could not talk to the board` | BOOT mode (hold BOOT, tap RST, release BOOT), then run again. |
| `flash.sh`: `no rotating code seen` | Unplug and replug the board, run again. |
| Serial Monitor shows `BEACON_KEY is not set` | The key is missing or not exactly 32 characters of 0–9 / a–f. Copy it again from Settings. |
| **Beacon not visible in nRF Connect** | 1) Check the board has power (Serial Monitor shows slot lines). 2) Turn the phone's Bluetooth off and on, and allow Location / Nearby devices for nRF Connect on Android. 3) Remove the scanner filter. 4) Move closer and away from metal. 5) Tap RST on the board. |
| **Not visible in iPhone Settings → Bluetooth** | Normal. Use nRF Connect or the Anekio app's beacon tester. |
| **iPhone + iBeacon apps** (e.g. "Locate Beacon") don't see it | Normal. This is not an iBeacon. iOS only shows iBeacons to apps that already know the UUID. Anekio uses its own format that iPhones can read. |
| Check in says **"That is not your school's beacon"** | The beacon was flashed with another school's key, or the school made a new key. Reflash with the current key. |
| Check in says **beacon too far** / **not found** | Go closer; choose a farther distance in Settings; reflash with `P3`; move the beacon out of metal furniture. |
| Works on some phones only | Those phones have an old Anekio app (no Bluetooth), or Bluetooth / Nearby devices / Location is off. Update the app from the store. |
| Key was shared by mistake | Settings → Staff attendance → Bluetooth beacon → **New key (if it leaked)** → **Make the new key**, then reflash every beacon of that school right away. |

---

## 13. Quick checklist (per beacon)

1. Settings in Anekio: Bluetooth beacon ✔, Rotating code On ✔, distance chosen ✔, Save ✔.
2. Board plugged in with a **data** cable; `ls /dev/cu.usbmodem*` shows a port.
3. Flash: `flash.sh` ends with **OK**, or the Arduino IDE shows `Hash of data verified` and slot lines in the Serial Monitor.
4. Key removed from any sketch file on the Mac (Path B).
5. nRF Connect shows `Anekio-Gate-N` with company `0xFFFF` data that changes every 30 s.
6. Labelled and added to the register (without the key).
7. Installed on a wall charger at chest height, not in metal.
8. **Test beacon here** passes in the Anekio app; one staff Check in works.
