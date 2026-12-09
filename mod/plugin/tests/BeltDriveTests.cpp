// The belt drive's pure parts: reading the helper's belt block, freshness, the gait, the
// SpeedMult that makes the gait move at belt speed, and when to drive.
#include <doctest/doctest.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <ostream>
#include <string>
#include <string_view>

#include "BeltDrive.h"

using sr::BaseSpeed;
using sr::BeltFreshness;
using sr::Decide;
using sr::DriveInputs;
using sr::Gait;
using sr::GaitFor;
using sr::ReadBelt;
using sr::SpeedMultFor;

namespace {

using Block = std::array<std::byte, 32>;

// The helper's layout (formats section 5).
Block MakeBlock(std::uint32_t seq, float mph, std::uint32_t moving, std::uint32_t magic = 0x544C4542, std::uint32_t version = 1)
{
	Block b{};
	std::memcpy(b.data() + 0, &magic, 4);
	std::memcpy(b.data() + 4, &version, 4);
	std::memcpy(b.data() + 8, &seq, 4);
	std::memcpy(b.data() + 12, &mph, 4);
	std::memcpy(b.data() + 16, &moving, 4);
	return b;
}

DriveInputs AllGood()
{
	return DriveInputs{ .enabled = true, .fresh = true, .moving = true, .gameLoaded = true, .menuOpen = false, .mounted = false, .dead = false, .sitting = false, .mph = 5.0f };
}

}  // namespace

// ---- ReadBelt -----------------------------------------------------------------------------

TEST_CASE("ReadBelt: the helper's block reads as seq, mph and moving")
{
	const auto b = MakeBlock(4, 5.0f, 1);
	const auto r = ReadBelt(b);
	REQUIRE(r);
	CHECK(r->seq == 4);
	CHECK(r->mph == 5.0f);
	CHECK(r->moving);
}

TEST_CASE("ReadBelt: anything not the helper's, or mid-write, or out of range, is no reading")
{
	CHECK_FALSE(ReadBelt(MakeBlock(4, 5.0f, 1, 0)));        // magic
	CHECK_FALSE(ReadBelt(MakeBlock(4, 5.0f, 1, 0x544C4542, 2)));  // version
	CHECK_FALSE(ReadBelt(MakeBlock(5, 5.0f, 1)));           // odd seq: a write under way
	CHECK_FALSE(ReadBelt(MakeBlock(4, std::numeric_limits<float>::quiet_NaN(), 1)));
	CHECK_FALSE(ReadBelt(MakeBlock(4, -1.0f, 1)));
	CHECK_FALSE(ReadBelt(MakeBlock(4, 31.0f, 1)));
	CHECK_FALSE(ReadBelt(MakeBlock(4, 5.0f, 2)));           // moving must be 0 or 1
	CHECK(ReadBelt(MakeBlock(4, 0.0f, 0)));                 // a stopped belt is a reading
	CHECK(ReadBelt(MakeBlock(4, 30.0f, 1)));
}

// ---- BeltFreshness -------------------------------------------------------------------------

TEST_CASE("BeltFreshness: the first seq is a baseline, a change is fresh for 2 s, the same seq doesn't refresh")
{
	BeltFreshness f;
	CHECK_FALSE(f.Fresh(0));
	f.Seen(4, 0);
	CHECK_FALSE(f.Fresh(100));  // an old block from an earlier helper never drives
	f.Seen(6, 500);
	CHECK(f.Fresh(2500));
	CHECK_FALSE(f.Fresh(2501));
	f.Seen(6, 1000);  // same seq: the helper has stopped writing
	CHECK_FALSE(f.Fresh(2501));
	f.Seen(8, 3000);
	CHECK(f.Fresh(3000));
}

// ---- GaitFor ------------------------------------------------------------------------------

TEST_CASE("GaitFor: walk below 3.5 mph, run from it; sprint wins; sneak walks or runs by speed")
{
	CHECK(GaitFor(3.4f, false, false) == Gait::Walk);
	CHECK(GaitFor(3.5f, false, false) == Gait::Run);
	CHECK(GaitFor(5.0f, true, false) == Gait::Sprint);
	CHECK(GaitFor(5.0f, true, true) == Gait::Sprint);
	CHECK(GaitFor(5.0f, false, true) == Gait::SneakRun);
	CHECK(GaitFor(2.0f, false, true) == Gait::SneakWalk);
	CHECK(std::string_view(sr::GaitName(Gait::SneakRun)) == "sneak run");
}

