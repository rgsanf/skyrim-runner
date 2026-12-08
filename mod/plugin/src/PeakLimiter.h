#pragma once
// The volume boost's DSP: a gain stage and a lookahead peak limiter. Pure (std
// only), so the unit tests drive it sample by sample.
//
// Below the ceiling the output is exactly gain x input, delayed by
// LatencyFrames(). When a peak would cross the ceiling, one gain (shared by all
// channels, so the stereo image holds) dips just enough: the dip starts
// LatencyFrames() ahead of the peak and ramps linearly (no step, so no click),
// then recovers with a 200 ms exponential release.
//
// Method: per frame, the required gain r = min(1, ceiling / peak); a sliding
// minimum of r over W = latency + 1 frames; the release on top of that (it may
// only lower the value); then a W-frame moving average. Each of the W averaged
// values is <= r of the frame leaving the delay line, so their mean is too, and
// that frame's output stays within the ceiling. A final clamp only guards float
// rounding; ClampedSamples() counts how often it bit, which should be never.
#include <cstddef>
#include <cstdint>
#include <vector>

namespace sr {

class PeakLimiter
{
public:
	// -1 dBFS: headroom for resampling and the lossy audio stream to the headset.
	static constexpr float kCeiling = 0.89125094f;
	static constexpr double kLookaheadSeconds = 0.005;
	static constexpr double kReleaseSeconds = 0.2;

	// Not real-time: allocates. Returns false, and leaves the limiter
	// unconfigured, for channels outside 1..64, a rate outside 1000..200000 Hz or
	// no memory. Resets all state.
	bool Configure(unsigned channels, unsigned sampleRate) noexcept;
	[[nodiscard]] bool Configured() const noexcept { return _channels != 0; }
	[[nodiscard]] unsigned Channels() const noexcept { return _channels; }
	[[nodiscard]] unsigned LatencyFrames() const noexcept { return _delayFrames; }

	// Real-time (no allocation, no locks): silences the delay line and returns the
	// gain reduction to none.
	void Reset() noexcept;

	// Real-time. frames interleaved frames of Channels() floats. in == nullptr
	// means silence; in may equal out. The gain ramps linearly from gainStart to
	// gainEnd across the frames (each clamped to [0, 16], non-finite = 1).
	// Non-finite input samples count as silence. Unconfigured, it does nothing.
	void Process(const float* in, float* out, std::size_t frames, float gainStart, float gainEnd) noexcept;

	// The gain reduction applied to the last output frame (1 = none).
	[[nodiscard]] float GainReduction() const noexcept { return _lastReduction; }
	// Output samples the final clamp changed (see the header comment).
	[[nodiscard]] std::uint64_t ClampedSamples() const noexcept { return _clamped; }

private:
	struct MinEntry
	{
		std::uint64_t frame;
		float value;
	};

	unsigned _channels{ 0 };
	unsigned _delayFrames{ 0 };  // D
	unsigned _window{ 0 };       // W = D + 1
	float _releaseCoeff{ 0 };    // fraction of the way back to 1 per frame

	std::vector<float> _delay;  // D frames x channels, a ring
	std::size_t _delayPos{ 0 };

	std::vector<MinEntry> _minRing;  // monotonic deque for the sliding minimum
	std::size_t _minHead{ 0 };
	std::size_t _minCount{ 0 };

	std::vector<float> _avgRing;  // the last W released values
	std::size_t _avgPos{ 0 };
	double _avgSum{ 0 };

	float _released{ 1.0f };
	float _lastReduction{ 1.0f };
	std::uint64_t _frame{ 0 };
	std::uint64_t _clamped{ 0 };
};

}  // namespace sr
