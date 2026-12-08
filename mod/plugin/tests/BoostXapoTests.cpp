#include <doctest/doctest.h>

#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>
#include <string>
#include <vector>

#include "BoostXapo.h"

using namespace sr;

namespace {

WAVEFORMATEX FloatFormat(WORD channels, DWORD rate = 48000)
{
	WAVEFORMATEX f{};
	f.wFormatTag = WAVE_FORMAT_IEEE_FLOAT;
	f.nChannels = channels;
	f.nSamplesPerSec = rate;
	f.wBitsPerSample = 32;
	f.nBlockAlign = static_cast<WORD>(channels * 4);
	f.nAvgBytesPerSec = rate * f.nBlockAlign;
	f.cbSize = 0;
	return f;
}

WAVEFORMATEXTENSIBLE FloatFormatEx(WORD channels, DWORD rate = 48000)
{
	WAVEFORMATEXTENSIBLE f{};
	f.Format = FloatFormat(channels, rate);
	f.Format.wFormatTag = WAVE_FORMAT_EXTENSIBLE;
	f.Format.cbSize = sizeof(WAVEFORMATEXTENSIBLE) - sizeof(WAVEFORMATEX);
	f.Samples.wValidBitsPerSample = 32;
	f.dwChannelMask = 3;
	f.SubFormat = xa27::SUBTYPE_IEEE_FLOAT;
	return f;
}

WAVEFORMATEX Pcm16(WORD channels, DWORD rate = 48000)
{
	WAVEFORMATEX f = FloatFormat(channels, rate);
	f.wFormatTag = WAVE_FORMAT_PCM;
	f.wBitsPerSample = 16;
	f.nBlockAlign = static_cast<WORD>(channels * 2);
	f.nAvgBytesPerSec = rate * f.nBlockAlign;
	return f;
}

bool Lock(BoostXapo& x, const WAVEFORMATEX& in, const WAVEFORMATEX& out, UINT32 frames = 480)
{
	const xa27::XAPO_LOCKFORPROCESS_BUFFER_PARAMETERS i{ &in, frames };
	const xa27::XAPO_LOCKFORPROCESS_BUFFER_PARAMETERS o{ &out, frames };
	return SUCCEEDED(x.LockForProcess(1, &i, 1, &o));
}

// One in-place pass over buf (interleaved), as XAudio2 calls it.
xa27::XAPO_PROCESS_BUFFER_PARAMETERS Run(BoostXapo& x, std::vector<float>& buf, UINT32 frames, xa27::XAPO_BUFFER_FLAGS flags = xa27::XAPO_BUFFER_VALID, BOOL enabled = TRUE)
{
	const xa27::XAPO_PROCESS_BUFFER_PARAMETERS in{ buf.data(), flags, frames };
	xa27::XAPO_PROCESS_BUFFER_PARAMETERS out{ buf.data(), xa27::XAPO_BUFFER_SILENT, frames };
	x.Process(1, &in, 1, &out, enabled);
	return out;
}

}  // namespace

TEST_CASE("IsFloat32Format")
{
	const auto f = FloatFormat(2);
	const auto ex = FloatFormatEx(2);
	const auto pcm = Pcm16(2);
	CHECK(IsFloat32Format(&f));
	CHECK(IsFloat32Format(&ex.Format));
	CHECK_FALSE(IsFloat32Format(&pcm));
	CHECK_FALSE(IsFloat32Format(nullptr));

	auto exPcm = FloatFormatEx(2);
	exPcm.SubFormat.Data1 = 1;  // KSDATAFORMAT_SUBTYPE_PCM
	CHECK_FALSE(IsFloat32Format(&exPcm.Format));
	auto exShort = FloatFormatEx(2);
	exShort.Format.cbSize = 0;
	CHECK_FALSE(IsFloat32Format(&exShort.Format));
	auto noChannels = FloatFormat(0);
	CHECK_FALSE(IsFloat32Format(&noChannels));
	auto badAlign = FloatFormat(2);
	badAlign.nBlockAlign = 4;
	CHECK_FALSE(IsFloat32Format(&badAlign));
	auto float64 = FloatFormat(2);
	float64.wBitsPerSample = 64;
	float64.nBlockAlign = 16;
	CHECK_FALSE(IsFloat32Format(&float64));
}

