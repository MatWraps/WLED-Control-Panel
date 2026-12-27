# Changelog

## 2.17.2

A small fix for controllers updated to [WLED 16.1](https://github.com/wled/WLED/releases/tag/v16.1.0).

### What changed
- **Deleting pictures works on WLED 16.1.** WLED 16.1 added protection against websites sending commands to your lights, and it also refused the panel when it deleted a picture or GIF saved on a matrix controller. The panel now identifies itself the way WLED expects. This also fixes the automatic clean-up of older copies of a picture, which could slowly fill the controller's storage.

Older WLED versions work as before.

## 2.17.1

Two fixes for lights with their own microphone when Music Assistant or this computer's sound plays ([#29](https://github.com/MatWraps/WLED-Control-Panel/issues/29)). Thanks to @uefigs139 for testing on a real light and finding both.

### What changed
- **PDM microphones are recognized.** A light with a PDM mic whose sound sync was Off now goes back to **Send** when the music stops, like other lights with a mic. It also shows "has mic" in the panel.
- **The "needs a restart" warning works.** The panel was looking for WLED's message in the wrong place, so the warning never showed. It now appears if a light still isn't connected 20 seconds after the sound starts, since WLED often connects by itself before that. If the light connects later, the warning goes away.

## 2.17.0

A free holiday effects pack: new looks for Christmas, New Year's Eve, Halloween and more, made to work on permanent / soffit puck lights.

### What changed
- **New looks** for the color choices you already have, each marked **New** in Themes. Christmas: Fairy lights, Santa's sleigh, Stacking presents, Old blinker string, The Grinch sneaks by, Jingle bells, Ornaments, Snowball fight, Gift wrap. New Year's Eve: Countdown bar, Camera flashes, Champagne bubbles, Rocket launch, Ball drop, Midnight strike, plus Confetti and Party pulse. Halloween: Bats, Ghosts drifting, Bubbling cauldron, Trick-or-treat march, The watcher, Creeping fog, Pumpkin patch, Haunted windows.
- **Two new Halloween color choices:** Ghostly and Toxic slime.
- **More for other holidays:** new looks for Valentine's Day, St. Patrick's Day, Easter, 4th of July, Thanksgiving and Hanukkah, and Game day looks for every sports team.
- **Made for puck lights.** Set a controller's LED style to "Permanent / soffit" (Device tab) and each look uses a version made for lights a foot apart: slower, bulb by bulb, short comet tails. Looks marked 🔘 are made for pucks.
- **Direction.** Pick which way moving looks run: left to right, right to left, or from the middle out. A strip you reversed in WLED because it's wired backwards stays right.
- **Ready-made nights.** Christmas night, New Year's Eve night and Halloween night change look every 5 minutes. Press **Save & play**, then pick it in Schedules to run it every evening.
- **Preview on my house first.** Tick it in a Themes category and a look plays on My house (and as strips of your own lights) before anything is sent. Press **Send to lights** when you like it.

## 2.16.0

- Runs WLED Control Panel 2.16.0. See the release notes on GitHub.

## 2.15.1

- Runs WLED Control Panel 2.15.1. See the release notes on GitHub.

## 2.15.0

- Runs WLED Control Panel 2.15.0. See the release notes on GitHub.

## 2.14.0

- Runs WLED Control Panel 2.14.0. See the release notes on GitHub.

## 2.13.1

- Runs WLED Control Panel 2.13.1. See the release notes on GitHub.

## 2.13.0

- Runs WLED Control Panel 2.13.0. See the release notes on GitHub.

## 2.12.1

- Runs WLED Control Panel 2.12.1. See the release notes on GitHub.

## 2.12.0

- Runs WLED Control Panel 2.12.0. See the release notes on GitHub.

## 2.11.0

- Runs WLED Control Panel 2.11.0. See the release notes on GitHub.

## 2.10.1

- Runs WLED Control Panel 2.10.1. See the release notes on GitHub.

## 2.10.0

- Runs WLED Control Panel 2.10.0. See the release notes on GitHub.

## 2.9.0

- Runs WLED Control Panel 2.9.0. See the release notes on GitHub.

## 2.8.0

- Runs WLED Control Panel 2.8.0. See the release notes on GitHub.

## 2.7.0

- Runs WLED Control Panel 2.7.0. See the release notes on GitHub.

## 2.5.1

- Runs WLED Control Panel 2.5.1. See the release notes on GitHub.

## 2.5.0

- Runs WLED Control Panel 2.5.0. See the release notes on GitHub.

## 2.3.0

- Runs WLED Control Panel 2.3.0. See the release notes on GitHub.

## 2.2.0

- Runs WLED Control Panel 2.2.0. See the release notes on GitHub.

## 2.1.0

- Runs WLED Control Panel 2.1.0. See the release notes on GitHub.

## 2.0.0

- First Home Assistant add-on release, running WLED Control Panel 2.0.0.
