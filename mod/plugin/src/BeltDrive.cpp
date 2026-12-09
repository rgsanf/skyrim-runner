#include "BeltDrive.h"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstring>
#include <random>

namespace sr {

namespace {

// The block may be the live shared mapping, written by the helper while this reads it. Each
// byte is read through volatile (never merged with another read or elided), and the acquire
// fences keep the seq / fields / seq order. Byte reads also work on any alignment, so the
// tests' plain byte arrays read the same way.
void ReadBytes(const std::byte* from, void* to, std::size_t n) noexcept
{
	const volatile std::byte* v = from;
	auto* out = static_cast<std::byte*>(to);
	for (std::size_t i = 0; i < n; ++i)
		out[i] = v[i];
}

std::uint32_t ReadU32(const std::byte* at) noexcept
{
	std::uint32_t value = 0;
	ReadBytes(at, &value, sizeof value);
	return value;
}

}  // namespace

std::optional<BeltReading> ReadBelt(std::span<const std::byte, kBeltBlockSize> block) noexcept
{
	const std::byte* p = block.data();
	if (ReadU32(p + 0) != kBeltMagic || ReadU32(p + 4) != kBeltVersion)
		return std::nullopt;

	const std::uint32_t seq = ReadU32(p + 8);
	if (seq % 2 != 0)
		return std::nullopt;  // a write is under way
	std::atomic_thread_fence(std::memory_order_acquire);
	float mph = 0.0f;
	ReadBytes(p + 12, &mph, sizeof mph);
	const std::uint32_t moving = ReadU32(p + 16);
	std::atomic_thread_fence(std::memory_order_acquire);
	if (ReadU32(p + 8) != seq)
		return std::nullopt;  // the helper wrote while this read

	if (!std::isfinite(mph) || mph < 0.0f || mph > kBeltMaxMph || moving > 1)
		return std::nullopt;
	return BeltReading{ .seq = seq, .mph = mph, .moving = moving == 1 };
}

void BeltFreshness::Seen(std::uint32_t seq, std::int64_t nowMs) noexcept
{
	if (!_haveSeq) {
		_haveSeq = true;
		_seq = seq;
		return;
	}
	if (seq != _seq) {
		_seq = seq;
		_changed = true;
		_changedAtMs = nowMs;
	}
}

bool BeltFreshness::Fresh(std::int64_t nowMs) const noexcept
{
	return _changed && nowMs - _changedAtMs <= kFreshMs;
}

Gait GaitFor(float mph, bool sprinting, bool sneaking, bool walking, bool running) noexcept
{
	if (sprinting)
		return Gait::Sprint;
	const bool run = walking != running ? running : mph >= kRunFromMph;
	if (sneaking)
		return run ? Gait::SneakRun : Gait::SneakWalk;
	return run ? Gait::Run : Gait::Walk;
}

float BaseSpeed(Gait gait) noexcept
{
	switch (gait) {
	case Gait::Walk:
		return 80.1f;
	case Gait::Run:
		return 370.0f;
	case Gait::Sprint:
		return 500.0f;
	case Gait::SneakWalk:
		return 47.2f;
	case Gait::SneakRun:
		return 222.0f;
	}
	return 370.0f;
}

const char* GaitName(Gait gait) noexcept
{
	switch (gait) {
	case Gait::Walk:
		return "walk";
	case Gait::Run:
		return "run";
	case Gait::Sprint:
		return "sprint";
	case Gait::SneakWalk:
		return "sneak walk";
	case Gait::SneakRun:
		return "sneak run";
	}
	return "run";
}

float SpeedMultFor(float mph, Gait gait, float scale) noexcept
{
	if (!std::isfinite(mph) || mph <= 0.0f)
		return kMinSpeedMult;
	if (!std::isfinite(scale) || scale <= 0.0f)
		scale = 1.0f;
	const float mult = 100.0f * mph * scale * kUnitsPerSecPerMph / BaseSpeed(gait);
	return std::clamp(mult, kMinSpeedMult, kMaxSpeedMult);
}

void SpeedMatch::Reset(Gait gait) noexcept
{
	_gait = gait;
	_nominal = BaseSpeed(gait);
	_base = _nominal;
	_havePrev = false;
	_dist = 0.0;
	_multSecs = 0.0;
	_spanMs = 0;
}

void SpeedMatch::Sample(std::int64_t ms, float x, float y, float speedMultInEffect) noexcept
{
	if (!std::isfinite(x) || !std::isfinite(y))
		return;
	if (!_havePrev || ms <= _prevMs) {
		_havePrev = true;
		_prevMs = ms;
		_prevX = x;
		_prevY = y;
		_dist = 0.0;
		_multSecs = 0.0;
		_spanMs = 0;
		return;
	}
	const std::int64_t dt = ms - _prevMs;
	const double d = std::hypot(static_cast<double>(x) - _prevX, static_cast<double>(y) - _prevY);
	_prevMs = ms;
	_prevX = x;
	_prevY = y;
	if (d * 1000.0 / static_cast<double>(dt) > kMaxUnitsPerSec || !std::isfinite(speedMultInEffect) || speedMultInEffect <= 0.0f) {
		_dist = 0.0;
		_multSecs = 0.0;
		_spanMs = 0;
		return;
	}
	_dist += d;
	_multSecs += speedMultInEffect / 100.0 * (static_cast<double>(dt) / 1000.0);
	_spanMs += dt;
	if (_spanMs < kWindowMs)
		return;

	const double expected = _base * _multSecs;
	if (_multSecs > 0.0 && _dist >= kBlockedBelow * expected) {
		const double measured = std::clamp(_dist / _multSecs, static_cast<double>(_nominal * kMinOfNominal),
			static_cast<double>(_nominal * kMaxOfNominal));
		_base = static_cast<float>(_base + 0.5 * (measured - _base));
	}
	_dist = 0.0;
	_multSecs = 0.0;
	_spanMs = 0;
}

float SpeedMatch::SpeedMultFor(float targetUps) const noexcept
{
	if (!std::isfinite(targetUps) || targetUps <= 0.0f || !(_base > 0.0f))
		return kMinSpeedMult;
	return std::clamp(100.0f * targetUps / _base, kMinSpeedMult, kMaxSpeedMult);
}

bool SneakGuard::ShouldTry(bool sneaking, bool allowed, std::int64_t nowMs) noexcept
{
	if (!sneaking) {
		_tries = 0;
		_gaveUp = false;
		return false;
	}
	if (!allowed || _gaveUp)
		return false;
	if (_inFlight) {
		if (nowMs - _sentMs < kStaleMs)
			return false;
		_inFlight = false;
		_doneMs = _sentMs + kStaleMs;
	}
	if (_tries >= kMaxTries) {
		_gaveUp = true;
		return false;
	}
	return _tries == 0 || nowMs - _doneMs >= kCooldownMs;
}

void SneakGuard::Tried(std::int64_t nowMs) noexcept
{
	++_tries;
	_sentMs = nowMs;
	_inFlight = true;
}

void SneakGuard::Done(std::int64_t nowMs) noexcept
{
	if (!_inFlight)
		return;
	_inFlight = false;
	_doneMs = nowMs;
}

SpeedTest::SpeedTest(std::uint32_t seed) : _byLetter(kScales)
{
	std::mt19937 rng(seed);
	std::shuffle(_byLetter.begin(), _byLetter.end(), rng);
}

bool SpeedTest::Advance(std::int64_t drivingMs) noexcept
{
	if (_index < 0) {
		_index = 0;
		_elapsed = 0;
		return true;
	}
	if (drivingMs <= 0)
		return false;
	_elapsed += drivingMs;
	if (_elapsed < kStepMs)
		return false;
	_index = (_index + 1) % static_cast<int>(_byLetter.size());
	_elapsed = 0;
	return true;
}

float SpeedTest::ScaleOf(char letter) const noexcept
{
	const int i = letter - 'A';
	return i >= 0 && i < static_cast<int>(_byLetter.size()) ? _byLetter[static_cast<std::size_t>(i)] : 0.0f;
}

float SpeedMultChange::To(float current, float target) noexcept
{
	if (!std::isfinite(current) || !std::isfinite(target))
		return 0.0f;
	const float natural = current - _held;
	const float wanted = target - natural;
	const float held = std::clamp(wanted, -kMaxSpeedMultChange, kMaxSpeedMultChange);
	_bounded = held != wanted;
	const float amount = held - _held;
	_held = held;
	return amount;
}

float SpeedMultChange::Clear() noexcept
{
	const float amount = -_held;
	_held = 0.0f;
	_bounded = false;
	return amount;
}

void SpeedMultChange::Forget() noexcept
{
	_held = 0.0f;
	_bounded = false;
}

DriveDecision Decide(const DriveInputs& in) noexcept
{
	if (!in.enabled)
		return { false, "belt_drives is off" };
	if (!in.gameLoaded)
		return { false, "no game loaded" };
	if (!in.fresh)
		return { false, "no fresh belt reading" };
	if (!in.moving || !(in.mph > 0.0f))
		return { false, "belt stopped" };
	if (in.menuOpen)
		return { false, "a menu is open" };
	if (in.mounted)
		return { false, "mounted" };
	if (in.sitting)
		return { false, "sitting" };
	if (in.dead)
		return { false, "dead" };
	return { true, "driving" };
}

}  // namespace sr
