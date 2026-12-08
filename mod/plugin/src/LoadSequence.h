#pragma once
// Pure, CommonLib-free: shared by the plugin and the unit tests.
#include <cstdint>

namespace sr {

// Orders the config.ini results of load events (kDataLoaded, kPostLoadGame,
// kNewGame). Each event takes a number from Next(); a worker reads config.ini for
// it, and when the settings come back, Accept says whether they may be applied.
// Results that come back in order all apply. One older than a result already
// applied is refused, so if back-to-back events' results come back out of order,
// the last load event still wins. If a newer read never comes back, an older
// result still applies. Not thread-safe: one owner thread (the game thread).
class LoadSequence
{
public:
	std::uint64_t Next() noexcept { return ++_issued; }

	bool Accept(std::uint64_t load) noexcept
	{
		if (load == 0 || load > _issued || load <= _applied)
			return false;
		_applied = load;
		return true;
	}

private:
	std::uint64_t _issued{ 0 };
	std::uint64_t _applied{ 0 };
};

}  // namespace sr
