#include "PeakLimiter.h"

#include <algorithm>
#include <cmath>

namespace sr {

namespace {

// The required gain aims a hair under the ceiling, so float rounding in
// sample x gain can't land above it (the clamp would then count it).
constexpr float kTarget = PeakLimiter::kCeiling * (1.0f - 1.0f / 1048576.0f);
constexpr float kMaxInput = 1.0e6f;
constexpr unsigned kMaxChannels = 64;

float SaneGain(float g) noexcept
{
	if (!std::isfinite(g))
		return 1.0f;
	return std::clamp(g, 0.0f, 16.0f);
}

}  // namespace

bool PeakLimiter::Configure(unsigned channels, unsigned sampleRate) noexcept
{
	_channels = 0;
	if (channels == 0 || channels > kMaxChannels || sampleRate < 1000 || sampleRate > 200000)
		return false;
	const auto delay = static_cast<unsigned>(std::lround(kLookaheadSeconds * sampleRate));
	try {
		_delay.assign(static_cast<std::size_t>(delay) * channels, 0.0f);
		_minRing.assign(static_cast<std::size_t>(delay) + 2, MinEntry{});
		_avgRing.assign(static_cast<std::size_t>(delay) + 1, 1.0f);
	} catch (...) {
		return false;
	}
	_delayFrames = delay;
	_window = delay + 1;
	_releaseCoeff = static_cast<float>(1.0 - std::exp(-1.0 / (kReleaseSeconds * sampleRate)));
	_channels = channels;
	Reset();
	return true;
}

void PeakLimiter::Reset() noexcept
{
	std::fill(_delay.begin(), _delay.end(), 0.0f);
	_delayPos = 0;
	_minHead = 0;
	_minCount = 0;
	std::fill(_avgRing.begin(), _avgRing.end(), 1.0f);
	_avgPos = 0;
	_avgSum = static_cast<double>(_avgRing.size());
	_released = 1.0f;
	_lastReduction = 1.0f;
	_frame = 0;
}

void PeakLimiter::Process(const float* in, float* out, std::size_t frames, float gainStart, float gainEnd) noexcept
{
	if (!Configured() || !out || frames == 0)
		return;
	const unsigned ch = _channels;
	const float g0 = SaneGain(gainStart);
	const float g1 = SaneGain(gainEnd);
	const std::size_t minCap = _minRing.size();
	float x[kMaxChannels];

	for (std::size_t f = 0; f < frames; ++f) {
		// 1. The boosted input frame and the gain it would need.
		const float g = f + 1 == frames ? g1 : g0 + (g1 - g0) * (static_cast<float>(f + 1) / static_cast<float>(frames));
		float peak = 0.0f;
		for (unsigned c = 0; c < ch; ++c) {
			float v = in ? in[f * ch + c] : 0.0f;
			if (!(std::fabs(v) <= kMaxInput))
				v = 0.0f;  // NaN or infinity
			x[c] = v * g;
			peak = std::max(peak, std::fabs(x[c]));
		}
		const float required = peak > kTarget ? kTarget / peak : 1.0f;

		// 2. Sliding minimum of the required gain over the last W frames.
		while (_minCount > 0 && _minRing[(_minHead + _minCount - 1) % minCap].value >= required)
			--_minCount;
		_minRing[(_minHead + _minCount) % minCap] = MinEntry{ _frame, required };
		++_minCount;
		while (_minRing[_minHead].frame + _window <= _frame) {
			_minHead = (_minHead + 1) % minCap;
			--_minCount;
		}
		const float held = _minRing[_minHead].value;

		// 3. Release: drift back towards 1, never above what's held.
		_released = std::min(held, _released + (1.0f - _released) * _releaseCoeff);

		// 4. W-frame moving average: a linear attack ramp, still under every
		//    required gain in the window.
		_avgSum += static_cast<double>(_released) - static_cast<double>(_avgRing[_avgPos]);
		_avgRing[_avgPos] = _released;
		if (++_avgPos == _avgRing.size()) {
			_avgPos = 0;
			double exact = 0.0;  // drop any drift once per window
			for (const float v : _avgRing)
				exact += v;
			_avgSum = exact;
		}
		float reduction = static_cast<float>(_avgSum / static_cast<double>(_window));
		reduction = std::min(reduction, 1.0f);
		_lastReduction = reduction;

		// 5. The frame leaving the delay line gets it; the new frame goes in.
		float* slot = &_delay[_delayPos * ch];
		for (unsigned c = 0; c < ch; ++c) {
			float y = slot[c] * reduction;
			slot[c] = x[c];
			if (y > kCeiling || y < -kCeiling) {
				y = y > 0.0f ? kCeiling : -kCeiling;
				++_clamped;
			}
			out[f * ch + c] = y;
		}
		if (++_delayPos == _delayFrames)
			_delayPos = 0;
		++_frame;
	}
}

}  // namespace sr
