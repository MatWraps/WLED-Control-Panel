# WLED Control Panel

One panel for all your WLED controllers, running inside Home Assistant.

## Open it

- From the **WLED** item in the Home Assistant sidebar (works through Home Assistant's own login and remote access, including the Home Assistant phone app).
- Or straight from any device on your home network at `http://<home-assistant-ip>:8790`.

On first start it scans your network for WLED controllers. Press **Scan** to look again, or **Add IP** for one it didn't find.

## Options

- **Extra networks to scan** (optional): controllers on another subnet or VLAN. Give the first three parts of the address, comma-separated, for example `192.168.20,10.0.0`. Discovery already covers the network Home Assistant is on.

## Good to know

- The add-on uses the host network so it can find controllers and stream Big show / music effects to them over UDP (DDP and WLED sync).
- Your controllers, groups, layout, schedules and panel backups are stored in the add-on's data folder and are included in Home Assistant backups.
- **Scenes, lights and voice in Home Assistant**: with the **Mosquitto broker** add-on installed, the panel shows up as a device called **WLED Panel** with a scene for each Big show preset and playlist, Scene and Theme pickers, a light for each group, a switch per schedule, and status sensors. Use them in automations, dashboards and voice assistants. It connects by itself; see **Home Assistant** in the panel's menu for its status. If you install Mosquitto after the panel, restart this add-on.
- Schedules and Big shows keep running as long as Home Assistant is on, so you no longer need a PC left on.
- **Music Assistant**: open **Music**, choose **Music Assistant** under *Listen to* and Save. The panel appears in Music Assistant as a speaker called *WLED lights*. Play to it, or group it with your speakers, and the lights dance to the music. No browser has to stay open. Music Assistant's Sendspin provider must be on (it is by default in 2.7 and newer).
- **PC audio** (music from the computer's mic or sound) needs a secure page: use it from a computer browser through Home Assistant over `https`, or keep using the desktop app for that.
- The panel's own password (🔒 Remote access) is skipped for people coming in through the Home Assistant sidebar, because Home Assistant already signed them in. It still applies to the direct `:8790` address from outside your home network.
- Moving from the desktop app? In the old app open **Backups**, press **+ Back up now** (leave the panel setup ticked), and download it with ⬇. In the add-on open **Backups**, press **⇩ Import file**, pick that file, then restore it with the panel setup ticked.
