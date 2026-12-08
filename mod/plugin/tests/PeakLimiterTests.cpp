#include <doctest/doctest.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>
#include <random>
#include <vector>

#include "PeakLimiter.h"

using namespace sr;

namespace {

constexpr float kC = PeakLimiter::kCeiling;

// Runs the whole signal through in blocks of `block` frames (in place).
std::vector<float> Run(PeakLimiter& l, std::vector<float> sig, std::size_t block, float gain)
{
	const unsigned ch = l.Channels();
	const std::size_t frames = sig.size() / ch;
	for (std::size_t pos = 0; pos < frames; pos += block) {
		const std::size_t n = std::min(block, frames - pos);
		l.Process(sig.data() + pos * ch, sig.data() + pos * ch, n, gain, gain);
	}
	return sig;
}

std::vector<float> Sine(unsigned ch, std::size_t frames, float amp, double hz, unsigned rate = 48000)
{
	std::vector<float> v(frames * ch);
	for (std::size_t i = 0; i < frames; ++i)
		for (unsigned c = 0; c < ch; ++c)
			v[i * ch + c] = amp * static_cast<float>(std::sin(2 * 3.141592653589793 * hz * static_cast<double>(i) / rate));
	return v;
}

float MaxAbs(const std::vector<float>& v)
{
	float m = 0;
	for (const float s : v)
		m = std::max(m, std::fabs(s));
	return m;
}

}  // namespace

TEST_CASE("PeakLimiter Configure: bounds and latency")
{
	PeakLimiter l;
	CHECK_FALSE(l.Configured());
	CHECK_FALSE(l.Configure(0, 48000));
	CHECK_FALSE(l.Configure(65, 48000));
	CHECK_FALSE(l.Configure(2, 999));
	CHECK_FALSE(l.Configure(2, 200001));
	CHECK_FALSE(l.Configured());

	REQUIRE(l.Configure(2, 48000));
	CHECK(l.Configured());
	CHECK(l.Channels() == 2);
	CHECK(l.LatencyFrames() == 240);  // 5 ms
	REQUIRE(l.Configure(8, 96000));
	CHECK(l.LatencyFrames() == 480);
	REQUIRE(l.Configure(1, 44100));
	CHECK(l.LatencyFrames() == 221);  // round(220.5)
	CHECK_FALSE(l.Configure(0, 48000));
	CHECK_FALSE(l.Configured());  // a failed Configure leaves it unconfigured
}

TEST_CASE("PeakLimiter is exactly gain x input, delayed, below the ceiling")
{
	PeakLimiter l;
	REQUIRE(l.Configure(2, 48000));
	const auto in = Sine(2, 48000, 0.2f, 440.0);  // x4 = 0.8, under 0.891
	const auto out = Run(l, in, 480, 4.0f);
	const std::size_t d = l.LatencyFrames();
	for (std::size_t i = 0; i < d * 2; ++i)
		CHECK(out[i] == 0.0f);  // the delay line starts silent
	for (std::size_t i = d; i < 48000; ++i) {
		CHECK(out[i * 2] == doctest::Approx(4.0f * in[(i - d) * 2]).epsilon(1e-6));
		CHECK(out[i * 2 + 1] == out[i * 2]);
	}
	CHECK(l.GainReduction() == 1.0f);
	CHECK(l.ClampedSamples() == 0);
}

TEST_CASE("PeakLimiter: an impulse comes out LatencyFrames() later")
{
	PeakLimiter l;
	REQUIRE(l.Configure(1, 48000));
	std::vector<float> in(1000, 0.0f);
	in[100] = 0.1f;
	const auto out = Run(l, in, 64, 2.0f);
	for (std::size_t i = 0; i < out.size(); ++i)
		CHECK(out[i] == (i == 100 + l.LatencyFrames() ? 0.2f : 0.0f));
}