TEST_CASE("BoostXapo answers IUnknown, IXAPO and IXAPOParameters, and never deletes itself")
{
	auto* x = new BoostXapo(4.0f);  // leaked on purpose, as in the plugin
	CHECK(x->RefCount() == 1);

	void* p = nullptr;
	CHECK(x->QueryInterface(xa27::IID_IXAPO, &p) == S_OK);
	CHECK(p == static_cast<xa27::IXAPO*>(x));
	CHECK(x->RefCount() == 2);
	CHECK(x->QueryInterface(IID_IUnknown, &p) == S_OK);
	CHECK(p == static_cast<xa27::IXAPO*>(x));
	CHECK(x->RefCount() == 3);
	CHECK(x->QueryInterface(xa27::IID_IXAPOParameters, &p) == S_OK);
	CHECK(p == static_cast<xa27::IXAPOParameters*>(x));
	CHECK(x->RefCount() == 4);

	// Through the other interface's vtable, the same object answers.
	REQUIRE(p != nullptr);
	auto* params = static_cast<xa27::IXAPOParameters*>(p);
	void* q = nullptr;
	CHECK(params->QueryInterface(xa27::IID_IXAPO, &q) == S_OK);
	CHECK(q == static_cast<xa27::IXAPO*>(x));
	CHECK(x->RefCount() == 5);
	CHECK(params->Release() == 4);

	p = reinterpret_cast<void*>(1);
	const GUID other = { 0x12345678, 0, 0, { 0, 0, 0, 0, 0, 0, 0, 0 } };
	CHECK(x->QueryInterface(other, &p) == E_NOINTERFACE);
	CHECK(p == nullptr);
	CHECK(x->QueryInterface(xa27::IID_IXAPO, nullptr) == E_POINTER);

	for (ULONG n = 3; n != static_cast<ULONG>(-1); --n)
		CHECK(x->Release() == n);
	CHECK(x->Release() == 0);  // never below zero, never freed
	CHECK(x->Gain() == 4.0f);
}

TEST_CASE("BoostXapo IXAPOParameters: set is ignored, get zero-fills")
{
	BoostXapo x(4.0f);
	xa27::IXAPOParameters& p = x;
	const unsigned char junk[16] = { 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16 };
	p.SetParameters(junk, sizeof junk);
	p.SetParameters(nullptr, 0);
	CHECK(x.Gain() == 4.0f);
	unsigned char got[8];
	std::memset(got, 0xAB, sizeof got);
	p.GetParameters(got, sizeof got);
	for (const unsigned char b : got)
		CHECK(b == 0);
	p.GetParameters(nullptr, 8);
}

TEST_CASE("BoostXapo registration properties: in place, one buffer each way")
{
	BoostXapo x(2.0f);
	xa27::XAPO_REGISTRATION_PROPERTIES* props = nullptr;
	REQUIRE(x.GetRegistrationProperties(&props) == S_OK);
	REQUIRE(props != nullptr);
	CHECK(IsEqualGUID(props->clsid, BoostXapo::kClsid));
	CHECK(std::wstring(props->FriendlyName) == std::wstring(L"SkyrimRunner gain"));
	const UINT32 want = xa27::XAPO_FLAG_CHANNELS_MUST_MATCH | xa27::XAPO_FLAG_FRAMERATE_MUST_MATCH |
	                    xa27::XAPO_FLAG_BITSPERSAMPLE_MUST_MATCH | xa27::XAPO_FLAG_BUFFERCOUNT_MUST_MATCH |
	                    xa27::XAPO_FLAG_INPLACE_SUPPORTED | xa27::XAPO_FLAG_INPLACE_REQUIRED;
	CHECK(props->Flags == want);
	CHECK(props->MinInputBufferCount == 1);
	CHECK(props->MaxInputBufferCount == 1);
	CHECK(props->MinOutputBufferCount == 1);
	CHECK(props->MaxOutputBufferCount == 1);
	CoTaskMemFree(props);
	CHECK(x.GetRegistrationProperties(nullptr) == E_POINTER);
}

