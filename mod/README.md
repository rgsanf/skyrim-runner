# Skyrim Runner mod

This mod records your treadmill runs while you play Skyrim VR and posts them to your Skyrim Runner site. It has two parts, installed together:

- a game plugin (`SkyrimRunner.dll`) that moves your character while the belt moves, at 1.5 times the belt's speed by default (see `belt_speed_scale`); notes where you walk and fight, and the name of each enemy you kill (so the site can list "2 Wolves · 1 Frost Troll"); and shows short messages in the headset;
- a helper program (`SkyrimRunnerHelper.exe`) that reads your treadmill over Bluetooth, matches it with the game, and uploads each finished run. The plugin starts the helper for you. The helper only reads from the treadmill. It never sends it any commands.

## What you need

- Skyrim VR 1.4.15
- SKSE VR 2.0.12
- Address Library for VR
- The Microsoft Visual C++ 2015–2022 Redistributable (x64). Most PCs already have it. If the plugin doesn't load, install it from Microsoft.
- Bluetooth turned on in Windows
- A Bluetooth treadmill that supports FTMS, with a name that starts with the `name_prefix` in `config.ini` (`HZ_` by default)

## Install

1. Build the package (see "Building the package" below) or get `SkyrimRunner-0.3.4.zip`. To upgrade, remove the old version in Vortex first, then install the new zip.
2. In Vortex, open Mods, then Install From File, and pick the zip.
3. Enable the mod and deploy.

The zip puts two files in your game folder:

- `SKSE\Plugins\SkyrimRunner.dll`
- `SKSE\Plugins\SkyrimRunner\SkyrimRunnerHelper.exe`

## Updating the mod

Close the helper before you update or reinstall the mod in Vortex. The helper keeps running after you quit the game, and Windows can't replace a program while it runs.

The helper closes by itself a minute or two after you quit the game, once the last run is uploaded or saved for later. To close it right away, open Task Manager, go to the Details tab, and end every `SkyrimRunnerHelper.exe` there (there are usually two). The helper has no window or tray icon. A run that was still open is uploaded the next time the helper starts.

## One-time setup

1. Start Skyrim VR once. The helper creates `config.ini` the first time it runs. It lives in your Documents folder (OneDrive may redirect it):

   `Documents\My Games\Skyrim VR\SKSE\SkyrimRunner\config.ini`

   It starts out like this:

   ```
   [site]
   url = https://skyrim-runner.vercel.app
   upload_key =

   [treadmill]
   name_prefix = HZ_
   ```

2. Make up a long random upload key, at least 32 characters. A password manager's generator works well.
3. Put the key in `config.ini` after `upload_key =`.
4. On Vercel, open your project's Settings, then Environment Variables. Add `UPLOAD_TOKEN` with the same key, then redeploy the site.
5. Only change `url` if your site lives somewhere other than `https://skyrim-runner.vercel.app`.

Put each comment on its own line, starting with `;`. Never put a comment after a value on the same line: everything after the `=` counts as the value, the comment included. A comment after `upload_key` makes the site reject every upload, and a comment after `god_mode = off` leaves god mode on.

## Optional game settings

These go in a `[game]` section of the same `config.ini`. Only the plugin reads them.

```
[game]
god_mode = on
volume_boost = 4
belt_drives = on
belt_speed_scale = 1.5
```

