#include "GodMode.h"

#include "GodModeGuard.h"

#include <cstdint>
#include <exception>
#include <format>
#include <string>

namespace sr {

namespace {

// ---- The god-mode flag in Skyrim VR 1.4.15 ------------------------------------------
//
// One bool in SkyrimVR.exe's .data: SE id 517711, the flag CommonLibVR's
// PlayerCharacter::IsGodMode() reads (RELOCATION_ID(517711, 404238)). The VR
// address library (Data\SKSE\Plugins\version-1-4-15-0.csv, line 19696) maps it to
// 0x2FFFDEA. It's the only id this route resolves: a failed id lookup ends the game
// (stl::report_and_fail), so it's resolved only on the runtime that csv is for.
//
// Why setting the bool should be all god mode needs: the game's own setter,
// PlayerCharacter::SetGodMode (SE id 39424, VR 0x6C3890, csv line 4492), fits in
// 16 bytes (the library's next function, id 39425, starts at 0x6C38A0, line 4493)
// and has no unwind entry: a leaf with no stack frame and no calls, room to store
// the flag and little else (a tail jump at most). Its bytes can't be checked on
// disk (SkyrimVR.exe's .text is SteamStub-encrypted), so the headset test
// confirms it. The game consults god mode when damage lands (CommonLibVR:
// kProtectedByGodMode actor values can't drop while it's on), so a flag set
// between frames takes effect from the next hit.

// The flag's byte, or nullptr with why set. A bool holding anything but 0 or 1 can't
// be read as a bool safely, so it's read (and written) as a byte.
std::uint8_t* GodModeFlag(std::string& why)
{
	if (!REL::Module::IsVR()) {
		why = "not Skyrim VR";
		return nullptr;
	}
	const auto& game = REL::Module::get();
	if (game.version() != REL::Version{ 1, 4, 15, 0 }) {
		why = std::format("the flag's address library id is checked for Skyrim VR 1.4.15, not {}", game.version().string("."));
		return nullptr;
	}
	// IsGodMode()'s ids (SE, AE); VR resolves the SE id through the csv.
	const REL::Relocation<bool*> flag{ RELOCATION_ID(517711, 404238) };
	const auto data = game.segment(REL::Segment::data);
	if (flag.address() < data.address() || flag.address() >= data.address() + data.size()) {
		why = "the flag's address isn't in SkyrimVR.exe's data section";
		return nullptr;
	}
	return reinterpret_cast<std::uint8_t*>(flag.get());
}

GodModeGuard g_guard;  // game thread only: EnsureGodMode

void LogNotOn(const char* why) noexcept
{
	try {
		spdlog::warn("god mode not turned on: {}", why);
	} catch (...) {
	}
}

}  // namespace

void EnsureGodMode(bool wanted) noexcept
{
	try {
		if (!wanted) {
			spdlog::info("god mode: turned off in config.ini (god_mode), left as it is");
			return;
		}
		if (!RE::PlayerCharacter::GetSingleton()) {
			LogNotOn("no player");
			return;
		}
		std::string why;
		std::uint8_t* const flag = GodModeFlag(why);
		if (!flag) {
			LogNotOn(why.c_str());
			return;
		}
		const std::uint8_t byte = *flag;
		switch (g_guard.Check(byte)) {
		case GodModeStep::TurnOn:
			*flag = 1;
			spdlog::info("god mode on");
			return;
		case GodModeStep::AlreadyOn:
			spdlog::info("god mode already on");
			return;
		case GodModeStep::Refuse: {
			const auto refused = std::format(
				"the flag's byte reads 0x{:02X}, not 0 or 1, so its address may be wrong; it isn't written this "
				"session (logged once)",
				byte);
			LogNotOn(refused.c_str());
			return;
		}
		case GodModeStep::Refused:
			return;  // logged at the first refusal
		}
	} catch (const std::exception& e) {
		LogNotOn(e.what());
	} catch (...) {
		LogNotOn("unexpected exception");
	}
}

}  // namespace sr