TEST_CASE("BoostXapo format negotiation: float32 with matching channels and rate")
{
	BoostXapo x(2.0f);
	const auto out = FloatFormat(2);
	const auto in = FloatFormatEx(2);
	WAVEFORMATEX* suggested = nullptr;
	CHECK(x.IsInputFormatSupported(&out, &in.Format, &suggested) == S_OK);
	CHECK(suggested == nullptr);
	CHECK(x.IsOutputFormatSupported(&in.Format, &out, &suggested) == S_OK);
	CHECK(suggested == nullptr);
	CHECK(x.IsInputFormatSupported(&out, &in.Format, nullptr) == S_OK);

	const auto mono = FloatFormat(1);
	CHECK(x.IsInputFormatSupported(&out, &mono, &suggested) == xa27::XAPO_E_FORMAT_UNSUPPORTED);
	REQUIRE(suggested != nullptr);
	CHECK(IsFloat32Format(suggested));
	CHECK(suggested->nChannels == 2);
	CHECK(suggested->nSamplesPerSec == 48000);
	CoTaskMemFree(suggested);
	suggested = nullptr;

	const auto pcm = Pcm16(2);
	CHECK(x.IsOutputFormatSupported(&out, &pcm, &suggested) == xa27::XAPO_E_FORMAT_UNSUPPORTED);
	REQUIRE(suggested != nullptr);
	CHECK(IsFloat32Format(suggested));
	CoTaskMemFree(suggested);

	const auto rate = FloatFormat(2, 44100);
	CHECK(x.IsInputFormatSupported(&out, &rate, nullptr) == xa27::XAPO_E_FORMAT_UNSUPPORTED);
	CHECK(x.IsInputFormatSupported(nullptr, &in.Format, nullptr) == E_POINTER);
}

TEST_CASE("BoostXapo LockForProcess accepts float32 only and tracks the lock")
{
	BoostXapo x(2.0f);
	CHECK_FALSE(x.Locked());
	const auto pcm = Pcm16(2);
	CHECK_FALSE(Lock(x, pcm, pcm));
	CHECK_FALSE(x.Locked());
	CHECK_FALSE(Lock(x, FloatFormat(2), FloatFormat(1)));
	CHECK_FALSE(Lock(x, FloatFormat(2), FloatFormat(2, 44100)));

	const auto f = FloatFormat(2);
	const xa27::XAPO_LOCKFORPROCESS_BUFFER_PARAMETERS p{ &f, 480 };
	CHECK(x.LockForProcess(0, &p, 1, &p) == E_INVALIDARG);
	CHECK(x.LockForProcess(1, &p, 2, &p) == E_INVALIDARG);
	CHECK(x.LockForProcess(1, nullptr, 1, &p) == E_INVALIDARG);
	const xa27::XAPO_LOCKFORPROCESS_BUFFER_PARAMETERS noFormat{ nullptr, 480 };
	CHECK(x.LockForProcess(1, &noFormat, 1, &p) == xa27::XAPO_E_FORMAT_UNSUPPORTED);

	CHECK(Lock(x, FloatFormatEx(6).Format, FloatFormat(6)));
	CHECK(x.Locked());
	x.UnlockForProcess();
	CHECK_FALSE(x.Locked());
	CHECK(x.Initialize(nullptr, 0) == S_OK);
	CHECK(x.CalcInputFrames(480) == 480);
	CHECK(x.CalcOutputFrames(441) == 441);
}

TEST_CASE("BoostXapo LockForProcess configures the limiter")
{
	BoostXapo x(4.0f);
	REQUIRE(Lock(x, FloatFormat(2), FloatFormat(2)));
	CHECK(x.Channels() == 2);
	CHECK(x.LatencyFrames() == 240);
	x.UnlockForProcess();
	REQUIRE(Lock(x, FloatFormatEx(8, 96000).Format, FloatFormat(8, 96000)));
	CHECK(x.Channels() == 8);
	CHECK(x.LatencyFrames() == 480);
}