- `god_mode`: God mode is on at every game load. Set `god_mode = off` (or `false`, `0` or `no`) to turn it off.
- `volume_boost`: How much louder Skyrim's own audio is, from 1 to 8. The default is 4. A value of 1 means no boost, and anything outside 1 to 8 is clamped to that range. A limiter keeps loud moments from clipping.
- `belt_drives`: While the belt moves, your character runs forward on their own, at the belt's speed times `belt_speed_scale`. Below 3.5 mph on the belt they walk. They stop when the belt stops, and within 2 seconds if the helper stops sending the belt's speed. Sprint doesn't change the speed. Every second the plugin checks how far your character really went and corrects the speed, so the game's state (sneaking, a drawn weapon, a VR quirk) can't throw it off; while you're stopped by a wall or a rock, it holds its last setting rather than pushing harder. While `belt_drives` is on you never stay sneaking: if the game puts you in sneak (a save made while sneaking, say), the plugin asks the game to stand you up with its own script command, `Actor.StartSneaking`, which ends sneaking. Driving pauses while a menu or conversation is open, while you're mounted or sitting, and after death. Set `belt_drives = off` (or `false`, `0` or `no`) to move with the thumbstick as before.
- `belt_speed_scale`: How many times the belt's speed your character moves, from 0.5 to 3. The default is 1.5, so 3 mph on the belt is 4.5 mph in Skyrim's own units. Skyrim's unit is real (70 units to a metre, which puts its people at life size), but its buildings and furniture are about 1.2 times real size: a farmhouse door is 2.5 m tall and a table 0.89 m. On top of that, motion looks slower than it is in a headset. 1 is the belt's exact speed in Skyrim's unit. Anything outside 0.5 to 3 is clamped to that range. The setting doesn't change walking in your room, which VRIK's `vrScale` sets.
- `belt_speed_test`: A blind test of which speed feels right, off by default. With `belt_speed_test = on`, every 40 seconds of walking the speed changes and the game shows a letter ("Skyrim Runner: speed C"). The letters A to F each stand for one of 1.25, 1.5, 1.75, 2, 2.25 and 2.5 times the belt's speed, shuffled each time the game starts, and after F it goes round again. Walk at one steady pace (2.5 to 3 mph works best), note which letters felt slow, right or fast, and `SkyrimRunner.log` says which value each letter was. While it's on, `belt_speed_scale` is set aside.

If the plugin can't read a value, it uses the default and says so in `SkyrimRunner.log`.

## Messages in the headset

Messages show up once a save has loaded, not at the main menu.

| Message | What it means |
|---|---|
| Skyrim Runner: treadmill connected | The helper found your treadmill. |
| Skyrim Runner: run started | The belt started moving. |
| Skyrim Runner: run saved, 2.54 mi | The run was uploaded. The number is the distance in miles. |
| Skyrim Runner: run saved, will post when online | The run is saved on your PC and will upload when the site can be reached. |
| Skyrim Runner: treadmill not connected, not recording | You have been on foot in the game for 2 minutes with no treadmill connected. |
| Skyrim Runner: treadmill disconnected | The treadmill dropped out for more than 10 seconds during a run. |
| Skyrim Runner: set the upload key in config.ini | There is no upload key yet. See "One-time setup". |
| Skyrim Runner: site rejected the run, see helper.log | The site refused the run. Check `helper.log` for the reason. |

## Files and logs

Everything is in `Documents\My Games\Skyrim VR\SKSE\SkyrimRunner\`:

- `config.ini`: your settings.
- `SkyrimRunner.log`: the plugin's log.
- `SkyrimRunner.1.log`: the plugin's log from the launch before, kept in case that one crashed.
- `helper.log`: the helper's log. It rotates, and is moved to `%LOCALAPPDATA%\SkyrimRunner\helper.log` if it can't be written here.
- `status.json`: the latest message for the headset.
- `sessions\`: what the game recorded. Files older than 30 days are deleted.
- `outbox\`: runs the site hasn't accepted yet. They are retried.
- `outbox\rejected\`: runs the site refused.
- `archive\`: a copy of every run the helper built (`<run id>.json`, the same data it uploads), written before the first upload attempt and kept forever. Nothing deletes these files.
- `open-run.json`: a checkpoint of a run in progress. If the helper stopped early, the next launch uploads the run.

The helper hands the belt's speed to the plugin through memory, not a file (`Local\SkyrimRunnerBelt`). Nothing is sent to the treadmill.

The plugin checks about once a minute that the helper is running and starts it again if it isn't. If the helper doesn't stay up after 3 starts in a row, the plugin tries only every 10 minutes, until it sees the helper running again.

## Building the package

You only need this if you are building the mod yourself. You need Visual Studio 2022, CMake, vcpkg (`VCPKG_ROOT`), and the helper's Python environment in `mod\helper\.venv`. From any folder, run:

```
powershell -File mod\build-mod.ps1
```

It builds the plugin, runs its tests, builds the helper (and checks it with its self-test), and writes `mod\dist\SkyrimRunner-<version>.zip`. If any step fails, it stops with an error and writes no zip. The version comes from the plugin's CMake project version.
