# WLED Control Panel

One control panel for every WLED controller on your network. It finds your controllers on its own, and lets you set colors, effects, palettes and segments, group several controllers so they act as one, and pick holiday color themes.

> **Download:** grab the latest installer for Windows, Mac, Linux or Raspberry Pi from the [Releases page](../../releases/latest). Found a bug or have an idea? [Open an issue](../../issues/new/choose).
>
> **New here?** The [user guide](docs/USER-GUIDE.md) walks through setup and every feature, with screenshots ([PDF version](docs/WLED-Panel-User-Guide.pdf)).
>
> This is a community project. It is not made by or affiliated with the official [WLED](https://kno.wled.ge) project.

<p align="center">
  <img src="docs/screenshots/home.png" width="49%" alt="Home: every controller and group at a glance">
  <img src="docs/screenshots/my-house.png" width="49%" alt="My house: place every light in 3D">
  <img src="docs/screenshots/big-show.png" width="49%" alt="Big show: one effect across the whole house">
  <img src="docs/screenshots/led-styles.png" width="49%" alt="LED styles: effects picked for your kind of lights">
</p>
<p align="center">
  <img src="docs/screenshots/themes.png" width="49%" alt="One-tap holiday and team themes">
  <img src="docs/screenshots/phone.png" width="24%" alt="On a phone">
</p>

### "Windows protected your PC" / "can't be opened" on Mac

The installers aren't code-signed yet (a signing certificate costs money every year), so Windows and macOS warn the first time. This is expected for small open-source apps. Every release lists SHA-256 checksums so you can check your download wasn't changed, and the full source is here to read or build yourself.
- **Windows:** click **More info**, then **Run anyway**.
- **Mac:** open it once, then go to **System Settings > Privacy & Security** and press **Open Anyway**.


## Install it

Use the download for your computer. Each one includes everything it needs, so you don't install Node.js.

| Computer | Download | How |
|---|---|---|
| Windows 10/11 (64-bit) | `WLED-Panel-Setup-<version>.exe` | Run it. If Windows says "Windows protected your PC", click **More info** then **Run anyway** (the test build isn't code-signed yet). It adds WLED Panel to the Start menu and desktop, lets phones on your home network reach it, and by default starts it in the background when you sign in so schedules keep running. |
| Mac (Apple Silicon or Intel) | `WLED-Panel-<version>-mac-apple-silicon.zip` / `-mac-intel.zip` | Unzip, drag **WLED Panel** to Applications, open it. See *READ ME FIRST.txt* in the zip for the one-time "Open Anyway" step. |
| Linux PC | `wled-panel-<version>-linux-x64.tar.gz` | Unpack, run `./install.sh`, then **WLED Panel** is in the app menu. |
| Raspberry Pi 4/5 (64-bit OS) or home server | `wled-panel-<version>-linux-arm64.tar.gz` (Pi) or `-linux-x64` | Unpack, run `./install.sh --service` so it starts with the computer. Open `http://<pi-ip>:8790` from any device. |
| Home Assistant (OS or Supervised) | see [Home Assistant](#home-assistant) | Runs as an add-on, with a WLED item in the sidebar. |
| Docker / NAS | see [Docker](#docker) | |
| Proxmox (LXC container, no Docker) | see [Proxmox / Debian LXC](#proxmox--debian-lxc) | |

The panel runs in the background with no window. Opening it again just reopens the browser tab. Stop it with **Quit** at the top of the panel (shown only on the computer it runs on), or **Stop WLED Panel** in the Windows Start menu.

Open <http://localhost:8790> on that computer, or `http://<that-computer's-IP>:8790` from your phone. On your phone, use "Add to Home Screen" so it opens like an app.

On first start it scans the network. Press **Scan** to look again, or **Add IP** for a controller it didn't find (for example one on another subnet or VLAN).

Where your settings, layout and backups live (kept when you update or uninstall):
- Windows: `%APPDATA%\WLED Panel` · Mac: `~/Library/Application Support/WLED Panel` · Linux: `~/.local/share/wled-panel`
- A log of the last runs is in `panel.log` in the same folder.

Moving from the older zip version? The folder above appears the first time the installed app runs (on Windows it is under the hidden `AppData\Roaming`; press Win+R and enter `%APPDATA%\WLED Panel` to open it). Open the app once, stop it (Quit, or **Stop WLED Panel** in the Start menu), copy everything from the old `data` folder into it, replacing files, then open the app again.

### Updating

The panel checks GitHub for a new version twice a day and shows a banner when one is out. **Updates** (under Setup & care) shows what's new and, for the Windows, Mac and Linux / Raspberry Pi apps, installs it in one click. Every download is checked against the release's `SHA256SUMS` file first. On Windows, the computer running the panel asks for permission (click Yes there). The Home Assistant add-on updates from Home Assistant's add-on page as before, and Docker or source installs get the steps to follow. Turn the automatic check off in the same window.

### Run from source (developers)

You need [Node.js](https://nodejs.org) 18 or newer. Double-click `start.bat` (Windows), run `./start.sh` (Mac/Linux), or `npm install` then `npm start`. Settings then live in the `data` folder next to the code.

### Build the installers

`bash packaging/build.sh [outdir]` on Linux builds all downloads (needs `makensis` from NSIS, Python 3 with Pillow, `zip`, `curl`). It downloads the official Node.js runtime for each platform and checks it against nodejs.org's checksums. The default output folder is `../releases`.

### Try it without lights

```
npm run sim          # starts 3 fake WLED controllers on ports 8801-8803 (the first one has a fake mic)
npm start            # in a second terminal
```

Then use **Add IP** with `127.0.0.1:8801`, `127.0.0.1:8802` and `127.0.0.1:8803`. `npm run sim -- 7` also starts a 32 × 16 matrix panel on port 8807.

## What it does

| Area | Details |
|---|---|
| Discovery | mDNS (`_wled._tcp`, how WLED announces itself) plus a sweep of every local /24 subnet, checking `/json/info`. Devices are remembered by MAC address, so a new DHCP address doesn't make a duplicate. Names come from WLED's Server description, or from the mDNS name (`wled-roof-line` shows as "Roof Line") when the description is still the default "WLED". Names refresh on every scan unless you renamed the device in the panel. |
| Control | Power, brightness, a color wheel with primary, secondary and tertiary colors (plus white for RGBW strips), every effect with speed and intensity, every palette. |
| Segments | Pick one segment or all of them, rename them, change their LED ranges, add one, delete one, or split the strip evenly. Each segment has folded **Options** for grouping, spacing, offset, reverse, mirror and freeze, plus the 2D settings (rows, reverse/mirror Y, transpose, 1D-on-2D) on matrices. Scrolling Text gets a message box and ← → ↑ ↓ direction buttons. |
| Groups | Control several controllers at once. **Panel sync** sends every change to all members at once. **WLED native sync** makes one controller the leader over UDP, so they stay in step even when the panel is closed. |
| Live preview | Shows what the lights are doing right now, like WLED's Peek: a strip on every device and group card, and a large view with glowing LEDs and segment markers when you open a device or group. It uses WLED's live WebSocket feed and falls back to polling `/json/live`. |
| Audio sync | Pick a master controller with a microphone. The panel sets it to send sound data and every other group member to receive it (WLED AudioReactive UDP sound sync, default port 11988), so all sound-reactive effects move to the same beat. Shows each controller's audio role, whether it has a mic, its input level, and whether it's receiving. The effects list can be filtered to sound-reactive effects (♪ volume, ♫ frequency). |
| Look and feel | Frosted-glass design with an animated background that follows the date: snow and Christmas lights in December, fireworks for the 4th of July and New Year's, bats and embers for Halloween, leaves in fall, petals in spring, fireflies in summer. Light or dark follows your phone or computer's own setting by default, or switches at sunset and sunrise for your location. Click outside any popup to close it. The theme button in the header lets each phone or PC pick its own theme, light/dark and whether the background moves. Preview other dates with `?date=2026-07-04&hour=21` in the address. |
| Renaming | Rename any controller from its card (the ✎ button) or its control view. By default the new name is also saved on the controller as its Server description, so WLED's own app shows it too. Untick that to keep the name in the panel only. |
| Realistic preview | Reads each controller's LED outputs (chip type, RGB or RGBW, GPIO pin, LED range) and draws them to match: 5050 strip with an RGBW chip for SK6812, bullet nodes on wires for 12V WS2811, plus square modules, COB/analog strips and C9 bulbs. If the guess is wrong, change the look per output in the Device tab. |
| LED styles | The **Effects** tab asks what your lights are ("My lights are": LED strip, COB, bullet pixels, C9 bulbs, permanent/soffit pucks, fairy lights, matrix) and shows picks that suit them. Spaced lights like permanent soffit pucks get bulb-by-bulb patterns (your 3 colors one per bulb, color blocks, every other bulb, marquee, railway, twinkling bulbs, per-bulb candles, a wide rainbow grouped 3 bulbs per step); dense strips get fire, Pacifica, aurora, smooth comets and noise; fairy lights get soft twinkles and fades; matrices get 2D effects. Each pick sets the effect, palette, speed, intensity and the segment's grouping/spacing. The choice is saved per controller output (per segment's output when you pick a segment) and also sets the preview look. Picks the controller's firmware doesn't have are hidden. |
| Languages | **Theme > Language** switches the interface language (Automatic follows the phone or computer). English, Spanish, German, French, Italian, Dutch and Portuguese are included (the main screens so far), and anything not translated yet stays English. Translations are plain JSON files in `public/lang/`; see [Translating](docs/TRANSLATING.md) to help with your language. **Settings > Look and feel > Your own translation** downloads a language file, imports your edits, and keeps them through updates. |
| Navigation and help | A sidebar grouped by what you want to do (**Light it up**, **Design**, **Automate**, **Setup & care**), each item with a one-line reason to use it; on phones it becomes a bottom bar plus a **More** drawer. Scan, Add IP and New group live under **+ Add**. First-time **help tips** explain each part the first time it shows up; **Hide all tips** turns them off, and the **?** button opens a "What's what" guide where tips can be turned back on or replayed. Tips are remembered per browser. |
| Map lights help | **Map lights** walks a first-timer through three steps (Set up, Film the lights, Check and save) with a "Before you start" checklist, a plain choice between filming live or recording on a phone, advanced settings folded away, and advice when some lights were hard to see. |
| Quick controls | All on, All off and one brightness slider for everything. One-tap group suggestions from shared words in controller names (all the "Tree" controllers become "Trees"). **Select** lets you tick several controllers to switch, dim or turn into a group on the spot. |
| 3D layout | **Layout** opens a 3D view of your property: a simple house and yard (resizable), every controller box, and every segment as its own prop that you can move on its own. Shapes: line/run, arch, mega tree, wreath, star, matrix, single spot. Drag to move, hold Shift (or Height mode) to lift, drag the end handles to stretch. Runs can bend: add bend points (or double-click the run) to follow corners, or make a closed rectangle for a ceiling cove. A green DATA IN arrow shows where data enters each prop; flip it, and set a matrix's start corner and wiring. Drag the yellow knobs (or use the 90° buttons) to turn a prop or stand it up and lay it down; flat props can also be laid back, like a panel on a ceiling. Every prop and controller in the side list has a ↺ reset button that brings it back into the yard, and anything that ends up far outside the yard is brought back automatically when the Layout opens. 📌 Save view stores the current camera as the default view; the Layout opens there and ⌂ Default returns to it. Tick boxes in the side list show or hide each controller and each segment (view only, they keep working). Hide the side panel, or drag its edge to resize it. Shows live colors from the lights. Saved on the server, so every device sees the same layout. |
| Ready-to-go themes | **🎨 Themes** (main page, applies to everything) and the **Themes** tab of any controller or group. Category buttons pop up their themes: holidays (Christmas has 9: classic, candy cane, warm white, icy blue, C9 multicolor, North Pole gold, Grinch, silent night, gingerbread; plus Halloween, Hanukkah, Kwanzaa, New Year's, Lunar New Year, Valentine's, 4th of July and more), seasons (winter, spring, summer, fall), occasions (party, birthday, romantic evening, wedding, baby and reveals, graduation, everyday) and sports (every NFL, NBA, MLB and NHL team, 30 big college programs, or your own team colors). Each theme has one-tap looks (effect, speed and intensity tuned for it) and a 🏠 Whole house button that plays it across the Layout as a Big show. "Right now" shows what's in season. Search finds any theme or team. |
| Camera light mapper | **📷 Map lights** in the Layout. Stand in front of the house with a phone; the panel flashes a quick series of black-and-white patterns on every LED (each LED blinks its own number in Gray code, every pattern followed by its inverse, sent over DDP). The camera reads them and each LED is placed where it really is, gaps are filled in along the strip, and stray reflections are dropped. Two ways to film: the device's camera live (needs https or the panel computer itself), or **record a video** with any phone's camera app while the pattern plays, then pick it (works over plain http; the video is decoded on the phone and never uploaded). The result is saved as "Camera mapped" props, optionally with the picture as the house photo, so Big show plays across the whole house as one big matrix. Set how wide the lights span and how high the lowest light is to get the scale right. Best at dusk with the camera held still. |
| House photo | Upload a photo of your house and it becomes a backdrop in the layout. Set its real width in feet or meters, then drag props from the list onto it. |
| Real sizes | Each run shows its length and LEDs per foot or per meter (pick feet or meters in Look and feel). Type a length, type LEDs per foot, or pick a preset (permanent lights 108 per 100 ft, C9 at 12 in, bullet pixels at 3/4/6 in, strips at 30/60/96/144 per m) to size it exactly. |
| Big show | **▶ Big show** in the Layout runs one effect across every prop, using where each prop sits. The panel paints a picture over the layout 30 times a second and streams each controller its pixels (DDP, UDP port 4048). Use the built-in effects (rainbow sweep, color wave, candy stripes, wipe, spotlight, plasma, ripples, radar, fire, snowfall, twinkle, bouncing ball, rising bands) with holiday colors, or **Follow a master**: whatever the master controller plays (a 2D matrix effect works best) is stretched across all the other props. Front view or top-down. Controllers go back to their own effects a few seconds after you stop. The panel's computer must stay on while a show runs. |
| Native or streamed | Every controller and group shows **⚡ Native** (runs its own WLED effect; the panel only sends short commands) or **📡 Streamed** (gets every pixel ~30 times a second from Big show, the ♪ sound effects, the mapper or another app such as xLights). The Home chip shows how many are streamed and the panel's network use in KB/s, and tapping it lists every controller. Big show has **Runs on: ⚡ Each controller / 📡 Panel streams**: native sends each controller the closest WLED effect (Plasma, Ripple, Fire 2012, Twinklefox and so on) with the show's colors, speed and intensity, sized to that controller's LEDs, so a show costs a few hundred bytes per change instead of a constant stream and keeps running if the panel goes off. Controllers get the same effect clock (WLED's `tb` timebase) at start and every minute, so they stay in step. Custom, Follow-a-master and ♪ effects are always streamed. |
| Matrix panels | Open a matrix controller (or **🖼 Matrix & GIFs** in the sidebar) and use its **Matrix** tab. **Pictures & GIFs**: upload a PNG, JPG, WebP or animated GIF, or paste a link; it's fitted to the matrix (fill and crop, whole picture, or stretch) and tapping it plays it. **⚡ On the controller** saves it as a small GIF on the controller and turns on WLED's Image effect, so it plays by itself even with the panel closed (WLED 0.15+ on an ESP32); **📡 Streamed** plays it from the panel over DDP on any WLED matrix; **Auto** picks for you and says why. Files saved on the controller are listed with their size and free space, and can be played or deleted. **2D effects** lists every 2D effect the controller has, grouped and described. **Panel effects** are drawn by the panel at the matrix's exact size: clock, holiday countdown, fireworks, starfield, snow pile, lava lamp, rainbow swirl and a bouncing picture; the loop-able ones can be saved as a GIF to run on the controller. **Get more** has free picture packs (Christmas, Halloween, Celebrations, Loops & patterns: original pixel art made for the panel), checks GitHub for new packs, and saves or imports your pictures as a pack file. |
| Speed and intensity | Every Big show effect has Speed (0.05x to 4x, with a 1x reset) and an Intensity slider like WLED's, named for what it does on that effect (twinkle density, flame height, stripe width, beam width and so on). Changes apply live without the animation jumping. |
| Create your own | **🎨 Create** in the Layout turns the 3D view into a canvas: brush, eraser, fill-a-prop and color picker on individual LEDs. Build animations frame by frame, each with its own time and crossfade, or start from a quick start (chase, alternate, twinkle, wipe). Undo with Ctrl+Z, Space plays. Tick **Show on my lights** to see it on the real lights as you paint. Save it, then play it from Big show > My effects. |
| Scenes | One list of saved looks you turn on with one tap: a theme look, a whole-house Big show, one of your Create effects, a WLED preset, a playlist of other scenes, or exactly what your lights show right now (☆ Save what's on). Starred scenes sit on Home; schedules turn scenes on. Each scene says whether it runs on the controllers (⚡) or has to be streamed (📡), and the panel picks native whenever it can. Older Big show presets, playlists and preset schedules are moved over automatically. Presets and playlists already saved on your controllers in the WLED app are read in when the panel finds them (one scene per name across controllers, kept in sync). |
| Setup guide | A first-run guide finds your controllers, names them (💡 Blink shows which is which), picks a first scene that can come on at sunset, and points you to My house. Open it again any time from Setup & care. |
| Sharing | Export one item or your whole library as a `.json` file and import it on another panel. Drawings are fitted onto the other person's layout by where the LEDs sit, nearest LED wins. |
| Schedules | Turn a scene on, or turn controllers or groups on or off and set brightness, at a time or at sunrise, sunset, dawn or dusk with an offset, on chosen days, with an optional end time ("on at sunset −10 min, off at 11 PM"). Uses the panel's time zone (daylight saving included) and a location you type in, take from the browser, or copy from a WLED controller's Time settings. Runs on the panel's computer, so it must be on. |
| Health | Every controller's free memory and largest free block, frame rate against its target, WiFi signal, power draw against the limiter, uptime and restarts, and storage, with plain-language warnings and one-hour charts. A dot on the Health button flags anything that needs a look. |
| Troubleshoot | Plain-language answers with next steps: a controller that stopped responding or keeps dropping off, weak WiFi, a frame rate that can't keep up, another app playing to a controller, and schedules that didn't run, failed or can't run. **Copy details for a bug report** copies a summary with no addresses, passwords or location (names only if you tick it) and can open a GitHub issue with it filled in. |
| Backups | **Back up now** saves each controller's settings (`cfg.json`), saved presets (`presets.json`) and current look, plus the panel's own setup. **What changed** compares a backup with now. **Restore** puts back any part on any controller (settings restore restarts it, like WLED's own restore page) and first backs up the current state so a restore can be undone. Automatic backups are taken before the panel changes a controller's settings (rename, audio sync) and once a day; the newest 40 are kept, plus any you mark ☆ Keep. Download or import a backup file. |
| Remote access | A guide for reaching the panel from anywhere with Tailscale, and an optional password (asked only from outside your home network by default, or always). |
| Themes | Holiday color themes ordered by date (Christmas, Hanukkah, New Year's, Valentine's, St. Patrick's, Easter, Memorial Day, 4th of July, Halloween, Thanksgiving and more), plus event themes like game day and birthday. Each one comes with suggested effects. Effects are matched by name on each controller, so they work across WLED versions. |

### Audio sync notes

- **No mic on a controller? Use the PC.** **♫ PC audio** (or "Use this computer's sound" in a group's Audio sync) listens on the panel's computer, either a microphone/line-in (any input, including Stereo Mix or a loopback device) or the sound the computer is playing (Chrome/Edge screen share with "Share system audio"). It works out 16 frequency bands, volume, beats and the main frequency, and then either:
  - **📡 Streamed: panel draws it (DDP, default, lowest lag):** the panel turns the sound into light itself with one of the ♪ sound effects (Spectrum bars, VU meter, Beat ripples, Pulse, Bass flash, Frequency wave) and streams finished frames to every controller in your Layout, like Big show. A new frame goes out on every sound update (about 80 a second), so there is no WiFi multicast delay and no extra smoothing on the controllers. The ♪ effects are also in Big show's effect list.
  - **⚡ Native: WLED effects (audio sync):** sends standard WLED audio sync packets (format 00002) straight to each controller, which are switched to receive, so they run their own sound-reactive effects. Multicast to 239.0.0.1 is optional (off by default) because WiFi holds multicast back and that shows as lag. Browsers only allow capture on the computer itself, so open `http://localhost:8790` there and keep the page open. ESP8266 controllers can receive this too.

- **Music Assistant (Home Assistant).** Pick **Music Assistant** under "Listen to" and Save. The panel joins Music Assistant as a speaker (named "WLED lights" by default) over its Sendspin protocol. Play music to it, or group it with your speakers, and the lights follow the music, with no browser left open. The panel analyses each slice of music at the moment the speakers play it, so it stays in step with Sendspin speakers (and Cast/AirPlay speakers Music Assistant bridges to Sendspin); **Light timing** shifts the lights later for other speakers. With "Start the lights when music starts" on, the ♪ effect (or audio sync) starts with the music and stops about 8 seconds after it ends. Needs Music Assistant 2.7+ with the Sendspin provider on (its "Allow legacy clients" setting must stay on, the default) and Node.js 22+ (the installers and the add-on have it). The address is found on the network, or falls back to the same host, which is where it is when both run as Home Assistant add-ons; enter it by hand otherwise (port 8927). `node sim/fake-sendspin.js` stands in for Music Assistant when testing.

- Every controller needs the AudioReactive feature. It's in the standard WLED 0.14+ ESP32 builds. ESP8266 controllers can only receive.
- The master needs a working microphone (for example an INMP441 on I2S) set up under Config > Usermods in WLED.
- Sound data is sent by multicast, so all controllers need to be on the same network. Some mesh Wi-Fi systems block multicast.
- Use a different port per group if you want two groups following different microphones.

## Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8790` | Web port |
| `HOST` | `0.0.0.0` | Interface to listen on |
| `WLED_PANEL_DATA` | `./data` | Where devices and groups are saved |
| `WLED_SCAN_SUBNETS` | auto | Subnets to sweep, like `192.168.1,192.168.20` |
| `WLED_PANEL_NO_SCAN` | unset | Set to `1` to skip the scan at startup |
| `WLED_PANEL_PASSWORD` | unset | Sets the panel password from the environment (overrides the one set in the app) |
| `WLED_PANEL_USER` | `admin` | User name for that password |
| `WLED_AUDIO_IFACE` | auto | Network address to send PC audio multicast from, if the computer has several networks |
| `WLED_PANEL_AUTH_MODE` | `remote` | `remote` asks only visitors outside the home network, `always` asks everyone |
| `WLED_PANEL_UPDATE_CHECK` | `1` | Set to `0` to never look for new versions on GitHub |
| `MQTT_URL` | unset | MQTT broker for Home Assistant, like `mqtt://user:pass@192.168.1.10:1883` (`mqtts://` for TLS). Overrides the one set in the app |

## Using it away from home

Don't forward a router port to the panel or to your controllers. Instead:

1. Install [Tailscale](https://tailscale.com/download) on the computer running the panel and sign in.
2. Install the Tailscale app on your phone with the same account.
3. Open `http://<the computer's Tailscale address>:8790` (shown on the 🔒 Remote access tab, next to Schedules, Health and Backups, once Tailscale runs). With MagicDNS on, `http://<computer-name>:8790` works too.
4. Set a password under Remote access. Devices on your home WiFi still get in without it unless you choose "Always".

Tailscale encrypts the connection end to end. With the [Home Assistant add-on](#home-assistant), Home Assistant's own remote access (Nabu Casa or your own setup) works too.

## Home Assistant

[![Add the repository to your Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2FMatWraps%2Fwled-control-panel)

1. Press the button above, or in Home Assistant go to **Settings → Add-ons → Add-on Store**, open the ⋮ menu, choose **Repositories**, and add `https://github.com/MatWraps/wled-control-panel`.
2. Find **WLED Control Panel** in the store (refresh the page if it doesn't show), press **Install**, then **Start**. Turn on **Show in sidebar**.
3. Open **WLED** from the sidebar. It also answers at `http://<home-assistant-ip>:8790` on your home network.

It needs Home Assistant OS or Supervised (Container and Core installs have no add-ons; use [Docker](#docker) there). Settings and backups live in the add-on and are part of Home Assistant backups. More in [ha-addon/DOCS.md](ha-addon/DOCS.md).

### Scenes, lights and voice in Home Assistant

The panel publishes itself to Home Assistant over MQTT discovery as a device called **WLED Panel**: a scene for each of your scenes, Scene and Theme pickers, a light for each group (themes as its effects), a switch per schedule, Stop show, and status sensors (Now playing, Driving, Controllers online, Giving way). Automations, dashboards and voice assistants can use them.

- **Add-on:** automatic when the Mosquitto broker add-on is installed (`services: mqtt:want`, the login comes from the Supervisor).
- **Desktop or Docker:** enter the broker on the panel's **Home Assistant** page, or set `MQTT_URL`.

Topics live under `wledpanel/<id>/` with availability on `wledpanel/<id>/status`. The MQTT client is built in (`lib/mqtt.js`, no extra dependency). `node sim/fake-mqtt.js 1883` is a small broker that prints what the panel sends. New kinds of looks can be added with `hass.addSource(key, { label, list, run })` in `lib/hass.js`.

## Docker

```
docker build -t wled-panel .
docker run -d --network host -v wled-panel-data:/data wled-panel
```

Host networking is needed so the scan can see your LAN. The app uses only relative URLs and reads its settings from the environment.

## Proxmox / Debian LXC

A small Debian 12 or 13 container on Proxmox runs the panel all the time, without Docker or a PC left on. Use the Linux x64 download as a system service.

1. In Proxmox, create a Debian container (unprivileged is fine; 1 CPU, 512 MB memory and 4 GB disk are plenty). Put its network on the same bridge as your lights (usually `vmbr0`), with DHCP or a fixed IP.
2. Open the container's console (logged in as root) and run, with the newest version from the [Releases page](../../releases/latest):

```sh
VER=2.12.1
apt update && apt install -y curl ca-certificates
useradd --system --create-home --home-dir /var/lib/wled-panel wled
curl -fL -o /tmp/wled-panel.tar.gz "https://github.com/MatWraps/WLED-Control-Panel/releases/download/v$VER/wled-panel-$VER-linux-x64.tar.gz"
mkdir -p /opt/wled-panel && tar -xzf /tmp/wled-panel.tar.gz -C /opt/wled-panel --strip-components=1
chown -R wled:wled /opt/wled-panel
cat > /etc/systemd/system/wled-panel.service <<'EOF'
[Unit]
Description=WLED Panel
After=network-online.target
Wants=network-online.target

[Service]
User=wled
Environment=WLED_PANEL_DATA=/var/lib/wled-panel
ExecStart=/opt/wled-panel/node /opt/wled-panel/app/packaging/launcher.js --no-open
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload && systemctl enable --now wled-panel
```

3. Open `http://<container-ip>:8790` from your phone or computer.

Updates: use **Updates** in the panel (one click, the service restarts it). Settings and backups are in `/var/lib/wled-panel`, so Proxmox snapshots and backups of the container include them. Log: `/var/lib/wled-panel/panel.log`. Remove: `systemctl disable --now wled-panel`, then delete `/opt/wled-panel` (and `/var/lib/wled-panel` to drop your settings).

The same steps work on any Debian or Ubuntu server. On a Raspberry Pi, use the `-linux-arm64` download.

## Tests

`npm test` runs an end-to-end check against fake controllers.

## Roadmap

1. Import from xLights (`xlights_networks.xml` for controllers, `xlights_rgbeffects.xml` for models and layout) straight into the 3D layout
2. Suggestions for effects and groups (premade and AI-driven)

## Support the project

WLED Control Panel is free and open source. If it saves you time or makes your lights better, you can chip in to help keep it going.

<a href="https://www.paypal.com/donate/?business=LLLEXSJFK7YZ8&amp;no_recurring=1&amp;item_name=Help+support+WLED+Control+Panel&amp;currency_code=USD"><img src="https://img.shields.io/badge/Donate-PayPal-0070BA?style=for-the-badge&amp;logo=paypal&amp;logoColor=white" alt="Donate with PayPal"></a>

## License

[MIT](LICENSE). Free to use, change and share. Not affiliated with the official WLED project.