TEST_CASE("BoostXapo: delayed by the latency, ramps 1 -> gain over the first buffer, then holds it")
{
	BoostXapo x(4.0f);
	REQUIRE(Lock(x, FloatFormat(2), FloatFormat(2)));
	const UINT32 n = 480;
	const std::size_t d = x.LatencyFrames();
	std::vector<float> buf(n * 2, 0.1f);
	const auto out = Run(x, buf, n);
	CHECK(out.BufferFlags == xa27::XAPO_BUFFER_VALID);
	CHECK(out.ValidFrameCount == n);
	CHECK(x.ProcessCalls() == 1);
	for (std::size_t i = 0; i < d; ++i)
		CHECK(buf[i * 2] == 0.0f);  // the delay line starts silent
	for (std::size_t i = d; i < n; ++i) {
		const float g = 1.0f + 3.0f * static_cast<float>(i - d + 1) / static_cast<float>(n);
		CHECK(buf[i * 2] == doctest::Approx(0.1f * g).epsilon(1e-5));
		CHECK(buf[i * 2 + 1] == buf[i * 2]);
	}

	for (int pass = 0; pass < 3; ++pass) {
		std::fill(buf.begin(), buf.end(), -0.2f);
		Run(x, buf, n);
	}
	for (const float s : buf)
		CHECK(s == doctest::Approx(-0.8f).epsilon(1e-6));
	CHECK(x.ClampedSamples() == 0);
}

TEST_CASE("BoostXapo limits: x4 of full scale stays under -1 dBFS")
{
	BoostXapo x(4.0f);
	REQUIRE(Lock(x, FloatFormat(2), FloatFormat(2)));
	std::vector<float> buf(480 * 2);
	float peak = 0.0f;
	for (int pass = 0; pass < 200; ++pass) {
		for (std::size_t i = 0; i < 480; ++i) {
			const float s = static_cast<float>(std::sin(0.13 * static_cast<double>(pass * 480 + i)));
			buf[i * 2] = s;
			buf[i * 2 + 1] = -s;
		}
		Run(x, buf, 480);
		for (const float v : buf)
			peak = (std::max)(peak, std::fabs(v));
	}
	CHECK(peak <= PeakLimiter::kCeiling);
	CHECK(peak > 0.85f);
	CHECK(x.ClampedSamples() == 0);
}

TEST_CASE("BoostXapo SetGain ramps across the next buffer; bad gains are sanitised")
{
	BoostXapo x(2.0f);
	REQUIRE(Lock(x, FloatFormat(1), FloatFormat(1)));
	const std::size_t d = x.LatencyFrames();
	std::vector<float> buf(d + 100, 0.1f);
	Run(x, buf, static_cast<UINT32>(buf.size()));  // ramps 1 -> 2
	std::fill(buf.begin(), buf.end(), 0.1f);
	Run(x, buf, static_cast<UINT32>(buf.size()));
	CHECK(buf.back() == doctest::Approx(0.2f));

	x.SetGain(3.0f);
	CHECK(x.Gain() == 3.0f);
	std::fill(buf.begin(), buf.end(), 0.1f);
	Run(x, buf, static_cast<UINT32>(buf.size()));  // ramps 2 -> 3; output lags by d
	const float n = static_cast<float>(buf.size());
	CHECK(buf[d] == doctest::Approx(0.1f * (2.0f + 1.0f / n)));
	CHECK(buf.back() == doctest::Approx(0.1f * (2.0f + 100.0f / n)));

	x.SetGain(std::numeric_limits<float>::quiet_NaN());
	CHECK(x.Gain() == 1.0f);
	x.SetGain(std::numeric_limits<float>::infinity());
	CHECK(x.Gain() == 1.0f);
	x.SetGain(100.0f);
	CHECK(x.Gain() == 16.0f);
	x.SetGain(-2.0f);
	CHECK(x.Gain() == 0.0f);
	CHECK(BoostXapo(std::numeric_limits<float>::quiet_NaN()).Gain() == 1.0f);
}

TEST_CASE("BoostXapo: a silent input still drains the delay line")
{
	BoostXapo x(2.0f);
	REQUIRE(Lock(x, FloatFormat(1), FloatFormat(1)));
	const std::size_t d = x.LatencyFrames();
	std::vector<float> buf(d, 0.1f);
	Run(x, buf, static_cast<UINT32>(d));
	// The next buffer arrives silent; its memory may hold anything.
	std::vector<float> next(d + 10, 123.0f);
	const auto out = Run(x, next, static_cast<UINT32>(next.size()), xa27::XAPO_BUFFER_SILENT);
	CHECK(out.BufferFlags == xa27::XAPO_BUFFER_VALID);
	CHECK(out.ValidFrameCount == next.size());
	CHECK(next[d - 1] == doctest::Approx(0.2f));  // the last delayed frame, ramp done
	for (std::size_t i = d; i < next.size(); ++i)
		CHECK(next[i] == 0.0f);
}

