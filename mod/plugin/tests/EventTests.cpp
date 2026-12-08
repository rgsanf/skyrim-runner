// The hit and death sinks' pure parts: the event counters the writer reports, and
// which death events record a kill.
#include <doctest/doctest.h>

#include <cstdint>
#include <string>
#include <thread>
#include <vector>

#include "EventStats.h"
#include "KillTracker.h"

using sr::EventCount;
using sr::EventCounters;
using sr::EventCounts;
using sr::KillTracker;

namespace {
constexpr std::uint32_t kBandit = 0x000E1F8A;
constexpr std::uint32_t kWolf = 0xFF001A2B;  // a temporary reference
constexpr bool kDying = false;               // TESDeathEvent::dead
constexpr bool kDead = true;
constexpr bool kByPlayer = true;
constexpr bool kBySomeoneElse = false;
}  // namespace

// ---- EventCounters -------------------------------------------------------------------

TEST_CASE("EventCounters: Take gives every count since the last Take, then starts again at 0")
{
	EventCounters c;
	CHECK_FALSE(c.Take().Any());
	auto add = [&](EventCount kind, int n) {
		for (int i = 0; i < n; ++i)
			c.Add(kind);
	};
	add(EventCount::HitSeen, 14);
	add(EventCount::HitByPlayer, 9);
	add(EventCount::HitRecorded, 8);
	add(EventCount::DeathDying, 3);
	add(EventCount::DeathDead, 2);
	add(EventCount::KillRecorded, 1);
	const EventCounts n = c.Take();
	CHECK(n.hitSeen == 14);
	CHECK(n.hitByPlayer == 9);
	CHECK(n.hitRecorded == 8);
	CHECK(n.deathDying == 3);
	CHECK(n.deathDead == 2);
	CHECK(n.kills == 1);
	CHECK(n.Any());
	CHECK_FALSE(c.Take().Any());
}

TEST_CASE("EventCounts: Any is true when one count isn't 0, and += adds each count")
{
	CHECK_FALSE(EventCounts{}.Any());
	CHECK(EventCounts{ .deathDead = 1 }.Any());
	CHECK(EventCounts{ .kills = 1 }.Any());
	EventCounts sum{ .hitSeen = 1, .kills = 2 };
	sum += EventCounts{ .hitSeen = 2, .hitByPlayer = 3, .hitRecorded = 4, .deathDying = 5, .deathDead = 6, .kills = 7 };
	CHECK(sum.hitSeen == 3);
	CHECK(sum.hitByPlayer == 3);
	CHECK(sum.hitRecorded == 4);
	CHECK(sum.deathDying == 5);
	CHECK(sum.deathDead == 6);
	CHECK(sum.kills == 9);
}

TEST_CASE("EventCounters: adds from several threads are all counted")
{
	EventCounters c;
	std::vector<std::thread> threads;
	for (int t = 0; t < 4; ++t) {
		threads.emplace_back([&c] {
			for (int i = 0; i < 10000; ++i) {
				c.Add(EventCount::HitSeen);
				c.Add(EventCount::DeathDead);
			}
		});
	}
	for (auto& t : threads)
		t.join();
	const auto n = c.Take();
	CHECK(n.hitSeen == 40000);
	CHECK(n.deathDead == 40000);
	CHECK(n.kills == 0);
}

TEST_CASE("EventCountsLine is the writer's log line")
{
	const EventCounts n{ .hitSeen = 14, .hitByPlayer = 9, .hitRecorded = 9, .deathDying = 2, .deathDead = 2, .kills = 2 };
	CHECK(sr::EventCountsLine(n) == "events: hit seen 14, by player 9, recorded 9; death dying 2, dead 2, kills 2");
	CHECK(sr::EventCountsLine(EventCounts{}) == "events: hit seen 0, by player 0, recorded 0; death dying 0, dead 0, kills 0");
}

// ---- KillTracker -----------------------------------------------------------------------

TEST_CASE("KillTracker: dying then dead is one kill, recorded at the dying event")
{
	KillTracker k;
	CHECK(k.OnDeath(kBandit, kDying, kByPlayer));
	CHECK_FALSE(k.OnDeath(kBandit, kDead, kByPlayer));
}

