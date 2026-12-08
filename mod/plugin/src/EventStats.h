#pragma once
// Pure, CommonLib-free: shared by the plugin and the unit tests.
//
// What the hit and death sinks saw. A run that records no hit or kill lines could
// mean no hit landed, or that the events didn't arrive or didn't pass the sinks'
// checks; these counts in SkyrimRunner.log tell those apart. The sinks only add to
// relaxed atomics (game thread: no lock, no log); the writer thread takes the counts
// and logs them (SessionWriter::CountEvent).
#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <format>
#include <string>

namespace sr {

enum class EventCount : std::uint8_t
{
	HitSeen,       // every TESHitEvent
	HitByPlayer,   // ...whose cause is the player
	HitRecorded,   // ...that became a hit line (the target is another actor)
	DeathDying,    // every TESDeathEvent with dead == false (the killing blow)
	DeathDead,     // every TESDeathEvent with dead == true (finished dying)
	KillRecorded,  // kill lines (KillTracker)
};
inline constexpr std::size_t kEventCountKinds = 6;

struct EventCounts
{
	std::uint64_t hitSeen{};
	std::uint64_t hitByPlayer{};
	std::uint64_t hitRecorded{};
	std::uint64_t deathDying{};
	std::uint64_t deathDead{};
	std::uint64_t kills{};

	[[nodiscard]] bool Any() const noexcept
	{
		return (hitSeen | hitByPlayer | hitRecorded | deathDying | deathDead | kills) != 0;
	}

	EventCounts& operator+=(const EventCounts& o) noexcept
	{
		hitSeen += o.hitSeen;
		hitByPlayer += o.hitByPlayer;
		hitRecorded += o.hitRecorded;
		deathDying += o.deathDying;
		deathDead += o.deathDead;
		kills += o.kills;
		return *this;
	}
};

// Lock-free counters: Add from any thread, Take from one (the writer).
class EventCounters
{
public:
	void Add(EventCount kind) noexcept
	{
		_n[static_cast<std::size_t>(kind)].fetch_add(1, std::memory_order_relaxed);
	}

	// The counts since the last Take. Each counter is taken on its own, so an Add
	// racing with Take lands in this result or the next one, never in neither.
	EventCounts Take() noexcept
	{
		auto take = [this](EventCount kind) {
			return _n[static_cast<std::size_t>(kind)].exchange(0, std::memory_order_relaxed);
		};
		return EventCounts{
			.hitSeen = take(EventCount::HitSeen),
			.hitByPlayer = take(EventCount::HitByPlayer),
			.hitRecorded = take(EventCount::HitRecorded),
			.deathDying = take(EventCount::DeathDying),
			.deathDead = take(EventCount::DeathDead),
			.kills = take(EventCount::KillRecorded),
		};
	}

private:
	std::array<std::atomic<std::uint64_t>, kEventCountKinds> _n{};
};

// "events: hit seen 14, by player 9, recorded 9; death dying 2, dead 2, kills 2"
inline std::string EventCountsLine(const EventCounts& n)
{
	return std::format("events: hit seen {}, by player {}, recorded {}; death dying {}, dead {}, kills {}", n.hitSeen,
		n.hitByPlayer, n.hitRecorded, n.deathDying, n.deathDead, n.kills);
}

}  // namespace sr
