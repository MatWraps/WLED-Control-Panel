# WLED Control Panel user guide

**Version 2.9** · One control panel for every WLED controller in your home.

![WLED Control Panel](promo/feature-1-overview.jpg)

This guide walks you through setting up WLED Control Panel and using each part of it. You don't need to read it front to back: start with **Getting started**, then jump to whatever you want to try. The panel also explains itself as you go, with help tips and a **?** button (see [Help inside the app](#help-inside-the-app)).

All screenshots were taken with the built-in fake controllers, so the house and names you see are demo data.

Found a bug or have an idea? [Open an issue on GitHub](https://github.com/MatWraps/WLED-Control-Panel/issues/new/choose). Prefer to read it offline? Download the [PDF version](WLED-Panel-User-Guide.pdf).

## Contents

1. [What you need](#what-you-need)
2. [Getting started](#getting-started)
3. [Finding your way around](#finding-your-way-around)
4. [Home](#home)
5. [Scenes](#scenes)
6. [Controlling one controller](#controlling-one-controller)
7. [Groups](#groups)
8. [Native or streamed: how your lights are driven](#native-or-streamed-how-your-lights-are-driven)
9. [Themes](#themes)
10. [Music](#music)
11. [My house](#my-house)
12. [Big show](#big-show)
13. [Create](#create)
14. [Matrix panels: pictures, GIFs and 2D effects](#matrix-panels-pictures-gifs-and-2d-effects)
15. [Map lights](#map-lights)
16. [Schedules](#schedules)
17. [Home Assistant: scenes, lights and voice](#home-assistant-scenes-lights-and-voice)
18. [Health](#health)
19. [Backups](#backups)
20. [Remote access and password](#remote-access-and-password)
21. [Troubleshooting](#troubleshooting)
22. [Sending feedback](#sending-feedback)

---

## What you need

- **One or more WLED controllers** (ESP32 or ESP8266) on your home WiFi. WLED 0.14 or newer is recommended.
- **A computer that stays on** while you want the panel's automatic features to work: a desktop PC, a laptop that doesn't sleep, a mini PC, a home server or a Raspberry Pi. It has to be on the same network as your controllers.
- **Any web browser** to open the panel: on that computer, or on your phone, tablet or another PC on the same WiFi.

The panel is a small program that runs in the background on that computer. You open it in a browser, much like your router's settings page. Your controllers keep working normally when the panel isn't running. Only the features the panel runs itself (Schedules, Big show and Music) need that computer to be on.

## Getting started

### 1. Install it

Download the installer for your computer from the [Releases page](https://github.com/MatWraps/WLED-Control-Panel/releases/latest). Each download includes everything it needs.

**Windows 10/11**

1. Run `WLED-Panel-Setup-<version>.exe`.
2. If Windows says "Windows protected your PC", click **More info**, then **Run anyway**. The installer isn't code-signed yet, so Windows warns about it.
3. Leave **Create a desktop icon** and **Start the panel when I sign in** ticked, unless you don't want them. Starting on sign-in keeps your schedules running.
4. On the last page, tick the option to open the panel.

The Start menu now has **WLED Panel**, **Stop WLED Panel** and **Uninstall**.

**Mac (Apple Silicon or Intel)**

1. Unzip the download. Pick `apple-silicon` for M1 and newer Macs, or `intel` for older ones.
2. Drag **WLED Panel** to Applications and open it.
3. The first time, macOS blocks it. Go to **System Settings > Privacy & Security** and click **Open Anyway**. When asked, **Allow** local network access, or it can't find your controllers.

The app has no Dock icon. To start it automatically, add it under **System Settings > General > Login Items**.

**Linux**

Unpack the `linux-x64` `.tar.gz` and run `./install.sh`. This adds **WLED Panel** to the app menu.

**Raspberry Pi 4/5 (64-bit OS) or a home server**

Unpack the `linux-arm64` download (for a Pi) or the `linux-x64` one (for a PC server), then run `./install.sh --service`. The panel then starts with the computer and keeps running. Open it from any other device at `http://<the Pi's IP address>:8790`.

**Docker or a NAS:** see the [README](https://github.com/MatWraps/WLED-Control-Panel#docker).

The panel runs in the background without a window. Opening WLED Panel again just reopens it in your browser. To stop it, use **Quit** at the top of the panel (it only shows on the computer the panel runs on), or **Stop WLED Panel** in the Windows Start menu.

### 2. Open it

- **On the same computer:** go to <http://localhost:8790>
- **On your phone:** go to `http://<the computer's IP address>:8790`, for example `http://192.168.1.50:8790`. You can find the computer's IP address in your router, or in the computer's network settings.

**Tip for phones:** use your browser's **Add to Home Screen** (Safari: Share button; Chrome: ⋮ menu). The panel then opens full-screen like an app.

<p align="center">
  <img src="guide/phone-home.jpg" width="260" alt="The panel on a phone">
  <img src="guide/phone-color.jpg" width="260" alt="Controlling one controller on a phone">
</p>

### 3. Find your controllers

The first time you open the panel, the **Setup guide** walks you through four short steps:

1. **Find** your controllers. The panel searches your network; if one is missing, type its address.
2. **Name** them. Press **💡 Blink** to see which controller is which. Names are also saved on the controllers, unless you untick that.
3. **Pick a first scene.** Tap an idea (what's in season, warm white or rainbow) to see it on your lights. The one you pick is saved as a [scene](#scenes), and you can have it come on at sunset and go off at 11 PM every day.
4. **My house** (optional, any time later): place your lights on a picture of your house for whole-house shows.

![The setup guide](guide/setup.jpg)

You can close the guide at any step, and open it again from **Setup & care > Setup guide**. If you already used the panel before version 2.7, it doesn't pop up on its own.

The panel also searches for controllers by itself every time it starts. New ones appear as cards within a few seconds.

- To search again, for example after adding a controller, use **Find controllers** in the menu, or **+ Add > Find controllers**.
- If a controller doesn't show up (it might be on another subnet, a VLAN or a guest network), use **+ Add > Add by IP address** and type its address, like `192.168.1.87`. You can find it in your router or in the WLED app.

The panel recognizes each controller by its hardware address, so it won't show up twice if your router gives it a new IP address.

**Names:** the panel uses the name you gave the controller in WLED (Config > User Interface > Server description). If that's still the default "WLED", it uses the controller's network name instead, so `wled-roof-line` becomes "Roof Line".

### Where your setup is kept

Your controllers, groups, house layout, schedules and backups are saved in one folder, together with a `panel.log` file:

- **Windows:** `%APPDATA%\WLED Panel`
- **Mac:** `~/Library/Application Support/WLED Panel`
- **Linux and Raspberry Pi:** `~/.local/share/wled-panel`

This folder is kept when you update, and when you uninstall (Windows asks first).

**Moving from an older zip version:** the folder above is only created the first time the installed app runs.

1. Open the installed app once.
2. Stop it with **Quit**, or on Windows with **Start menu > Stop WLED Panel**.
3. Open the folder. On Windows it is hidden: press **Win+R**, type `%APPDATA%\WLED Panel` and press Enter. On a Mac, in Finder press **Cmd+Shift+G** and enter `~/Library/Application Support/WLED Panel`.
4. Copy everything from the old version's `data` folder into it, and replace the existing files.
5. Open the app again.

### Updating the panel

**Settings > Updates** shows the version you have and checks GitHub for a newer one (twice a day, or press **Check now**). When there is one, it shows what's new and updates in one click: the panel downloads the new version, checks it, swaps it in and starts again by itself. On Windows, click **Yes** when Windows asks for permission on the panel's computer. Your setup folder is kept. In Home Assistant, update the add-on from Home Assistant instead; the Updates page tells you where.

---

## Finding your way around

![The main menu](guide/home.jpg)

The menu on the left is grouped by what you want to do. Each item has a one-line note saying what it's for.

| Section | Items | Use it for |
|---|---|---|
| **Light it up** | Home, Scenes, Themes, Music | Everyday use: on and off, your saved looks, ideas to try, lights that move to music |
| **Design** | My house, Big show, Create, Matrix & GIFs, Map lights *(Advanced)* | Whole-house shows, and pictures and GIFs for matrix panels. You set up My house once; Big show, Create and Map lights build on it. |
| **Automate** | Schedules, Home Assistant *(Advanced)* | A scene at sunset, lights off at bedtime |
| **Setup & care** | Setup guide, Find controllers, Health *(Advanced)*, Troubleshoot, Settings | When you add hardware, something needs fixing, or you want to change how the panel works |

### Advanced options

A new panel starts simple, so the first few minutes aren't overwhelming: the menu shows only the everyday basics. The tools marked *(Advanced)* above, and a few fine-tuning settings, appear when you turn on **Settings > Advanced options**. In their place, the menu shows **🧰 More tools**, which takes you straight to that switch.

With Advanced options off, these are hidden:

- **My house, Big show, Create, Matrix & GIFs and Map lights** in the menu.
- **Health** and **Home Assistant** in the menu. Home Assistant is still in Settings, and Troubleshoot is always there.
- In a controller's or group's window: the **Matrix** tab, **segment options** (grouping, spacing, mirror and so on), **LED hardware** and **audio role** on the Device tab, and **sync mode** and **audio sync** on the Group tab.
- The **⚡ Native / 📡 Streamed** labels. They still show up while something is streaming, because then they explain why your changes don't show.

Turning Advanced options off only hides things. A scene that runs a Big show, a schedule that turns it on, group sync and audio sync all keep working. The switch is saved in the panel, so it's the same on every phone and computer. If you already had controllers in the panel before this switch existed, it starts with Advanced options on, so nothing you used disappears.

### Settings

**Settings** (at the bottom of the menu) gathers the panel's own options in one place:

- **Advanced options**, described above.
- **Look and feel**: language, lengths, theme, light or dark, and the moving background.
- **Your panel**: Backups, Remote access and password, Updates and Home Assistant.
- **Help**: the Setup guide, What's what, Troubleshoot, and a button that brings the help tips back.

The panel's version number is at the bottom.

On a phone, the menu becomes a bar at the bottom with Home, Scenes, Themes and Schedules. Everything else is under **☰ More**.

At the top right of every page:

- **+ Add** holds **Find controllers**, **Add by IP address** and **New group**.

  ![The + Add menu](guide/add.jpg)

- **?** opens the help guide (see below).

The **theme pill** under the logo shows the app's current look. The app dresses up for the season (snow in December, fireworks on the 4th of July, bats at Halloween) and switches between light and dark on its own. Tap it to open **Settings > Look and feel**, where you can pick the **Language**, choose **Lengths** in feet or meters (it follows the language unless you pick one), choose a different look, force light or dark, or turn the moving background off. These are saved per device, so your phone and PC can differ.

![Look and feel, with the Language setting](guide/language.jpg)

**Language:** **Automatic** follows the language of your phone or computer. You can also pick English, Spanish, German, French, Italian, Dutch or Portuguese. The main screens are translated so far, and anything not translated yet stays in English. Want to help with your language? See [Translating](TRANSLATING.md).

### Help inside the app

The first time you see each part of the panel, a short **tip** explains what it's for. Press **Got it** to move on, or **Hide all tips** to turn them off.

![A help tip](guide/tip.jpg)

The **?** button opens **What's what**, a one-page map of the panel. From there you can turn tips back on, or replay them all. Tips are remembered per browser, so everyone in the house learns at their own pace.

![What's what](guide/help.jpg)

---

## Home

Home is where most days start and end.

- **Everything bar:** **All on**, **All off**, and one brightness slider for every controller at once.
- **Select** lets you tick several cards, then switch them on or off, dim them, or make them a group in one go. Use it for a quick one-off ("just these three"). If you control the same set often, make a group instead.

  ![Selecting several controllers](guide/select.jpg)

- **Scenes:** your starred [scenes](#scenes), one tap each. The one that's on has a green dot. **☆ Save what's on** saves what your lights show right now as a new scene, and **All scenes ›** opens the Scenes page.
- **🎨 Themes** opens ready-made looks for everything at once.
- **⚡ All native** / **📡 Streaming to…** shows at a glance how your lights are being driven and how busy the WiFi is. Tap it for the full list. See [Native or streamed](#native-or-streamed-how-your-lights-are-driven).
- **Quick groups** suggests groups from words your controllers share, so every controller with "Tree" in its name can become a "Trees" group with one tap.
- **Groups** and **Devices:** one card each. A card has an on/off switch, a brightness slider, its current colors, a **⚡ Native** or **📡 Streamed** badge, and a small live strip showing what the lights are doing right now. Tap a card to open its full controls.

**Renaming:** tap the ✎ next to a name. By default the new name is also saved on the controller itself, so WLED's own app shows the same name. Untick that option to change the name only in the panel.

---

## Scenes

A **scene** is a look you turn on with one tap. It remembers which lights and what they show. Everything you can save in the panel is a scene: a theme look, a whole-house Big show, your own Create animation, or simply what your lights are showing right now. Starred scenes sit on Home, and [Schedules](#schedules) can turn any scene on.

![Scenes](guide/scenes.jpg)

**Making scenes.** There are a few ways, and you never have to start from a blank page:

- **☆ Save what's on** (on Home and on the Scenes page) saves every controller exactly as it is now: effect, colors, brightness and segments. If a Big show is running, that show is what gets saved.
- **☆ Save as scene** at the top of a controller or group saves just those lights.
- **☆** on a theme in [Themes](#themes) saves the look you tried last. Tick **Play it across the whole house as one picture** to save it as a Big show instead.
- **☆ Save as scene** in [Big show](#big-show), and **☆** on one of your effects in [Create](#create).
- **+ New scene** on the Scenes page builds one by hand.

**What a scene can show:**

| Kind | What it does |
|---|---|
| 🎨 **Colors & effect** | Every controller runs a WLED effect in your colors. Start from any theme, or pick colors and an effect yourself. |
| 🏠 **Whole-house show** | A Big show: one picture across the whole house (uses My house). |
| 📸 **What's on now** | Each controller exactly as it was when you saved it, segments and all. |
| 💾 **WLED preset** | A preset number saved on the controllers themselves. |
| 🔁 **Playlist** | Other scenes one after another for set times. Loop it all night, or shuffle. |
| ⏻ **Off** | Turns the lights off. Handy in a schedule. |

![Editing a scene](guide/scene-edit.jpg)

Each scene also has **Which lights** (everything, or chosen groups and controllers), an optional **Brightness**, and **Show it on Home** (the ☆ star on its card).

**Native or streamed is decided for you.** Every scene card says how it will run: **⚡ On the controllers** (light on WiFi, and it keeps going if the panel's computer is off) or **📡 Streamed** (the panel draws every pixel, so its computer has to stay on). Colors & effect, What's on now and WLED presets always run on the controllers. A whole-house show runs on the controllers whenever its effect has a WLED version, and is streamed only when it has to be (your own Create animations, the ♪ sound effects, Follow a master). Hover over **📡 Streamed** to see why. To always stream a whole-house show, tick **Always stream it from the panel** in its editor.

**Turning a scene off:** **⏻ Off** on its card turns off that scene's lights. A playlist that's playing shows at the top of the Scenes page with **Next ⏭** and **■ Stop**. Starting a Big show by hand stops a scene playlist.

### Presets from the WLED app

Already saved presets or playlists on your controllers with the WLED app? You don't have to make them again. Each time the panel finds a controller (the scan when it starts, **Find controllers**, or adding one by address), it reads the presets saved on it, and it checks again every 30 minutes. They show up under **💾 From your controllers** on the Scenes page.

![Presets from your controllers](guide/scenes-wled.jpg)

- A preset with the **same name on several controllers** becomes one scene for all of them, even if it has a different number on each. Its card lists which controllers have it.
- Renamed, added or deleted a preset in the WLED app? The scene follows on the next check. Press **↻ Check controllers** to check right away.
- Imported presets aren't starred, so Home stays tidy. Star the ones you use.
- **Change** an imported scene (its name, lights or what it does) and it stops following the controller and becomes yours. **Delete** one you don't want and it won't come back.
- They work in schedules like any other scene.

**Coming from an older version?** Your Big show presets became scenes, your Create playlists became playlist scenes, and schedules that ran a preset, a playlist or a WLED preset now turn on the matching scene. They still do exactly what they did, with the same lights. Nothing needs redoing.

---

## Controlling one controller

Tap any device card to open it.

![A controller opened](guide/dev.jpg)

If the controller is being streamed (for example by a Big show), an orange note at the top says so, because changes you make here won't show until the stream stops. Press **Stop the stream** to take control again. A green **⚡ Native** note means the controller is running its own effect.

At the top is a **live preview** that shows what the LEDs are doing right now, drawn to look like your real hardware (strip, bullet pixels, C9 bulbs and so on). Below it are the power switch, brightness, and **Apply to**, which lets you change all segments at once or just one.

| Tab | What it does |
|---|---|
| **Color** | Color wheel, hex code and quick swatches for the primary, secondary and tertiary color. A white slider appears on RGBW strips. |
| **Effects** | Effects picked for your kind of lights, then every effect on the controller (see below). |
| **Palettes** | Every color palette on the controller. |
| **Themes** | Ready-made looks for this one controller (see [Themes](#themes)). |
| **🖼 Matrix** | Only on a controller set up as a 2D matrix: pictures, GIFs, 2D effects and picture packs (see [Matrix panels](#matrix-panels-pictures-gifs-and-2d-effects)). |
| **Segments** | Split the strip into parts that can each do their own thing. Rename a segment, change its LED range, add or delete one, or split the strip evenly. Each segment also has **Options** such as grouping, spacing, reverse and mirror (see below). |
| **Device** | IP address, WLED version, LED count, chip and WiFi signal. Rename or remove the controller, set its audio role, and correct how the preview draws each LED output if it guessed wrong. |

### Effects that suit your lights

Not every effect looks good on every kind of light. A fire effect looks great on a dense strip and random on bulbs spaced a foot apart. At the top of the **Effects** tab, set **My lights are** to what you have:

- **Permanent / soffit, bullets and bulbs**
- **LED strip / COB (dense)**
- **Fairy / seed lights**
- **Matrix / panel (2D)**

The panel then shows a short list of effects that suit those lights, already tuned, and says which ones to avoid. For a controller, this choice is saved and also sets the preview's look. Below the list you can fine-tune Speed and Intensity, search all effects, or tick **Sound reactive only** to see just the effects that move to music (♪ follows volume, ♫ follows frequency).

![Effects tab with the LED style picker](guide/fx.jpg)

### Segment options

Every segment in the **Segments** tab has a folded **Options** section under its brightness slider. Click **Options** to open it. When something is changed from normal, the line shows it in color (for example *grouping 3 · reversed*), so you can see at a glance which segments are set up differently.

![Segments tab with Options open](guide/segs.jpg)

| Option | What it does |
|---|---|
| **Grouping** | Lights this many LEDs together as one pixel. With grouping 3, every step of an effect is 3 LEDs wide, which makes rainbows and chases easier to see on dense strips. |
| **Spacing** | Leaves this many LEDs dark after each group. Spacing 1 lights every other LED. Together with grouping you can make patterns like "3 on, 2 off". |
| **Offset** | Slides where the effect starts along the segment, in pixels. It wraps around the end. Handy to line up a pattern with a corner or a peak. |
| **Reverse** | Runs the effect from the other end, for when the data wire starts on the "wrong" side. |
| **Mirror** | Plays the effect on the first half and copies it, flipped, onto the second half. Great for arches and rooflines with a peak in the middle. |
| **Freeze** | Pauses the effect on its current frame until you turn it off. |
| **Reset options** | Puts all of these back to normal. |

On a **2D matrix** (set up in WLED under Config > 2D Configuration) you also get the matrix settings: which **Rows** the segment covers, **Reverse Y** (flip top to bottom), **Mirror Y**, **Transpose** (swap rows and columns, so the picture turns on its side) and **1D effects**, which picks how a 1D effect like Chase fills the matrix: Pixels (follow the wiring), Bar, Arc or Corner. On a matrix, Reverse and Mirror are called Reverse X and Mirror X.

**Good to know:** these options change effects that the controller runs itself (⚡ native), including a Big show set to Native. Streamed pictures (a streamed Big show, Create, Map lights, xLights or Falcon Player) are sent LED by LED and skip segment options, so they always land on the right LEDs. The house layout always uses the real LEDs too, so you don't need to change anything in **My house** after setting grouping or spacing. Some of the picks in **Effects that suit your lights** set grouping or spacing for you (for example "Every other bulb"); you can see and undo that here.

### Scrolling text

When a segment runs WLED's **Scrolling Text** effect (it needs a 2D matrix), a **Scrolling text** box appears in the **Effects** tab under Speed and Intensity:

- **Message** is the text to show. WLED stores it as the segment's name. Leave it empty for the date and time, or use #TIME, #DATE or #HHMM for a clock.
- **Direction** picks ← Right to left (WLED's normal), → Left to right, ↑ Bottom to top or ↓ Top to bottom. Up and down turn the picture on its side with the matrix settings above and turn each letter back upright, so the letters stay readable and scroll one under the other.
- **Letters** turns each letter, in case they come out sideways or upside down on your matrix (older and newer WLED versions turn letters differently, and the panel picks the right settings for the controller's version).

Speed sets how fast it scrolls, and Intensity moves the text up or down.

![Scrolling text controls](guide/scrolltext.jpg)

---

## Groups

A group lets you control several controllers as one: the roofline and gutters, or every prop in the yard.

**To make one:** use **+ Add > New group** and tick the members. Or use **Select** on Home, tick the cards and press **Make group**. Or tap a **Quick groups** suggestion.

Open a group like a controller. Its preview shows every member, and changes go to all of them. The **Group** tab has the group's settings:

![Group settings](guide/group.jpg)

- **Members:** tick or untick controllers.
- **Sync mode:**
  - **Panel sync** (the default): the panel sends every change to every member. Works with any mix of controllers.
  - **WLED native sync:** pick a **Leader** and press **Turn on native sync**. The leader broadcasts what it's doing and the others follow, even when the panel is off. Best for effects that should stay in step.
- **Audio sync:** see [Music](#music).
- **Delete group** removes the group only. Your controllers aren't changed.

The group card shows **⚡ Native** when every member runs its own effect, **📡 Streamed** when all of them are being streamed, and **🔀 Mixed** when it's some of each.

---

## Native or streamed: how your lights are driven

The panel can drive your lights in two ways. The panel always shows which way each controller is being driven, so you never have to guess.

| | ⚡ Native | 📡 Streamed |
|---|---|---|
| **What happens** | Each controller runs a WLED effect itself. The panel only sends a short command ("effect 63, these colors, this speed") when something changes. | The panel draws every frame and sends every LED's color to the controller about 30 times a second. |
| **WiFi use** | Almost none: a few hundred bytes per change. | Heavy: about 3 bytes per LED, 30 times a second (a 600-LED tree is about 55 KB/s). |
| **If the panel's computer is off** | Lights keep going. | Lights go back to their own effect after a few seconds. |
| **Many controllers** | Scales to as many as you like. | More controllers means more WiFi traffic. If lights stutter or freeze, you're probably streaming too much. |
| **Effects across the house** | Each controller runs its own copy of the effect, sized to its own lights. Effects don't flow from one prop to the next. | One picture across the whole house: a wave really travels from the porch to the trees. |
| **Used by** | Everything on Home, the Effects and Themes tabs, groups, schedules, Big show set to **⚡ Each controller**, and Music in **⚡ Native** mode. | Big show set to **📡 Panel streams**, your own Create effects, Follow a master, the ♪ sound effects, Map lights, and other apps such as xLights. |

**Where to see it:**

- **Home:** the chip next to **🎨 Themes** says **⚡ All native · WiFi light**, or **📡 Streaming to 3 of 6 · 99 KB/s** while something streams. It turns orange while streaming.
- **Cards:** every controller and group card has a **⚡ Native**, **📡 Streamed** or **🔀 Mixed** badge. A streamed badge also says what is streaming, such as **Big show**.
- **Open controller or group:** a note at the top says how it's driven, with a **Stop the stream** button when the panel is the one streaming.
- **Big show:** its badge reads **⚡ Native** or **📡 Streaming**.

![Two controllers streamed by a Big show, the rest native](guide/drive.jpg)

Tap the chip on Home for the full list: every controller, how it's driven, by what, and how much network the panel is using right now.

![How your lights are driven](guide/drivelist.jpg)

**Streamed by another app:** if a controller is in WLED's realtime mode but the panel isn't the one streaming (xLights, Falcon Player, Home Assistant, Hyperion and so on), it shows **📡 Streamed · another app**. Turn the stream off in that app to get control back.

### Giving way to xLights, Falcon Player and other apps

When another app plays a show on a controller, the panel steps out of its way so the show doesn't lag. Within about 20 seconds of the other app starting, the panel:

- closes the live preview for that controller (the preview connection is the heaviest thing the panel asks of a controller)
- stops asking it for its state every few seconds and checks in only once every 15 seconds, just to see when the show ends
- keeps Big shows, playlists and Music off it, including the 60-second re-sync
- holds back schedules that come due. The newest one is applied when the other app stops
- waits with the daily backup

While this happens, the controller's card says **🎬 Other app playing**, the chip on Home says **🎬 Giving way to another app on 2 of 6**, and an open controller explains what is paused.

![The panel giving way to xLights on the Mega Tree](guide/giveway.jpg)

About 30 seconds after the other app stops, everything comes back by itself, and a running Big show picks the controller up again.

The panel can tell the other app's stream from its own by the sender's address, which WLED reports. To turn this off, tap the chip on Home and untick **Give way to other apps**. Leave it on unless you have a reason not to.

**Tip:** if you run the panel in two places (for example the Home Assistant add-on and the PC app), each one checks your controllers. Close the one you aren't using.

**Which should I use?** Native for everyday looks and for big setups with lots of controllers. Streamed only when you want one effect to flow across the whole house, or for effects only the panel can draw.

---

## Themes

Pick **Themes** in the menu to apply a look to everything, or open the **Themes** tab on one controller or group.

![Themes](guide/themes.jpg)

- **Right now** shows what's in season.
- **Categories:** holidays (Christmas alone has 9 looks), seasons, occasions (birthday, wedding, gender reveal, movie night...) and sports (every NFL, NBA, MLB and NHL team, 30 big college programs, or enter your own team colors).
- **Search** finds any theme or team by name.
- Each theme offers a few **one-tap looks**, with the effect, speed and intensity already tuned.
- **🏠 Whole house** plays the theme across your whole house as a [Big show](#big-show).
- **☆** keeps the look you tried last as a [scene](#scenes), so it's one tap from Home and can run from a schedule. On a controller's or group's Themes tab, the scene is for those lights only.

Effects are matched by name on each controller, so themes work across different WLED versions.

---

## Music

There are two ways to make lights move to music.

### Option A: use the computer's sound (no microphone needed)

Pick **Music** in the menu (or **🖥 Use this computer's sound** in a group's Audio sync).

![Music](guide/music.jpg)

1. **Listen to:** a microphone or line-in on the computer, or the sound the computer is playing. For the second, Chrome or Edge asks you to share a tab or screen; tick **Share system audio**.
   To use what the computer plays without screen sharing, pick "Stereo Mix" (Windows) or a loopback device like BlackHole (Mac) as the input.
2. **How:**
   - **📡 Streamed** (lowest lag): the panel turns the sound into light itself and streams it to every light placed in [My house](#my-house). Pick a **Sound effect** (spectrum bars, VU meter, beat ripples, whole-house pulse, bass flash, frequency colors) and **Colors**. Uses the most WiFi.
   - **⚡ Native:** only the sound data (a tiny packet about 40 times a second) is sent to your controllers, and they run their own WLED sound-reactive effects. Much lighter on WiFi, so it's the better choice with many controllers.
3. Set **Sensitivity** (or leave **Auto gain** on) and press **Start**.

**Important:** browsers only allow sound capture on the computer itself. Open the panel at `http://localhost:8790` on the panel's computer and keep that page open while it runs.

### Option B: a controller with a microphone

If one of your controllers has a microphone (for example an INMP441, set up in WLED under Config > Usermods > AudioReactive):

1. Make a group with that controller and the ones that should follow it.
2. Open the group, go to the **Group** tab, then **Audio sync**.
3. Pick the controller with the mic as **Master (mic)** and press **Turn on audio sync**.
4. Press **Pick a sound-reactive effect**, or choose one in the Effects tab with **Sound reactive only** ticked.

The panel sets the master to send sound data and the others to receive it, so they all move to the same beat. The status list shows each controller's role, whether it has a mic, its input level and whether it's receiving.

Requirements: every controller needs WLED's AudioReactive feature (standard in WLED 0.14+ ESP32 builds; ESP8266 controllers can only receive). All controllers need to be on the same network. Some mesh WiFi systems block this kind of traffic.

**A microphone with no lights of its own.** Some people put one ESP32 with a mic next to the speakers or TV and no LED strip at all. Open that controller, go to the **Device** tab and tick **Sound source (no LEDs)** (the panel offers this by itself when a controller is sending sound). It then gets a simple card on Home that says how many controllers are listening, and its sheet shows only the Device tab, with a **Who is listening** list and **Make them all listen**. All lights, groups, scenes, schedules, Big show, My house and the Health frame-rate and power checks leave it out. Untick it if it does have lights.

---

## My house

*My house, Big show, Create, Matrix & GIFs and Map lights show in the menu once [Advanced options](#advanced-options) are on in Settings.*

**My house** is where you tell the panel where your lights physically are. You set it up once. You only need it for Big show, Create, Map lights and the whole-house Music effects. Everyday control happens on Home.

![My house](guide/house.jpg)

The first time you open it, the panel places every controller and segment in the yard for you, and puts rooflines on the house. The **Getting started** box on the right walks you through the rest:

1. **Size the house**, or upload a photo of it. Rough is fine.
2. **Drag each light** from the list onto the yard or photo, then stretch its ends to fit.
3. Press **▶ Big show** to see one effect flow across the whole house.

### Moving around

- **Drag empty space** to orbit. **Scroll or pinch** to zoom. **Right-drag** (or Ctrl-drag) to pan.
- **3D / Top / Front / Photo** switch the view. **Fit** shows everything.
- The **View ▾** menu has **Go to my saved view**, **Save this view as default**, snapping moves to ½ ft (10 cm in meters), showing names, and showing where data enters (green arrows).
- **Hide panel ⇥** gives the 3D view the full screen. You can also drag the panel's edge to resize it.

### Placing lights

Every **segment** is its own light in the list, so a roofline split into two segments gives you two pieces you can place separately.

1. Tap a light, in the view or in **Your lights** on the right, to select it.
2. **Drag** it around the yard. Hold **Shift**, or turn on **↕ Height**, to lift it up or down.
3. **Drag the white handles** at the ends to stretch it.
4. Pick its **shape**: line/run, arch, mega tree, wreath, star, matrix or single spot.

More options for a selected light:

- **Bend points:** a run can follow corners. Add bend points, or double-click the run. There's also a closed **rectangle** shape for window frames or a ceiling cove.
- **Real sizes:** type a length and LEDs per foot (or per meter if you chose meters in Look and feel), or pick a preset (permanent lights 108 per 100 ft, C9 at 12 in, bullet pixels at 3/4/6 in, strips at 30/60/96/144 per meter).
- **Where data enters:** turn on the green arrows in **View ▾** to see where data enters each light. Flip it if your strip is wired from the other end. For a matrix, set the start corner and wiring direction.
- **Turning:** drag the yellow knobs, or use the 90° buttons, to turn a light or stand it up and lay it down. Flat pieces can also be laid back, like a panel on a ceiling.
- **↺** next to any light or controller puts it back in the yard if you lose it.
- **Tick boxes** in the list show or hide lights in the view. **Show all** and **Hide all** do every one. Hidden lights keep working.

**House and yard size** and **House photo (optional)** are in the panel on the right. For the photo, a straight-on daytime picture of the front works best. Set the photo's real width (in feet or meters), switch to **Photo** view, and drag lights onto it.

### Indoor lights (rooms and floors)

Under **Getting started**, **Where are your lights?** picks **🏠 Outside** (house box and yard), **🛋 Inside** (rooms and floors) or **Both**.

Inside, the panel shows your rooms instead of a yard:

1. **Add your rooms** in **Rooms and floors**: a name, width, depth and ceiling height. Rough is fine. Drag a room by its name tag to move it (its lights come along), and drag the white square in its corner to resize it.
2. **+ Floor** adds another floor above the top one. Pick the **floor you are working on** to add its rooms and place its lights; **Only show this floor** keeps the others out of the way. Change a floor's level and its lights move with it.
3. **Floor plan picture (optional):** upload a drawing, scan or screenshot of each floor seen from above, set its real width, and line your rooms up on it.
4. **⇪ Import Sweet Home 3D:** if you drew your home in [Sweet Home 3D](https://www.sweethome3d.com), import the .sh3d file. Its levels become floors and its rooms come in with their real shapes and ceiling heights. Lights named after a room and a spot go straight there. Plans need Sweet Home 3D 5.3 or newer; a plan with walls but no rooms comes in as one room per floor.
5. **Put it in a room:** tap a light and pick a room and a spot: **around the ceiling** (cove), **around the floor** (toe kick or baseboard), **under the cabinets**, **behind the TV** or **up the stairs**, plus which wall. The light jumps to that spot at the right height.

If a light's name mentions a room and a spot, like "Kitchen cabinets" or "Bedroom cove", the panel puts it there by itself the first time it sees it.

For streamed Big shows, indoor layouts add two views: **Floor by floor** (each floor seen from above, side by side, so upstairs doesn't land on top of downstairs) and **Around the room** (effects chase around the walls of each room).

My house is saved on the panel, so every phone and PC sees the same layout.

---

## Big show

![Your whole house, one big display](promo/feature-2-layout.jpg)

Big show treats your whole house as one big screen. Pick **Big show** in the menu, or press **▶ Big show** in My house.

![Big show](guide/show.jpg)

1. Choose where it **Runs on** (see [Native or streamed](#native-or-streamed-how-your-lights-are-driven)):
   - **⚡ Each controller** (the default): every controller runs the WLED version of the effect on its own lights, sized to however many LEDs it has. Almost no WiFi use, it keeps going if the panel's computer is off, and it works with any number of controllers. Each prop runs its own copy, so the effect doesn't flow from prop to prop. You don't even need to place your lights in My house for this: without a layout it runs on every controller.
   - **📡 Panel streams:** the panel draws one picture across the whole house and sends every pixel, so effects flow from prop to prop. Heavy on WiFi, and the panel's computer has to stay on.
   Open **Which lights** to leave some controllers out, such as lights inside the house while the outside runs a show. Untick them once and every Big show leaves them alone, including ones started from a scene, a schedule or Music. The only exception is a scene you aimed at chosen lights: it uses the lights you picked for it. New controllers are ticked when you add them. Unticking a light during a streamed show hands it back to its own effect within a few seconds. During a native show, it keeps the effect until you change it.
2. Pick a source:
   - **Built-in:** rainbow sweep, color wave, candy stripes, color wipe, spotlight, plasma, ripples, radar, fire, snowfall, twinkle, bouncing ball and rising bands all run natively (each one uses the closest WLED effect, such as Plasma, Ripple, Fire 2012 or Twinklefox). The ♪ sound effects are always streamed. Pick **Colors** from any theme.
   - **My effects:** animations you made in [Create](#create). Always streamed.
   - **Follow a master:** whatever one controller is playing (a 2D matrix effect looks best) is stretched across all the others. Always streamed.

   If you pick **⚡ Each controller** with something that can only be streamed, an orange line says so and why, and the show streams instead.
3. For streamed shows, choose **Front view** (the effect plays across the front of the house) or **Top-down** (across the yard). Indoor layouts also offer **Floor by floor** and **Around the room** (see [Indoor lights](#indoor-lights-rooms-and-floors)).
4. Adjust **Speed**, **Intensity**, **Size** (streamed only) and **Brightness**. Changes apply live: in native mode each change is one short command per controller.
5. Press **Start**. The badge shows **⚡ Native** or **📡 Streaming**.

**☆ Save as scene** saves the current settings as a [scene](#scenes), so you can play it again from Home, put it in a playlist or run it from a schedule. With **⚡ Each controller** picked, the scene lets the panel decide: it runs on the controllers whenever it can. With **📡 Panel streams** picked, it always streams.

Press **Stop** (or **■ Stop big show** on Home) to end it. After a streamed show, your controllers go back to their own effects a few seconds later. After a native show, they keep showing the effect until you change them.

**Keeping native shows in step:** when a native show starts, the panel gives every controller the same effect clock, so the same effect moves together on every prop. Controller clocks drift apart very slowly, so the panel lines them up again every minute (a tiny message). Press **⟳ Re-sync** to line them up right away. Random effects such as twinkle and fire still sparkle differently on each controller, which is normal.

![A Big show running, panel hidden](guide/showfront.jpg)

**Good to know:** during a streamed show, the panel draws every frame and streams it to your controllers 30 times a second (using WLED's DDP protocol). The computer running the panel has to stay on, but the browser can be closed. Presets saved before version 2.3 keep streaming, as they always did. They are scenes now: open one on the Scenes page and untick **Always stream it from the panel** to let it run on the controllers.

---

## Create

Pick **Create** in the menu. The 3D house becomes a canvas where you paint individual LEDs.

![Create](guide/create.jpg)

- **Tools:** Brush, Eraser, **Fill prop** (colors a whole light) and **Pick** (picks up a color from an LED). Choose a color and brush size.
- **Frames:** an animation is a list of pictures. **+ Blank** or **Copy** adds a frame. Set how long each frame shows and how long it fades in from the one before.
- **Quick start** fills in the frames for you from a pattern: chase, alternate, twinkle or wipe.
- **Ctrl+Z** undoes, **Space** plays.
- Tick **Show on my lights** to see your painting on the real lights while you work.
- Name it and press **Save effect**. Play it later from **Big show > My effects**.

### Library: your effects and sharing

The **Library** tab holds the effects you've painted.

- **▶** plays one on your lights, **✎** opens it to edit, and **☆** saves it as a [scene](#scenes), so it's one tap from Home, can go in a playlist and can run from a schedule.
- Presets and playlists used to live here. They are [scenes](#scenes) now, on their own page.
- **Share:** **Export everything** saves your effects and scenes in a `.json` file (⇪ on one effect saves just that one). **Import a file** loads one from someone else, including files from older versions. Drawings are fitted onto your house by where the LEDs sit, so they work even if your house is different. Scenes that only make sense in your own house (What's on now, WLED presets) and which lights a scene uses stay at home.

---

## Matrix panels: pictures, GIFs and 2D effects

If one of your controllers drives an LED matrix (a grid of pixels, like a sign or a panel in a window), it gets a **🖼 Matrix** tab. **🖼 Matrix & GIFs** in the sidebar takes you straight there (if you have more than one matrix, it asks which).

> **First, tell WLED it's a matrix.** In WLED open **Config > 2D Configuration**, choose **2D Matrix**, enter the panel's width and height in LEDs and where the first LED is, and save. Until then the Matrix tab shows a button that opens that page.

![The Matrix tab playing a picture on the controller](guide/matrix.jpg)

At the top is a live view of the grid, what's playing, and how it's playing.

### On the controller or streamed

Pictures can play two ways, just like [native and streamed effects](#native-or-streamed-how-your-lights-are-driven):

| Pictures run | What happens | Good to know |
|---|---|---|
| **⚡ On the controller** | The panel fits the picture to your matrix, saves it on the controller as a small GIF, and turns on WLED's **Image** effect. | Plays by itself, keeps going when the panel is closed, and uses no WiFi while it plays. Needs WLED 0.15 or newer on an ESP32. |
| **📡 Streamed** | The panel plays the picture and sends the pixels to the matrix. | Works on any WLED matrix, ESP8266 included, but the panel's computer has to stay on. |
| **Auto** (default) | On the controller when it can, streamed when it can't. | The green or orange box says which it picked, and why if it had to stream (old WLED, ESP8266, or not enough room). |

**Speed** makes GIFs play faster or slower. **✕ Take it off** switches the matrix back to a plain color; **■ Stop** ends a stream.

### Pictures & GIFs

- **⬆ Upload picture or GIF**: pick one or more PNG, JPG, WebP or GIF files. Animated GIFs keep their animation. Big pictures are shrunk on the way in.
- **🔗 From a link**: paste the address of a picture (right-click it and copy the image address).
- **Fit** decides what happens when the picture isn't the shape of your matrix: **Fill** crops the edges, **Whole picture** adds black bars, **Stretch** squashes it.
- Tap a picture to play it. ✎ renames it, ⤓ downloads it, 🗑 deletes it from the panel.

Small, bold pixel art looks best. A 32 × 16 matrix has 512 pixels, so a detailed photo turns into a blur.

**On the controller** (fold it open below the pictures) lists the GIFs saved on the controller, their size and the free space left. Play one with ▶ or delete it with 🗑. When the panel saves a new version of the same picture (for example with another Fit), it tidies up the old copy. Only one segment per controller can show a GIF at a time, and WLED shows the file's name as that segment's name while it plays.

### 2D effects

![WLED's 2D effects, grouped and described](guide/matrix-2d.jpg)

Every 2D effect your controller has, grouped into nature & fire, patterns & plasma, shapes & motion and sound reactive, with a line on what each one looks like. They run on the controller (⚡ native) and use the colors and palette from the other tabs. Speed and Intensity are on the **Effects** tab.

### Panel effects

![A holiday countdown drawn by the panel](guide/matrix-fx.jpg)

Effects the panel draws itself at your matrix's exact size and streams to it: **Clock**, **Holiday countdown** (Christmas, New Year, Halloween, 4th of July or Valentine's), **Fireworks**, **Starfield**, **Snow pile**, **Lava lamp**, **Rainbow swirl** and **Bouncing picture** (one of your pictures bouncing off the edges). They use the three colors from the **Color** tab, and **Amount** changes how busy they are.

**💾 Save as GIF** records 6 seconds of an effect into your pictures. Play it from **Pictures & GIFs** and it can run on the controller by itself. The clock and countdown can't be saved, because they change with the time.

### Get more

![Picture packs](guide/matrix-packs.jpg)

Free picture packs: **Christmas**, **Halloween**, **Celebrations** and **Loops & patterns**. They are original pixel art made for the panel. **Add all** puts a whole pack in your pictures, or tap one picture to add just that one. **↻ Check for new packs** looks on GitHub for packs added since your version came out.

To share pictures, **⤓ Save my pictures as a pack file** and send the file; the other person uses **⬆ Import a pack file**. Want more? Search the web for "pixel art GIF" plus your matrix size, and add what you find with **From a link** or **Upload**. Only use pictures you're allowed to.

---

## Map lights

Placing hundreds of LEDs by hand is tedious. **Map lights** uses a camera to find where every LED really is. It's optional: dragging lights around in My house is enough for most shows. Mapping helps with shapes that are hard to drag into place, like a mega tree, a wreath or windows with many corners.

Mapping takes three steps, shown at the top of the window: **Set up**, **Film the lights**, **Check and save**.

### 1. Set up

![Map lights, step 1](guide/map.jpg)

**Before you start:**

- 🌙 Wait until dusk or dark. Turn off porch and street-facing lights if you can.
- 📐 Stand back so the whole house fits in the picture.
- 🧱 Keep the camera still: use a tripod, or lean it on a car or fence.
- ⏱ It takes about 20 seconds. Your lights go back to normal afterwards.

Tick **Which lights to map**. Untick anything the camera can't see from where you stand, like the back yard or indoor lights. You can map those another time.

Then choose **How will you film?**:

- **Use this device's camera now:** easiest if the device can see the house, like a laptop or tablet on a tripod at the window. Phones only allow this on secure (https) pages or on the panel's computer itself.
- **Record a video with my phone:** works on any phone.

Press **Next**.

### 2. Film the lights

With **Record a video with my phone**:

![Map lights, step 2](guide/map2.jpg)

1. Get your phone in position outside, with the whole house in the picture.
2. Press **▶ Play pattern**. The lights go dark and a countdown starts.
3. Start recording **before the countdown ends**. Hold still while the lights flash: all on, then a burst of patterns, then all on again.
4. When the lights stop flashing, stop recording and pick the video: **🎥 Record now** on a phone, or **📁 Pick a video** if you filmed on another device.

Need more time to get outside? Open **Timing** and make the countdown longer. Use **Slow** for older phones or dim lights.

The video stays on your device. Only the light positions are sent to the panel.

### 3. Check and save

The panel shows what it found. Colored dots are LEDs the camera saw, and faint dots were filled in between them. Set **how wide the lights span** (in feet or meters) and **how high the lowest light is** off the ground so the sizes come out right, then save. Your lights appear in My house as **Camera mapped** pieces, and you can use the picture as your house photo.

---

## Schedules

Pick **Schedules** in the menu.

![Schedules](guide/sched.jpg)

**First, set your time zone and location** in the **Sunrise and sunset** box. Rough coordinates are enough. Type them, press **Use my location**, or **Copy from a controller** if you already set a location in WLED. Today's sunrise and sunset times show at the top.

Then press **+ New schedule**, or tap one of the **Ideas** to start from a template:

- **When:** at a time, or at sunrise, sunset, dawn or dusk, with an offset ("10 minutes before sunset").
- **Until** (optional): an end time to turn things off again ("off at 11 PM").
- **Days:** every day or chosen days.
- **Do this:** **Turn on a scene** (the usual choice), turn on as they were (with a brightness), turn off, set brightness, or stop the Big show. To run a Big show, a playlist or a WLED preset, make it a [scene](#scenes) first; **+ New scene** next to the scene list takes you there.
- **Which lights:** for a scene, **The scene's own lights** is ticked, so the schedule follows the scene. Untick it to pick other lights: all controllers, or chosen groups and controllers.

Each schedule has a switch to pause it, **Run now** to test it, and **Edit**. **Recent activity** at the bottom shows what ran and when.

Schedules run on the panel's computer, so it has to be on, but no browser needs to be open. You can also pause schedules from Home Assistant (see the next section).

---

## Home Assistant: scenes, lights and voice

The panel can show up in Home Assistant as a device called **WLED Panel**. Then Home Assistant automations, dashboards and voice assistants can turn on your [scenes](#scenes) and themes, and switch your groups, without opening the panel.

![Home Assistant](guide/ha.jpg)

It talks to Home Assistant through **MQTT**, the same way Zigbee2MQTT and many other add-ons do.

**Turn it on**

- **Running as the Home Assistant add-on:** nothing to set up if you have the **Mosquitto broker** add-on. The panel finds it and connects by itself. No Mosquitto yet? Install it from **Settings > Add-ons > Add-on store**, start it, add the **MQTT** integration when Home Assistant offers it, then restart the WLED add-on.
- **Running on a computer (or Docker):** open **Settings > Home Assistant** (or **Home Assistant** under Automate in the menu, with Advanced options on) and enter your broker: your Home Assistant address, port 1883, and a Home Assistant user name and password. Press **Connect**. Docker users can set `MQTT_URL` instead.

The page shows whether it is connected and how many entities it made. **Turn off** removes the panel from Home Assistant's view (its entities show as unavailable).

**What you get**

| In Home Assistant | What it does |
|---|---|
| A **scene** for each of your [scenes](#scenes) | Activate it to turn that scene on, exactly like tapping it in the panel. Save a scene and it appears in Home Assistant within a few seconds. Delete it and it goes away. |
| **Scene** picker | All your scenes in one list, showing the one that's on. **None** stops a running show or scene playlist. |
| **Theme** picker | Every holiday, season and occasion theme (the Themes page), put on every controller using the theme's first look. |
| A **light** for each group, plus **All lights** | On/off, brightness and color for the whole group. Its **effect** list holds the themes, so you can put Christmas on just the roofline. |
| A **switch** for each schedule | Pause a schedule from Home Assistant, for example while you're on vacation. |
| **Give way to other apps** switch | The same setting as on Home (see [Giving way](#giving-way-to-xlights-falcon-player-and-other-apps)). |
| **Stop show** and **Find controllers** buttons | Same as in the panel. |
| **Now playing**, **Driving**, **Controllers online**, **Giving way** | Status you can show on a dashboard or use in automations. Driving is Idle, Native, Streamed or Mixed ([what that means](#native-or-streamed-how-your-lights-are-driven)). If a scene couldn't start, Now playing says why in its `last_error` attribute. |

**Examples**

- **Voice:** expose the scenes and lights to your assistant (**Settings > Voice assistants > Expose**), then say "Hey Google, activate Candy cane" or "turn on Roofline". Give an entity a shorter **alias** there if the name is long.
- **A Big show at sunset** (an automation, edit in YAML):

  ```yaml
  triggers:
    - trigger: sun
      event: sunset
  actions:
    - action: scene.turn_on
      target:
        entity_id: scene.wled_panel_candy_cane
  ```

- **A team theme on game day.** Sports teams aren't in the Theme list (there are over 150), but any theme can be set by name. The panel shows the exact topic on its Home Assistant page:

  ```yaml
  actions:
    - action: mqtt.publish
      data:
        topic: wledpanel/<your panel id>/theme/set
        payload: Kansas City Chiefs
  ```

Good to know:

- Commands from Home Assistant follow the same rules as schedules: a controller that another app (xLights, FPP) is streaming to is left alone and catches up when that app stops.
- The panel's entities are separate from Home Assistant's own WLED integration, which keeps working for single controllers.
- Schedules in the panel and automations in Home Assistant can both be used. If they fight over the same lights, the last one to run wins.

---

## Health

Pick **Health** in the menu (with [Advanced options](#advanced-options) on) to see how every controller is doing. A red dot next to Health means something needs a look.

![Health](guide/perf.jpg)

For each controller, it shows free memory, frame rate against its target, WiFi signal, power draw against WLED's power limiter, uptime and restarts, and storage, with one-hour charts. Problems are explained in plain language with a suggestion, for example that weak WiFi can make big shows and audio sync stutter. A light that is off shows **Off** for frame rate and one showing a solid color shows **Still**: WLED barely redraws then, so a low number there is normal and is not flagged.

**🩺 Troubleshoot** (in the menu, or the button at the top of Health) turns all of this into plain-language answers: which controller stopped responding and since when, weak WiFi, a controller that keeps dropping off, a frame rate that can't keep up, another app (xLights, Falcon Player...) playing to a controller, and schedules that didn't run, failed, only reached some lights, or can't run because your location isn't set. Each one says what it means and what to try, with a button to the right screen.

At the bottom, **📋 Copy details for a bug report** copies a summary to paste into a GitHub issue: panel version, each controller's board, WLED version, WiFi, memory and frame rate, your schedules, and what Troubleshoot found. Controllers and schedules are called "Controller 1", "Schedule 1"... unless you tick **Include the names**. Network addresses, passwords and your location are never included. **Report it on GitHub** opens a new issue with the details filled in.

---

## Backups

Open **Settings > Backups**.

![Backups](guide/backup.jpg)

- **+ Back up now** saves every controller's settings, saved presets and current look, plus the panel's own setup (controllers, groups, My house, effects, scenes, schedules).
- **What changed** compares a backup with how things are now.
- **Restore** puts back any part on any controller. Restoring settings restarts the controller, like WLED's own restore page. The panel backs up the current state first, so you can undo a restore.
- **Automatic backups** are taken once a day, and before the panel changes a controller's settings (renaming, audio sync). The newest 40 are kept, plus any you mark **☆ Keep**.
- **⇩** downloads a backup as a file. **Import file** loads one back in.

**Tip:** take a backup before you start experimenting.

---

## Remote access and password

Open **Settings > Remote access and password**.

![Remote access](guide/remote.jpg)

**Please don't open a port on your router** for the panel or your controllers. To use the panel away from home, use [Tailscale](https://tailscale.com/download), which is free for personal use:

1. Install Tailscale on the computer running the panel and sign in.
2. Install the Tailscale app on your phone and sign in with the same account.
3. Open `http://<the computer's Tailscale address>:8790`. The address appears on this page once Tailscale is running.

**Password:** set a user name and password here. By default, it's only asked for from outside your home network, so people at home aren't bothered. Choose **Always** to require it everywhere.

---

## Troubleshooting

| Problem | Try this |
|---|---|
| A controller doesn't appear | Use **Find controllers**. If it still doesn't show up, use **+ Add > Add by IP address**. Make sure the computer and the controller are on the same network (not a guest network). |
| A controller shows as offline | Open **🩺 Troubleshoot**: it says since when and what to try. Check it has power and WiFi. Open its IP address in a browser to check WLED itself responds. |
| A phone can't open the panel | Use the computer's IP address, not `localhost`, and make sure the phone is on the home WiFi. On Windows, check your WiFi is set as a **Private** network: the installer only opens the firewall for private networks. On a Mac, check WLED Panel is allowed under **System Settings > Privacy & Security > Local Network**. |
| Tips keep popping up, or I want them back | **Hide all tips** on any tip turns them off. **?** turns them back on or replays them. |
| No sound-reactive effects are listed | The controller needs a WLED build with AudioReactive. If it has one, close the controller and open it again after a few seconds; busy controllers sometimes answer slowly. |
| Music is laggy | Use **📡 Streamed** in Music. Avoid multicast on WiFi. |
| Lights stutter, freeze or drop out during a show | Too much is being streamed for your WiFi. Check the chip on Home: run Big show on **⚡ Each controller**, or use **⚡ Native** in Music. |
| xLights or Falcon Player shows lag while the panel is running | Check the chip on Home says **🎬 Giving way** while the show plays (tap it, and make sure **Give way to other apps** is ticked). Stop any Big show or ♪ effect that streams to the same controllers, and run only one copy of the panel. |
| My changes don't show on a controller | Its card probably says **📡 Streamed**. Open it and press **Stop the stream**, or stop the Big show. |
| Grouping, spacing or reverse don't change what I see | They only change effects the controller runs itself. If the controller is being streamed (orange note at the top of its page), press **Stop the stream** first. |
| Native effects on different props are out of step | Press **⟳ Re-sync** in Big show. Make sure all the controllers have the same effect, speed and segments. |
| Music won't start | Open the panel at `http://localhost:8790` on the panel's computer itself. Browsers block sound capture from other addresses. |
| Big show doesn't light something | Check it's placed in My house, ticked in the list, and its controller is online. |
| Map lights finds no lights | Film at dusk or later, hold the camera still, start recording before the countdown ends, and keep recording until the flashing stops. Try **Slow** in Timing. |
| Schedules didn't run | **🩺 Troubleshoot** says why (panel not running or asleep, no location for sunset times, lights removed). The panel's computer must be on and awake. Check the time zone in Schedules. |
| The Matrix tab is missing | The controller isn't set up as a 2D matrix. In WLED open **Config > 2D Configuration**, choose **2D Matrix**, enter the size and save, then open the controller again. |
| A picture plays streamed instead of on the controller | Read the orange box: on-controller pictures need WLED 0.15 or newer on an ESP32, and room on the controller. Delete old GIFs under **On the controller**. |
| A picture looks shifted, mirrored or scrambled | Check the start corner, serpentine and panel settings in WLED's **2D Configuration**. If only **📡 Streamed** pictures are scrambled, tick **Use LED map** ("Respect LED maps") under WLED's **Config > Sync Interfaces > Realtime**; it's on by default. |
| Something went wrong after a change | **Backups > Restore** the last good backup. |

---

## Sending feedback

Ideas and bug reports are very welcome. The quickest way: **🩺 Troubleshoot > Copy details for a bug report**, then **Report it on GitHub**. Or [open an issue on GitHub](https://github.com/MatWraps/WLED-Control-Panel/issues/new/choose) and include:

- What you tried to do, and what happened.
- Anything confusing, or that took more taps than it should.
- Features you expected and didn't find.
- Your setup: number of controllers, WLED version, ESP32 or ESP8266, and the computer running the panel.
- Screenshots help a lot. For crashes, the `panel.log` file from [the setup folder](#where-your-setup-is-kept) helps too.

Please don't post a backup file publicly: it contains details of your home network, such as your WiFi name and controller addresses.

![Everything in WLED Control Panel](promo/feature-5-everything.jpg)