TEST_CASE("BoostXapo thru (IsEnabled FALSE) ramps the boost to 1 but keeps the delay and the limit")
{
	BoostXapo x(4.0f);
	REQUIRE(Lock(x, FloatFormat(1), FloatFormat(1)));
	std::vector<float> buf(480, 0.1f);
	for (int pass = 0; pass < 3; ++pass) {
		std::fill(buf.begin(), buf.end(), 0.1f);
		Run(x, buf, 480);
	}
	CHECK(buf.back() == doctest::Approx(0.4f));
	CHECK(x.LastPassEnabled());
	for (int pass = 0; pass < 3; ++pass) {
		std::fill(buf.begin(), buf.end(), 0.1f);
		Run(x, buf, 480, xa27::XAPO_BUFFER_VALID, FALSE);
	}
	CHECK(buf.back() == doctest::Approx(0.1f));
	CHECK_FALSE(x.LastPassEnabled());
	CHECK(x.Gain() == 4.0f);  // the setting itself is unchanged
}

TEST_CASE("BoostXapo out-of-place matches in-place")
{
	BoostXapo a(4.0f), b(4.0f);
	REQUIRE(Lock(a, FloatFormat(2), FloatFormat(2)));
	REQUIRE(Lock(b, FloatFormat(2), FloatFormat(2)));
	std::vector<float> inPlace(960), src(960), dst(960, 9.0f);
	for (int pass = 0; pass < 4; ++pass) {
		for (std::size_t i = 0; i < 960; ++i)
			src[i] = inPlace[i] = static_cast<float>(std::sin(0.01 * static_cast<double>(pass * 960 + i)));
		Run(a, inPlace, 480);
		const xa27::XAPO_PROCESS_BUFFER_PARAMETERS ip{ src.data(), xa27::XAPO_BUFFER_VALID, 480 };
		xa27::XAPO_PROCESS_BUFFER_PARAMETERS op{ dst.data(), xa27::XAPO_BUFFER_SILENT, 480 };
		b.Process(1, &ip, 1, &op, TRUE);
		CHECK(op.BufferFlags == xa27::XAPO_BUFFER_VALID);
		CHECK(dst == inPlace);
	}
}

TEST_CASE("BoostXapo Process ignores bad parameter counts and an unlocked state")
{
	BoostXapo x(4.0f);
	std::vector<float> buf(8, 0.5f);
	const xa27::XAPO_PROCESS_BUFFER_PARAMETERS in{ buf.data(), xa27::XAPO_BUFFER_VALID, 4 };
	xa27::XAPO_PROCESS_BUFFER_PARAMETERS out{ buf.data(), xa27::XAPO_BUFFER_VALID, 4 };
	x.Process(1, &in, 1, &out, TRUE);  // never locked: nothing touched
	CHECK(buf[0] == 0.5f);
	x.Process(0, &in, 1, &out, TRUE);
	x.Process(1, nullptr, 1, &out, TRUE);
	x.Process(1, &in, 1, nullptr, TRUE);
	CHECK(buf[0] == 0.5f);

	REQUIRE(Lock(x, FloatFormat(2), FloatFormat(2)));
	x.UnlockForProcess();
	xa27::XAPO_PROCESS_BUFFER_PARAMETERS out2{ buf.data(), xa27::XAPO_BUFFER_VALID, 99 };
	const xa27::XAPO_PROCESS_BUFFER_PARAMETERS silent{ buf.data(), xa27::XAPO_BUFFER_SILENT, 4 };
	x.Process(1, &silent, 1, &out2, TRUE);  // unlocked again: passes through as it came
	CHECK(buf[0] == 0.5f);
	CHECK(out2.BufferFlags == xa27::XAPO_BUFFER_SILENT);
	CHECK(out2.ValidFrameCount == 4);
	CHECK(x.ProcessCalls() == 0);
}
