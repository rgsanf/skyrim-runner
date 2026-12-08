#pragma once
// Pure, CommonLib-free: shared by the plugin and the unit tests.
#include <cstdint>
#include <utility>

namespace sr {

// Lets a repeated message through at most once per period. Times are milliseconds
// from any monotonic clock.
class Throttle
{
public:
	explicit Throttle(std::int64_t periodMs) noexcept : _period(periodMs) {}

	// True on the first call, then once at least a period after the last true. A
	// clock that went backwards also gets true, so the throttle can't go quiet for
	// good. Refused calls are counted.
	bool Allow(std::int64_t nowMs) noexcept
	{
		if (!_armed || nowMs < _last || nowMs - _last >= _period) {
			_armed = true;
			_last = nowMs;
			return true;
		}
		++_suppressed;
		return false;
	}

	// Calls refused since the last call to this.
	std::uint64_t TakeSuppressed() noexcept { return std::exchange(_suppressed, 0); }

private:
	std::int64_t _period;
	std::int64_t _last{ 0 };
	bool _armed{ false };
	std::uint64_t _suppressed{ 0 };
};

}  // namespace sr