TEST_CASE("KillTracker: a dead event with no dying event before it is one kill")
{
	KillTracker k;
	CHECK(k.OnDeath(kBandit, kDead, kByPlayer));
}

TEST_CASE("KillTracker: two different actors are two kills, however their events interleave")
{
	KillTracker k;
	CHECK(k.OnDeath(kBandit, kDying, kByPlayer));
	CHECK(k.OnDeath(kWolf, kDying, kByPlayer));
	CHECK_FALSE(k.OnDeath(kBandit, kDead, kByPlayer));
	CHECK_FALSE(k.OnDeath(kWolf, kDead, kByPlayer));

	KillTracker deadOnly;
	CHECK(deadOnly.OnDeath(kBandit, kDead, kByPlayer));
	CHECK(deadOnly.OnDeath(kWolf, kDead, kByPlayer));

	KillTracker mixed;
	CHECK(mixed.OnDeath(kBandit, kDying, kByPlayer));
	CHECK(mixed.OnDeath(kWolf, kDead, kByPlayer));
	CHECK_FALSE(mixed.OnDeath(kBandit, kDead, kByPlayer));
}

TEST_CASE("KillTracker: another actor's kill records nothing at either event")
{
	KillTracker k;
	CHECK_FALSE(k.OnDeath(kBandit, kDying, kBySomeoneElse));
	CHECK_FALSE(k.OnDeath(kBandit, kDead, kBySomeoneElse));
}

TEST_CASE("KillTracker: the dead event closes the entry, so the same actor killed again counts again")
{
	KillTracker k;  // one actor (one FormID), resurrected and killed three times
	CHECK(k.OnDeath(kBandit, kDying, kByPlayer));
	CHECK_FALSE(k.OnDeath(kBandit, kDead, kByPlayer));
	CHECK(k.OnDeath(kBandit, kDying, kByPlayer));
	CHECK_FALSE(k.OnDeath(kBandit, kDead, kByPlayer));
	CHECK(k.OnDeath(kBandit, kDead, kByPlayer));  // the third death seen only as dead
}

TEST_CASE("KillTracker: a dead event credited to someone else closes the player's entry and records nothing")
{
	KillTracker k;
	CHECK(k.OnDeath(kBandit, kDying, kByPlayer));
	CHECK_FALSE(k.OnDeath(kBandit, kDead, kBySomeoneElse));
	CHECK(k.OnDeath(kBandit, kDead, kByPlayer));  // a later death, seen only as dead, counts
}

TEST_CASE("KillTracker: the last kRemembered dying kills are remembered")
{
	KillTracker k;
	constexpr auto n = static_cast<std::uint32_t>(KillTracker::kRemembered);
	CHECK(n == 16);
	for (std::uint32_t id = 1; id <= n; ++id)
		CHECK(k.OnDeath(id, kDying, kByPlayer));
	for (std::uint32_t id = n; id >= 1; --id)
		CHECK_FALSE(k.OnDeath(id, kDead, kByPlayer));
}

TEST_CASE("KillTracker: past kRemembered, the oldest is forgotten: one extra kill at worst, never a lost one")
{
	KillTracker k;
	constexpr auto n = static_cast<std::uint32_t>(KillTracker::kRemembered);
	for (std::uint32_t id = 1; id <= n + 1; ++id)
		CHECK(k.OnDeath(id, kDying, kByPlayer));
	CHECK(k.OnDeath(1, kDead, kByPlayer));  // pushed out by kill n + 1: counted again
	for (std::uint32_t id = 2; id <= n + 1; ++id)
		CHECK_FALSE(k.OnDeath(id, kDead, kByPlayer));
	// Still working after wrapping round many times.
	for (std::uint32_t id = 1000; id < 1000 + 5 * n; ++id) {
		CHECK(k.OnDeath(id, kDying, kByPlayer));
		CHECK_FALSE(k.OnDeath(id, kDead, kByPlayer));
	}
	CHECK(k.OnDeath(kWolf, kDead, kByPlayer));
}
