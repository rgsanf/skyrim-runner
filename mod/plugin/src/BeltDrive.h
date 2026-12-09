#pragma once
// The belt drive's pure parts (std only, so the unit tests drive them):
// - reading the helper's belt block (formats section 5);
// - whether the belt's readings are fresh, on the plugin's own clock;
// - the gait the player is in;
// - the SpeedMult that makes that gait move at the belt's speed;
// - and whether to drive at all.
// BeltDriver.cpp is the CommonLib glue that acts on these.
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

// Sprint wins; otherwise walk below kRunFromMph and run from it, sneaking or not.
Gait GaitFor(float mph, bool sprinting, bool sneaking) noexcept;
// The gait's forward speed at SpeedMult 100, in units/s (Skyrim.esm's MOVT records).
float BaseSpeed(Gait gait) noexcept;
const char* GaitName(Gait gait) noexcept;
// The SpeedMult at which the gait moves at the belt's speed, clamped to [10, 300].
float SpeedMultFor(float mph, Gait gait) noexcept;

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