TEST_CASE("GaitFor: the game's own walk or run wins over the belt's speed (a drawn bow walks; VR may ignore the toggle)")
{
	// GaitFor(mph, sprinting, sneaking, walking, running)
	CHECK(GaitFor(5.0f, false, false, true, false) == Gait::Walk);
	CHECK(GaitFor(3.0f, false, false, false, true) == Gait::Run);
	CHECK(GaitFor(5.0f, false, true, true, false) == Gait::SneakWalk);
	CHECK(GaitFor(2.0f, false, true, false, true) == Gait::SneakRun);
	CHECK(GaitFor(2.0f, true, false, true, false) == Gait::Sprint);  // sprint still wins
	// Neither flag (standing, auto-move not yet moving) or both: by the belt's speed.
	CHECK(GaitFor(5.0f, false, false, false, false) == Gait::Run);
	CHECK(GaitFor(3.0f, false, false, true, true) == Gait::Walk);
}

// ---- SpeedMultChange ----------------------------------------------------------------------

TEST_CASE("SpeedMultChange: moves the held change so SpeedMult reaches the target, from what the game shows")
{
	sr::SpeedMultChange c;
	CHECK(c.Held() == 0.0f);
	CHECK(c.To(100.0f, 42.3f) == doctest::Approx(-57.7f));  // natural 100 -> 42.3
	CHECK(c.Held() == doctest::Approx(-57.7f));
	CHECK(c.To(42.3f, 31.3f) == doctest::Approx(-11.0f));  // run -> sprint
	CHECK(c.Held() == doctest::Approx(-68.7f));
	// A frost slow took 12.3 off the natural value: the change gives it back.
	CHECK(c.To(19.0f, 31.3f) == doctest::Approx(12.3f));
	CHECK(c.Held() == doctest::Approx(-56.4f));
	CHECK_FALSE(c.Bounded());
}

TEST_CASE("SpeedMultChange: Clear takes the whole change back (before a save, on stop) and the next To puts it back")
{
	sr::SpeedMultChange c;
	CHECK(c.Clear() == 0.0f);
	c.To(100.0f, 42.3f);
	CHECK(c.Clear() == doctest::Approx(57.7f));
	CHECK(c.Held() == 0.0f);
	CHECK(c.To(100.0f, 42.3f) == doctest::Approx(-57.7f));
}

TEST_CASE("SpeedMultChange: Forget drops the change with the game being left, with nothing to take back")
{
	sr::SpeedMultChange c;
	c.To(100.0f, 42.3f);
	c.Forget();
	CHECK(c.Held() == 0.0f);
	CHECK(c.To(100.0f, 42.3f) == doctest::Approx(-57.7f));  // the loaded player's natural 100
}

TEST_CASE("SpeedMultChange: if the game never shows the change, it stops growing at the bound")
{
	sr::SpeedMultChange c;
	float last = 0.0f;
	for (int i = 0; i < 20; ++i)
		last = c.To(100.0f, 42.3f);  // the game keeps showing 100
	CHECK(c.Held() == -sr::kMaxSpeedMultChange);
	CHECK(c.Bounded());
	CHECK(last == 0.0f);  // nothing more is added once at the bound
	CHECK(c.Clear() == sr::kMaxSpeedMultChange);  // and all of it comes back off
	CHECK_FALSE(c.Bounded());
}

// ---- SpeedMultFor -------------------------------------------------------------------------

TEST_CASE("SpeedMultFor: the SpeedMult that moves each gait at the belt's speed, clamped to 10-300")
{
	CHECK(SpeedMultFor(5.0f, Gait::Run) == doctest::Approx(42.28).epsilon(0.001));
	CHECK(SpeedMultFor(3.0f, Gait::Walk) == doctest::Approx(117.19).epsilon(0.001));
	CHECK(SpeedMultFor(5.0f, Gait::Sprint) == doctest::Approx(31.29).epsilon(0.001));
	CHECK(SpeedMultFor(5.0f, Gait::SneakRun) == doctest::Approx(70.47).epsilon(0.001));
	CHECK(SpeedMultFor(1.0f, Gait::Sprint) == 10.0f);
	CHECK(SpeedMultFor(30.0f, Gait::Walk) == 300.0f);
}