TEST_CASE("PeakLimiter never needs its clamp: brutal signals stay within the ceiling")
{
	std::mt19937 rng(7);
	for (const unsigned rate : { 44100u, 48000u, 96000u }) {
		for (const unsigned ch : { 1u, 2u, 8u }) {
			PeakLimiter l;
			REQUIRE(l.Configure(ch, rate));
			std::vector<float> sig;
			std::uniform_real_distribution<float> u(-1.0f, 1.0f);
			// Quiet, then full-scale noise, single-sample spikes, a square wave,
			// DC, silence, and full-scale noise again.
			for (std::size_t i = 0; i < rate / 2 * ch; ++i)
				sig.push_back(0.05f * u(rng));
			for (std::size_t i = 0; i < rate / 2 * ch; ++i)
				sig.push_back(u(rng));
			for (std::size_t i = 0; i < rate / 4; ++i)
				for (unsigned c = 0; c < ch; ++c)
					sig.push_back(i % 997 == 0 ? 1.0f : 0.01f);
			for (std::size_t i = 0; i < rate / 4; ++i)
				for (unsigned c = 0; c < ch; ++c)
					sig.push_back((i / 37) % 2 ? 1.0f : -1.0f);
			for (std::size_t i = 0; i < rate / 4 * ch; ++i)
				sig.push_back(1.0f);
			for (std::size_t i = 0; i < rate / 4 * ch; ++i)
				sig.push_back(0.0f);
			for (std::size_t i = 0; i < rate / 2 * ch; ++i)
				sig.push_back(u(rng));
			for (const float gain : { 1.0f, 4.0f, 8.0f, 16.0f }) {
				l.Reset();
				for (const std::size_t block : { std::size_t{ 480 }, std::size_t{ 1 }, std::size_t{ 1023 } }) {
					const auto out = Run(l, sig, block, gain);
					CHECK(MaxAbs(out) <= kC);
				}
			}
			CHECK(l.ClampedSamples() == 0);
		}
	}
}

TEST_CASE("PeakLimiter: the gain dips smoothly ahead of a peak and recovers")
{
	PeakLimiter l;
	REQUIRE(l.Configure(1, 48000));
	const std::size_t d = l.LatencyFrames();
	// 0.1 everywhere (x4 = 0.4, no limiting) with one spike of 1.0 (x4 = 4.0).
	std::vector<float> in(48000, 0.1f);
	in[10000] = 1.0f;
	const auto out = Run(l, in, 480, 4.0f);

	// The spike itself lands exactly on the ceiling, at its delayed position.
	CHECK(out[10000 + d] == doctest::Approx(kC).epsilon(1e-5));
	CHECK(l.ClampedSamples() == 0);
	// Before the dip starts, and long after, the 0.4 passes untouched.
	CHECK(out[9999] == 0.4f);
	CHECK(out[47999] > 0.39f);
	CHECK(out[47999] <= 0.4f);
	// The dip: no step bigger than one window's share of the full reduction.
	float maxStep = 0;
	for (std::size_t i = 10001; i < 48000; ++i) {
		if (i == 10000 + d || i == 10000 + d + 1)
			continue;  // the spike itself
		maxStep = std::max(maxStep, std::fabs(out[i] - out[i - 1]));
	}
	CHECK(maxStep <= 0.4f / static_cast<float>(d + 1) + 1e-6f);
	// Still reduced 20 ms after the spike, mostly recovered after 600 ms.
	CHECK(out[10000 + d + 960] < 0.3f);
	CHECK(out[10000 + d + 28800] > 0.38f);
}

TEST_CASE("PeakLimiter links channels: a peak on one channel lowers both")
{
	PeakLimiter l;
	REQUIRE(l.Configure(2, 48000));
	std::vector<float> in(2 * 4800, 0.1f);
	in[2 * 1000] = 1.0f;  // left only
	const auto out = Run(l, in, 480, 4.0f);
	const std::size_t at = 1000 + l.LatencyFrames();
	CHECK(out[2 * at] == doctest::Approx(kC).epsilon(1e-5));
	CHECK(out[2 * at + 1] == doctest::Approx(0.4f * kC / 4.0f).epsilon(1e-5));
}

