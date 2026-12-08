#pragma once
// Pure, CommonLib-free: shared by the plugin and the unit tests.
#include <cstdint>

namespace sr {

enum class GodModeStep : std::uint8_t
{
	TurnOn,     // the byte is 0: write 1
	AlreadyOn,  // the byte is 1: leave it
	Refuse,     // the byte isn't 0 or 1: don't write it, and log why (this once)
	Refused,    // refused earlier this session: don't write it, already logged
};

// What EnsureGodMode does with the god-mode flag's byte. The flag is a bool, so it
// can only hold 0 or 1; any other byte means the address may not be the flag (a
// wrong mapping), and writing there could corrupt some other .data byte. Then the
// address stays refused for the rest of the session, even if it reads 0 or 1 later.
// Game thread only (the load event's SKSE task).
class GodModeGuard
{
public:
	GodModeStep Check(std::uint8_t flagByte) noexcept
	{
		if (_refused)
			return GodModeStep::Refused;
		if (flagByte == 0)
			return GodModeStep::TurnOn;
		if (flagByte == 1)
			return GodModeStep::AlreadyOn;
		_refused = true;
		return GodModeStep::Refuse;
	}

private:
	bool _refused{ false };
};

}  // namespace sr