TEST_CASE("SpeedMultFor: every gait, sprint and sneak included, moves at belt speed")
{
	for (const auto g : { Gait::Walk, Gait::Run, Gait::Sprint, Gait::SneakWalk, Gait::SneakRun }) {
		CAPTURE(sr::GaitName(g));
		const float mult = SpeedMultFor(4.0f, g);
		if (mult > sr::kMinSpeedMult && mult < sr::kMaxSpeedMult)
			CHECK(BaseSpeed(g) * mult / 100.0f == doctest::Approx(4.0f * sr::kUnitsPerSecPerMph).epsilon(0.0001));
	}
}

TEST_CASE("SpeedMultFor: the speed scale multiplies the belt's speed, still clamped to 10-300")
{
	// 3 mph at 1.5x is 4.5 mph in game: 140.8 u/s, walking at 80.1 u/s base.
	CHECK(SpeedMultFor(3.0f, Gait::Walk, 1.5f) == doctest::Approx(175.78).epsilon(0.001));
	CHECK(SpeedMultFor(5.0f, Gait::Run, 1.5f) == doctest::Approx(63.43).epsilon(0.001));
	CHECK(SpeedMultFor(5.0f, Gait::Run, 1.0f) == doctest::Approx(SpeedMultFor(5.0f, Gait::Run)));
	CHECK(SpeedMultFor(3.4f, Gait::Walk, 3.0f) == 300.0f);
	// A scale that isn't a positive number is no scale at all.
	CHECK(SpeedMultFor(5.0f, Gait::Run, 0.0f) == doctest::Approx(42.28).epsilon(0.001));
	CHECK(SpeedMultFor(5.0f, Gait::Run, -2.0f) == doctest::Approx(42.28).epsilon(0.001));
	CHECK(SpeedMultFor(5.0f, Gait::Run, std::numeric_limits<float>::quiet_NaN()) == doctest::Approx(42.28).epsilon(0.001));
}

// ---- Decide -------------------------------------------------------------------------------

TEST_CASE("Decide: drive only when everything allows it, and say why not")
{
	const auto d = Decide(AllGood());
	CHECK(d.drive);
	CHECK(std::string_view(d.reason) == "driving");

	auto why = [](auto change) {
		auto in = AllGood();
		change(in);
		const auto r = Decide(in);
		CHECK_FALSE(r.drive);
		return std::string_view(r.reason);
	};
	CHECK(why([](DriveInputs& i) { i.enabled = false; }) == "belt_drives is off");
	CHECK(why([](DriveInputs& i) { i.gameLoaded = false; }) == "no game loaded");
	CHECK(why([](DriveInputs& i) { i.fresh = false; }) == "no fresh belt reading");
	CHECK(why([](DriveInputs& i) { i.moving = false; }) == "belt stopped");
	CHECK(why([](DriveInputs& i) { i.mph = 0.0f; }) == "belt stopped");
	CHECK(why([](DriveInputs& i) { i.menuOpen = true; }) == "a menu is open");
	CHECK(why([](DriveInputs& i) { i.mounted = true; }) == "mounted");
	CHECK(why([](DriveInputs& i) { i.sitting = true; }) == "sitting");
	CHECK(why([](DriveInputs& i) { i.dead = true; }) == "dead");
}

TEST_CASE("Decide: with several reasons, the first in order wins")
{
	auto in = AllGood();
	in.fresh = false;
	in.mounted = true;
	in.gameLoaded = false;
	CHECK(std::string_view(Decide(in).reason) == "no game loaded");
	in.gameLoaded = true;
	CHECK(std::string_view(Decide(in).reason) == "no fresh belt reading");
}

// ---- SpeedMatch -----------------------------------------------------------------------------

namespace {

// A stand-in for the game: the player moves straight along x at trueBase x SpeedMult/100
// units/s. Each step is one driver task (250 ms): the matcher sees where the player is,
// then sets the SpeedMult for the next step. Returns the speed over the last second.
struct FakeGame
{
	float trueBase;
	float x{ 0.0f };
	std::int64_t ms{ 0 };
	float mult{ 100.0f };

	float Run(sr::SpeedMatch& m, float targetUps, int steps, bool blocked = false)
	{
		float lastSecond = 0.0f;
		for (int i = 0; i < steps; ++i) {
			m.Sample(ms, x, 0.0f, mult);
			mult = m.SpeedMultFor(targetUps);
			const float moved = blocked ? 0.0f : trueBase * mult / 100.0f * 0.25f;
			x += moved;
			ms += 250;
			if (i >= steps - 4)
				lastSecond += moved;
		}
		return lastSecond;
	}
};

}  // namespace