TEST_CASE("PeakLimiter ramps the gain across a block and reads nullptr as silence")
{
	PeakLimiter l;
	REQUIRE(l.Configure(1, 48000));
	const std::size_t d = l.LatencyFrames();
	std::vector<float> buf(d + 100, 0.1f);
	l.Process(buf.data(), buf.data(), buf.size(), 1.0f, 2.0f);
	// Output frame d + k is input frame k, whose gain was 1 + (k + 1) / n.
	const float n = static_cast<float>(buf.size());
	CHECK(buf[d] == doctest::Approx(0.1f * (1.0f + 1.0f / n)));
	CHECK(buf[d + 99] == doctest::Approx(0.1f * (1.0f + 100.0f / n)));

	std::vector<float> tail(d + 10, 9.0f);
	l.Process(nullptr, tail.data(), tail.size(), 2.0f, 2.0f);
	CHECK(tail[0] == doctest::Approx(0.1f * (1.0f + 101.0f / n)));  // the delay line's tail
	CHECK(tail[d + 9] == 0.0f);
}

TEST_CASE("PeakLimiter treats NaN and infinity as silence and stays healthy")
{
	PeakLimiter l;
	REQUIRE(l.Configure(1, 48000));
	const std::size_t d = l.LatencyFrames();
	std::vector<float> in(4800, 0.1f);
	in[10] = std::numeric_limits<float>::quiet_NaN();
	in[11] = std::numeric_limits<float>::infinity();
	in[12] = -std::numeric_limits<float>::infinity();
	const auto out = Run(l, in, 480, 4.0f);
	for (const float s : out)
		CHECK(std::isfinite(s));
	CHECK(out[10 + d] == 0.0f);
	CHECK(out[12 + d] == 0.0f);
	CHECK(out[13 + d] == doctest::Approx(0.4f));
	CHECK(l.GainReduction() == 1.0f);

	std::vector<float> one(1, 0.1f);
	l.Process(one.data(), one.data(), 1, std::numeric_limits<float>::quiet_NaN(), 100.0f);  // gains sanitised
	CHECK(std::isfinite(one[0]));
}

TEST_CASE("PeakLimiter in place and out of place agree; Reset clears the state")
{
	std::mt19937 rng(3);
	std::uniform_real_distribution<float> u(-1.0f, 1.0f);
	std::vector<float> in(2 * 9600);
	for (auto& s : in)
		s = u(rng);

	PeakLimiter a, b;
	REQUIRE(a.Configure(2, 48000));
	REQUIRE(b.Configure(2, 48000));
	std::vector<float> inPlace = in, outOfPlace(in.size(), 0.0f);
	for (std::size_t pos = 0; pos < 9600; pos += 480) {
		a.Process(inPlace.data() + pos * 2, inPlace.data() + pos * 2, 480, 4.0f, 4.0f);
		b.Process(in.data() + pos * 2, outOfPlace.data() + pos * 2, 480, 4.0f, 4.0f);
	}
	CHECK(inPlace == outOfPlace);
	CHECK(a.GainReduction() < 1.0f);

	a.Reset();
	CHECK(a.GainReduction() == 1.0f);
	std::vector<float> quiet(2 * 480, 0.1f);
	a.Process(quiet.data(), quiet.data(), 480, 1.0f, 1.0f);
	for (std::size_t i = 0; i < a.LatencyFrames() * 2; ++i)
		CHECK(quiet[i] == 0.0f);  // the delay line was silenced
	CHECK(quiet[a.LatencyFrames() * 2] == 0.1f);
}

TEST_CASE("PeakLimiter unconfigured does nothing")
{
	PeakLimiter l;
	std::vector<float> buf(8, 0.5f);
	l.Process(buf.data(), buf.data(), 4, 4.0f, 4.0f);
	for (const float s : buf)
		CHECK(s == 0.5f);
	l.Reset();
	CHECK(l.GainReduction() == 1.0f);
}
