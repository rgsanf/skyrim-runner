#pragma once
// God mode on every load (config.ini [game] god_mode; fmt_::GodModeWanted).
//
// Route (Task 5 ruling): the game's own god-mode flag, the bool the console's tgm
// flips and RE::PlayerCharacter::IsGodMode() reads (SE id 517711, in the VR
// address library). It's read first and only ever set to true, so nothing is
// toggled. No console command and no script runs.
namespace sr {

// Game main thread only: the SKSE task that applies a load event's config.ini
// settings, after a kPostLoadGame that loaded a game or a kNewGame (never at
// kDataLoaded, where no game is loaded). wanted comes from fmt_::GodModeWanted.
// Wanted and off: sets the flag and logs "god mode on". Wanted and already on:
// logs "god mode already on". Not wanted: leaves god mode as it is (never turns
// it off) and logs one line. When it can't act, logs one line saying why and
// leaves the game alone. If the flag's byte is ever anything but 0 or 1, the
// address is refused (GodModeGuard): logged once, never written this session.
// Never throws.
void EnsureGodMode(bool wanted) noexcept;

}  // namespace sr