TEST_CASE("SpeedMatch: starts from the gait's base speed and Reset goes back to it")
{
	sr::SpeedMatch m;
	m.Reset(Gait::SneakRun);
	CHECK(m.Base() == BaseSpeed(Gait::SneakRun));
	CHECK(m.SpeedMultFor(234.7f) == doctest::Approx(SpeedMultFor(5.0f, Gait::SneakRun, 1.5f)).epsilon(0.001));
	FakeGame game{ .trueBase = 343.0f };
	game.Run(m, 234.7f, 20);
	CHECK(m.Base() != BaseSpeed(Gait::SneakRun));
	m.Reset(Gait::Walk);
	CHECK(m.Base() == BaseSpeed(Gait::Walk));
}

TEST_CASE("SpeedMatch: when the game moves at another speed than its state says, the speed still reaches the target")
{
	// 0.3.1's run: the game said sneak run (222 u/s) but moved at run speed (343 u/s).
	sr::SpeedMatch m;
	m.Reset(Gait::SneakRun);
	FakeGame game{ .trueBase = 343.0f };
	CHECK(game.Run(m, 234.7f, 4) == doctest::Approx(234.7f * 343.0f / 222.0f).epsilon(0.01));  // before: 1.55x
	CHECK(game.Run(m, 234.7f, 24) == doctest::Approx(234.7f).epsilon(0.03));                    // within 7 s: on target
	// and back to the real sneak speed (207 u/s)
	game.trueBase = 207.0f;
	CHECK(game.Run(m, 234.7f, 28) == doctest::Approx(234.7f).epsilon(0.03));
}

TEST_CASE("SpeedMatch: the small everyday error goes too")
{
	sr::SpeedMatch m;
	m.Reset(Gait::Walk);
	FakeGame game{ .trueBase = 78.0f };  // measured ~2.5% under the 80.1 assumed
	CHECK(game.Run(m, 140.8f, 24) == doctest::Approx(140.8f).epsilon(0.01));
}

TEST_CASE("SpeedMatch: blocked by a wall, it holds instead of pushing harder")
{
	sr::SpeedMatch m;
	m.Reset(Gait::Run);
	FakeGame game{ .trueBase = 370.0f };
	game.Run(m, 234.7f, 12);
	const float before = m.Base();
	game.Run(m, 234.7f, 40, /*blocked*/ true);  // 10 s against a wall
	CHECK(m.Base() == doctest::Approx(before).epsilon(0.001));  // a wall would have pulled it toward 185
	CHECK(game.Run(m, 234.7f, 8) == doctest::Approx(234.7f).epsilon(0.03));  // free again: no launch
}

TEST_CASE("SpeedMatch: never trusts a speed more than 2x or under 0.5x the gait's own")
{
	sr::SpeedMatch m;
	m.Reset(Gait::Run);
	FakeGame fast{ .trueBase = 370.0f * 5.0f };
	fast.Run(m, 234.7f, 60);
	CHECK(m.Base() == doctest::Approx(740.0f).epsilon(0.001));
	m.Reset(Gait::Run);
	FakeGame slow{ .trueBase = 370.0f * 0.55f };
	slow.Run(m, 234.7f, 60);
	CHECK(m.Base() >= 185.0f);
}

TEST_CASE("SpeedMatch: a jump no runner makes (fast travel, a load door) is ignored")
{
	sr::SpeedMatch m;
	m.Reset(Gait::Run);
	m.Sample(0, 0.0f, 0.0f, 100.0f);
	m.Sample(250, 100000.0f, 0.0f, 100.0f);
	m.Sample(500, 100092.0f, 0.0f, 100.0f);
	m.Sample(750, 100184.0f, 0.0f, 100.0f);
	m.Sample(1000, 100276.0f, 0.0f, 100.0f);
	m.Sample(1250, 100368.0f, 0.0f, 100.0f);
	CHECK(m.Base() == doctest::Approx(370.0f).epsilon(0.02));
	// odd input never breaks it
	m.Sample(1500, std::numeric_limits<float>::quiet_NaN(), 0.0f, 100.0f);
	m.Sample(1000, 100368.0f, 0.0f, 100.0f);  // time going backwards
	CHECK(std::isfinite(m.Base()));
	CHECK(m.SpeedMultFor(0.0f) == sr::kMinSpeedMult);
	CHECK(m.SpeedMultFor(1.0e6f) == sr::kMaxSpeedMult);
}

// ---- SneakGuard -----------------------------------------------------------------------------

