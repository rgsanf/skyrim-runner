#pragma once
// Pure, CommonLib-free: shared by the plugin and the unit tests.
#include <array>
#include <cstddef>
#include <cstdint>

namespace sr {

// Which death events record a kill. A death sends two TESDeathEvents for the dying
// actor: dying (dead == false) at the killing blow, then dead (dead == true) once it
// has finished dying. A kill by the player is recorded at the dying event. The dead
// event records it only if that actor's dying event wasn't recorded (in case a dying
// event never reaches the sink; unconfirmed in VR), so a kill is one kill line
// either way.
//
// The last kRemembered victims recorded at a dying event are remembered by FormID. A
// dead event for one of them records nothing and forgets it, so the same actor
// killed again (resurrected) counts again. If more than kRemembered kills come
// between an actor's dying and dead events, its entry has been overwritten and its
// dead event records a second kill: one extra line at worst, never a lost kill.
//
// One caller at a time: the death sink (BSTEventSource::SendEvent holds the source's
// lock while it calls its sinks).
class KillTracker
{
public:
	static constexpr std::size_t kRemembered = 16;

	// One death event. victim: the dying actor's FormID; dead: the event's dead flag;
	// byPlayer: the event's killer is the player (and the victim isn't). True: write a
	// kill line.
	bool OnDeath(std::uint32_t victim, bool dead, bool byPlayer) noexcept
	{
		if (!dead) {
			if (!byPlayer)
				return false;
			_ring[_next] = Entry{ victim, true };
			_next = (_next + 1) % kRemembered;
			return true;
		}
		for (auto& e : _ring) {
			if (e.used && e.victim == victim) {
				e.used = false;  // this death's dying event was recorded
				return false;
			}
		}
		return byPlayer;
	}

private:
	struct Entry
	{
		std::uint32_t victim{};
		bool used{};
	};

	std::array<Entry, kRemembered> _ring{};
	std::size_t _next{ 0 };
};

}  // namespace sr
