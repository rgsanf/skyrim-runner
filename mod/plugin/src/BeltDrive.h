#pragma once
// The belt drive's pure parts (std only, so the unit tests drive them):
// - reading the helper's belt block (formats section 5);
// - whether the belt's readings are fresh, on the plugin's own clock;
// - the gait the player is in;
// - the SpeedMult that makes that gait move at the belt's speed;
// - and whether to drive at all.
// BeltDriver.cpp is the CommonLib glue that acts on these.
#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>

namespace sr {

inline constexpr std::uint32_t kBeltMagic = 0x544C4542;  // the bytes "BELT"
inline constexpr std::uint32_t kBeltVersion = 1;
inline constexpr std::size_t kBeltBlockSize = 32;
inline constexpr float kBeltMaxMph = 30.0f;

struct BeltReading
{
	std::uint32_t seq;
	float mph;
	bool moving;
};

// The helper's block, or nullopt when it isn't one, is mid-write (odd seq, or the seq changed
// while reading), or holds a value out of range. The block may be the live shared mapping:
// the helper writes it while this reads.
std::optional<BeltReading> ReadBelt(std::span<const std::byte, kBeltBlockSize> block) noexcept;

// Fresh while the seq has changed within the last kFreshMs. The first seq seen is only a
// baseline: a block an earlier helper left behind never counts.
class BeltFreshness
{
public:
	static constexpr std::int64_t kFreshMs = 2000;

	void Seen(std::uint32_t seq, std::int64_t nowMs) noexcept;
	bool Fresh(std::int64_t nowMs) const noexcept;

private:
	bool _haveSeq = false;
	std::uint32_t _seq = 0;
	bool _changed = false;
	std::int64_t _changedAtMs = 0;
};

enum class Gait
{
	Walk,
	Run,
	Sprint,
	SneakWalk,
	SneakRun
};

inline constexpr float kRunFromMph = 3.5f;
inline constexpr float kUnitsPerSecPerMph = 31.2884f;  // 5280/3600 ft/s x 21.333 units/ft
inline constexpr float kMinSpeedMult = 10.0f;
inline constexpr float kMaxSpeedMult = 300.0f;

// The gait the player is in. Sprint wins. Otherwise walk or run is the game's own
// (walking / running, read from the actor: a drawn bow walks, and VR may not follow the
// walk/run the driver sets); when the game shows neither or both, walk below kRunFromMph
// and run from it. Sneaking or not picks the sneak gaits.
Gait GaitFor(float mph, bool sprinting, bool sneaking, bool walking = false, bool running = false) noexcept;
// The gait's forward speed at SpeedMult 100, in units/s (Skyrim.esm's MOVT records).
float BaseSpeed(Gait gait) noexcept;
const char* GaitName(Gait gait) noexcept;
// The SpeedMult at which the gait moves at the belt's speed times `scale`, clamped to
// [10, 300]. The scale is config.ini's belt_speed_scale (1.5 by default): Skyrim's
// buildings and furniture are about 1.2x real size at 70 units per metre, and in a headset
// the world looks slower than it moves. A scale that isn't a positive number counts as 1.
float SpeedMultFor(float mph, Gait gait, float scale = 1.0f) noexcept;

// Closed-loop speed: the game's own state can't be trusted for the speed it moves at (in
// 0.3.1's run, VR said sneak run while the player moved at run speed, 1.55x the target).
// So each second the driver measures how far the player really went for the SpeedMult in
// effect, and keeps a measured base speed (units/s at SpeedMult 100) for the gait:
// - it starts at the gait's own BaseSpeed and goes back to it on Reset (a gait change);
// - each second's measurement moves it halfway there;
// - a second in which the player moved under half of what it expects (a wall, a rock)
//   doesn't count, so it never pushes harder against something in the way;
// - it stays within 0.5x to 2x the gait's own base speed;
// - a jump faster than 2000 units/s (fast travel, a load door) starts the second over.
class SpeedMatch
{
public:
	static constexpr std::int64_t kWindowMs = 1000;
	static constexpr float kBlockedBelow = 0.5f;
	static constexpr float kMinOfNominal = 0.5f;
	static constexpr float kMaxOfNominal = 2.0f;
	static constexpr float kMaxUnitsPerSec = 2000.0f;