TEST_CASE("SneakGuard: sneaking with belt_drives on tries once to stand them up, then waits 2 s after that try is done")
{
	sr::SneakGuard g;
	CHECK_FALSE(g.ShouldTry(false, true, 0));
	CHECK(g.ShouldTry(true, true, 0));
	g.Tried(0);
	g.Done(100);
	CHECK_FALSE(g.ShouldTry(true, true, 1000));  // the game may not show the change yet
	CHECK(g.ShouldTry(true, true, 2100));
}

TEST_CASE("SneakGuard: never tries again while the last try hasn't run (StartSneaking is a toggle: two would cancel out)")
{
	sr::SneakGuard g;
	CHECK(g.ShouldTry(true, true, 0));
	g.Tried(0);
	CHECK_FALSE(g.ShouldTry(true, true, 5000));  // still queued in the script machine
	g.Done(6000);
	CHECK_FALSE(g.ShouldTry(true, true, 7000));
	CHECK(g.ShouldTry(true, true, 8000));
}

TEST_CASE("SneakGuard: a try that never reports back counts as done 10 s after it was sent")
{
	sr::SneakGuard g;
	g.Tried(0);
	CHECK_FALSE(g.ShouldTry(true, true, 11999));
	CHECK(g.ShouldTry(true, true, 12000));
}

TEST_CASE("SneakGuard: never tries while not allowed (belt_drives off, a menu open, no game)")
{
	sr::SneakGuard g;
	CHECK_FALSE(g.ShouldTry(true, false, 0));
	CHECK_FALSE(g.ShouldTry(true, false, 5000));
}

TEST_CASE("SneakGuard: gives up after 3 tries until the player is out of sneak")
{
	sr::SneakGuard g;
	std::int64_t t = 0;
	for (int i = 0; i < 3; ++i, t += 2000) {
		CHECK(g.ShouldTry(true, true, t));
		g.Tried(t);
		g.Done(t);
	}
	CHECK_FALSE(g.ShouldTry(true, true, t));
	CHECK(g.GaveUp());
	CHECK_FALSE(g.ShouldTry(true, true, t + 60000));
	CHECK_FALSE(g.ShouldTry(false, true, t + 61000));  // out of sneak: reset
	CHECK_FALSE(g.GaveUp());
	CHECK(g.ShouldTry(true, true, t + 62000));
}

// ---- SpeedTest ------------------------------------------------------------------------------

TEST_CASE("SpeedTest: letters A-F stand for 1.25x-2.5x in a shuffled order that stays the same")
{
	sr::SpeedTest t(12345);
	std::array<float, 6> byLetter{};
	for (int i = 0; i < 6; ++i)
		byLetter[i] = t.ScaleOf(static_cast<char>('A' + i));
	auto sorted = byLetter;
	std::ranges::sort(sorted);
	CHECK(sorted == std::array<float, 6>{ 1.25f, 1.5f, 1.75f, 2.0f, 2.25f, 2.5f });

	bool another = false;  // other sessions get another order
	for (std::uint32_t seed = 1; seed <= 5; ++seed) {
		sr::SpeedTest u(seed);
		for (int i = 0; i < 6; ++i)
			another = another || u.ScaleOf(static_cast<char>('A' + i)) != byLetter[i];
	}
	CHECK(another);
}

TEST_CASE("SpeedTest: starts on A, moves to the next letter after 40 s of driving, and goes round again after F")
{
	sr::SpeedTest t(7);
	CHECK(t.Advance(0));  // the first call starts the test: show A
	CHECK(t.Letter() == 'A');
	CHECK(t.Scale() == t.ScaleOf('A'));
	CHECK_FALSE(t.Advance(39999));
	CHECK(t.Letter() == 'A');
	CHECK(t.Advance(1));
	CHECK(t.Letter() == 'B');
	CHECK(t.Scale() == t.ScaleOf('B'));
	for (char c = 'C'; c <= 'F'; ++c) {
		CHECK(t.Advance(40000));
		CHECK(t.Letter() == c);
	}
	CHECK(t.Advance(40000));
	CHECK(t.Letter() == 'A');
}

TEST_CASE("SpeedTest: time over 40 s doesn't carry into the next letter, and time going backwards is ignored")
{
	sr::SpeedTest t(7);
	t.Advance(0);
	CHECK(t.Advance(500000));
	CHECK(t.Letter() == 'B');
	CHECK_FALSE(t.Advance(39000));
	CHECK_FALSE(t.Advance(-5000));
	CHECK(t.Letter() == 'B');
	CHECK(t.Advance(1000));
	CHECK(t.Letter() == 'C');
}
