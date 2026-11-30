# Setting Up the ESP8266 Board Indicator Circuit

This guide covers connecting an **already-programmed ESP8266** indicator circuit to a Makerspace machine. It assumes the Makerspace GitHub repository is already downloaded and the board's indicator firmware has been uploaded previously. Use these steps when installing the circuit at a new computer or location, or assigning it to another machine.

## 1. Connect the indicator LEDs

Disconnect USB power before changing the wiring. Connect each LED with its **own 330 Ω current-limiting resistor**, and connect the LED cathodes (negative legs) to a common ESP8266 GND.

| ESP8266 pin | Indicator | Meaning |
|---|---|---|
| D5 | Red LED | Satellite connected to Wi-Fi and HTTP server running |
| D6 | Blue LED | Checkout enabled by a command |
| D7 | Yellow LED | Assigned machine inactive (maintenance indication) |

For each LED: **ESP8266 pin → 330 Ω resistor → LED anode (+) → LED cathode (−) → GND**. The resistor may also go after the LED, provided it stays in series. All three LEDs may share GND; they must not share a single current-limiting resistor. Power the board through a suitable USB power source.

## 2. Start the Makerspace website

On the computer hosting the downloaded repository, open Git Bash in the project directory and start Docker Desktop, then run:

```bash
docker compose up -d --build
docker compose ps
```

Open `http://localhost:8000`. The PostgreSQL database must be available, and the server's `.env` must include `SATELLITE_STATUS_API_KEY` with `docker-compose.yml` passing that variable to the application container.

## 3. Find the website computer's network address

In Git Bash on the website computer, run:

```bash
ipconfig.exe
```

Find the IPv4 address of the network shared with the ESP8266. Test it, replacing `YOUR_IP` with that address:

```bash
curl -i http://YOUR_IP:8000/healthcheck
```

Look for `HTTP 200 OK`. The ESP8266 must also be able to reach that computer over the network; Windows Firewall or guest Wi-Fi isolation can prevent it.

## 4. Update the board's connection settings, if needed

Open the local, untracked configuration file:

```bash
code satellite/esp8266/esp8266_satellite/secrets.h
```

Change only the values that differ at the new location:

| Setting | Update when… |
|---|---|
| `WIFI_SSID` / `WIFI_PASSWORD` | The board will connect to a different Wi-Fi network |
| `MAKERSPACE_SERVER_URL` | The website computer's IP address or port changed |
| `MACHINE_STATUS_API_KEY` | The server's `SATELLITE_STATUS_API_KEY` is different |
| `COMMAND_API_KEY` | You deliberately changed the key used to send commands to the board |

Example (replace with the real computer IP):

```cpp
#define MAKERSPACE_SERVER_URL "http://192.168.1.100:8000"
```

**Important:** `MACHINE_STATUS_API_KEY` on the board must match `SATELLITE_STATUS_API_KEY` on the website server; it is **not** the same as `COMMAND_API_KEY`. Never commit or share `.env` or `secrets.h`.

If you edited `secrets.h`, open `satellite/esp8266/esp8266_satellite/esp8266_satellite.ino` in Arduino IDE, select the correct ESP8266 board and COM port, and click **Upload**. Changes to `secrets.h` do not reach the ESP8266 until you upload the sketch. If the settings did not change, **no reupload is needed**.

Open the Serial Monitor at **115200 baud** to find the ESP8266's current IP address.

## 5. Check or change the machine assignment

Replace `BOARD_IP` with the address displayed by the ESP8266:

```bash
curl -s http://BOARD_IP/status
```

Check `machine_id`, `status_synced`, and `sync_error`.

- **Same database and machine:** The saved assignment is restored automatically after power loss.
- **Different machine or database:** Assign the new database's machine ID. From Git Bash in the project folder:

```bash
docker compose exec -T postgres psql -U postgres -d postgres \
  -c 'SELECT id, name, "isActive" FROM "Machine" ORDER BY name;'
```

Enter the existing `COMMAND_API_KEY` privately, then assign a machine (replace both placeholders):

```bash
read -r -s -p "ESP8266 command API key: " ESP_API_KEY; echo
curl -X POST http://BOARD_IP/command \
  -H 'Content-Type: application/json' \
  -H "X-API-Key: $ESP_API_KEY" \
  -d '{"command":"SET_MACHINE","machineId":"PASTE_MACHINE_ID_HERE"}'
```

The board remembers the newly assigned machine after a power cycle.

## 6. Test the indicator circuit

1. Confirm `curl -s http://BOARD_IP/status` reports `"status_synced":true` and `"sync_error":""`.
2. In the website's **Admin → Machines** page, uncheck **Active** for the assigned machine and save. Within about five seconds, the **yellow LED (D7)** should turn on.
3. Check **Active** again and save. The yellow LED should turn off.
4. Disconnect and restore USB power. The board should reconnect, remember the assigned machine, and retrieve its current status automatically.

**LED summary:** Red = online; blue = manually commanded checkout; yellow = assigned machine inactive. Website checkout events do **not** currently control the blue LED automatically.

**Safety:** These LEDs are indicators only, not a machine safety interlock. If the server is unreachable, the last displayed maintenance state may be stale. Never treat an unlit yellow LED as proof that a machine is safe or authorized to operate.