	void Reset(Gait gait) noexcept;
	// Where the player is now (horizontal), and the SpeedMult that was in effect since the
	// last Sample. The first Sample after Reset only marks the start.
	void Sample(std::int64_t ms, float x, float y, float speedMultInEffect) noexcept;
	float Base() const noexcept { return _base; }
	// The SpeedMult that moves the player at targetUps by the measured base, clamped to
	// [10, 300].
	float SpeedMultFor(float targetUps) const noexcept;

private:
	Gait _gait{ Gait::Run };
	float _nominal{ 370.0f };
	float _base{ 370.0f };
	bool _havePrev{ false };
	std::int64_t _prevMs{ 0 };
	float _prevX{ 0.0f };
	float _prevY{ 0.0f };
	double _dist{ 0.0 };      // units moved in this second so far
	double _multSecs{ 0.0 };  // sum of SpeedMult/100 x seconds in this second so far
	std::int64_t _spanMs{ 0 };
};

// Stands the player up when they're sneaking while belt_drives is on (the owner never
// wants to sneak with the belt). A try asks the game to stand them up (Actor.StartSneaking,
// a toggle that runs in the script machine a moment later), so:
// - no new try while the last one hasn't run: two would cancel out (one that never reports
//   back counts as done 10 s after it was sent);
// - then 2 s for the game to show the change;
// - after 3 tries it gives up until the player is out of sneak.
class SneakGuard
{
public:
	static constexpr std::int64_t kCooldownMs = 2000;
	static constexpr std::int64_t kStaleMs = 10000;
	static constexpr int kMaxTries = 3;

	// allowed: belt_drives on, a game loaded, no menu open.
	bool ShouldTry(bool sneaking, bool allowed, std::int64_t nowMs) noexcept;
	void Tried(std::int64_t nowMs) noexcept;  // a try was sent
	void Done(std::int64_t nowMs) noexcept;   // the last try has run
	bool InFlight() const noexcept { return _inFlight; }
	bool GaveUp() const noexcept { return _gaveUp; }

private:
	int _tries{ 0 };
	std::int64_t _sentMs{ 0 };
	std::int64_t _doneMs{ 0 };
	bool _inFlight{ false };
	bool _gaveUp{ false };
};

// config.ini belt_speed_test: a blind test of which speed feels right. While the belt
// drives, the speed scale (in place of belt_speed_scale) changes every 40 s of driving to
// the next letter, A to F and round again; each letter stands for one of 1.25x-2.5x, in an
// order shuffled once per session (seed), so the letter on screen doesn't give the value
// away. The log says which value each letter was.
class SpeedTest
{
public:
	static constexpr std::array<float, 6> kScales{ 1.25f, 1.5f, 1.75f, 2.0f, 2.25f, 2.5f };
	static constexpr std::int64_t kStepMs = 40000;

	explicit SpeedTest(std::uint32_t seed);
	// Adds driving time (ms). True when the letter to show changed: the first call, and
	// each time 40 s have added up (the time over 40 s doesn't carry).
	bool Advance(std::int64_t drivingMs) noexcept;
	char Letter() const noexcept { return static_cast<char>('A' + (_index < 0 ? 0 : _index)); }
	float Scale() const noexcept { return ScaleOf(Letter()); }
	// The scale a letter (A-F) stands for; 0 for any other.
	float ScaleOf(char letter) const noexcept;

private:
	std::array<float, 6> _byLetter{};
	int _index{ -1 };
	std::int64_t _elapsed{ 0 };
};

inline constexpr float kMaxSpeedMultChange = 300.0f;

// The SpeedMult change the driver holds on the player, as one temporary modifier, tracked
// so it can be moved or taken back exactly. Each call returns the amount to pass to
// ModActorValue(kTemporary, kSpeedMult, amount); 0 means nothing to do.
class SpeedMultChange
{
public:
	// Moves the change so the player's SpeedMult (now `current`, the change included)
	// becomes `target`. The change is bounded to +-kMaxSpeedMultChange, so a game that
	// never shows it in `current` can't make it grow without end; Bounded() says whether
	// the last call hit the bound.
	float To(float current, float target) noexcept;
	// Takes the whole change back: before every save (so no save holds it) and on stop.
	float Clear() noexcept;
	// The game being left had the change and the next one doesn't (a revert): nothing to
	// take back.
	void Forget() noexcept;

	float Held() const noexcept { return _held; }
	bool Bounded() const noexcept { return _bounded; }

private:
	float _held{ 0.0f };
	bool _bounded{ false };
};

struct DriveInputs
{
	bool enabled;
	bool fresh;
	bool moving;
	bool gameLoaded;
	bool menuOpen;
	bool mounted;
	bool dead;
	bool sitting;
	float mph;
};

struct DriveDecision
{
	bool drive;
	const char* reason;  // "driving", or why not
};

DriveDecision Decide(const DriveInputs& in) noexcept;

}  // namespace sr
