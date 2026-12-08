# Skyrim Runner mod

This mod records your treadmill runs while you play Skyrim VR and posts them to your Skyrim Runner site. It has two parts, installed together:

- a game plugin (`SkyrimRunner.dll`) that notes where you walk and fight, and shows short messages in the headset;
- a helper program (`SkyrimRunnerHelper.exe`) that reads your treadmill over Bluetooth, matches it with the game, and uploads each finished run. The plugin starts the helper for you. The helper only reads from the treadmill. It never sends it any commands.

## What you need

- Skyrim VR 1.4.15
- SKSE VR 2.0.12
- Address Library for VR
- Bluetooth turned on in Windows
- A Bluetooth treadmill that supports FTMS, with a name that starts with the `name_prefix` in `config.ini` (`HZ_` by default)

## Install

1. Build the package (see "Building the package" below) or get `SkyrimRunner-0.1.0.zip`.
2. In Vortex, open Mods, then Install From File, and pick the zip.
3. Enable the mod and deploy.

The zip puts two files in your game folder:

- `SKSE\Plugins\SkyrimRunner.dll`
- `SKSE\Plugins\SkyrimRunner\SkyrimRunnerHelper.exe`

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

Keep each comment on its own line starting with `;`. A comment after a value on the same line makes that value unreadable, so the default is used instead.

## Optional game settings

These go in a `[game]` section of the same `config.ini`. Only the plugin reads them.

```
[game]
god_mode = off
volume_boost = 4
```

- `god_mode`: God mode is on at every game load. Set `god_mode = off` (or `false`, `0` or `no`) to turn it off.
- `volume_boost`: How much louder Skyrim's own audio is, from 1 to 8. The default is 4. A value of 1 means no boost, and anything outside 1 to 8 is clamped to that range. A limiter keeps loud moments from clipping.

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
- `helper.log`: the helper's log. It rotates, and is moved to `%LOCALAPPDATA%\SkyrimRunner\helper.log` if it can't be written here.
- `status.json`: the latest message for the headset.
- `sessions\`: what the game recorded. Files older than 30 days are deleted.
- `outbox\`: runs the site hasn't accepted yet. They are retried.
- `outbox\rejected\`: runs the site refused.
- `open-run.json`: a checkpoint of a run in progress. If the helper stopped early, the next launch uploads the run.

The plugin checks about once a minute that the helper is running and starts it again if it isn't.

## Building the package

You only need this if you are building the mod yourself. You need Visual Studio 2022, CMake, vcpkg (`VCPKG_ROOT`), and the helper's Python environment in `mod\helper\.venv`. From any folder, run:

```
powershell -File mod\build-mod.ps1
```

It builds the plugin, runs its tests, builds the helper (and checks it with its self-test), and writes `mod\dist\SkyrimRunner-<version>.zip`. If any step fails, it stops with an error and writes no zip. The version comes from the plugin's CMake project version.
