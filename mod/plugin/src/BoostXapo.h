#pragma once
// The volume boost as one XAPO (an XAudio2 2.7 effect) for Skyrim's mastering
// voice: gain, then a lookahead peak limiter (PeakLimiter), so the limiter sees
// the boosted signal and nothing reaches the device above -1 dBFS.
//
// No CommonLib types: the unit tests drive it directly.
//
// Threads (XAudio2's contract for XAPOs):
// - The thread that calls SetEffectChain (here, the game's main thread) gets
//   QueryInterface, GetRegistrationProperties, Is*FormatSupported, Initialize and
//   LockForProcess. LockForProcess allocates the limiter's buffers.
// - XAudio2's audio thread calls Process: no locks, no allocation, no waiting.
// - SetGain may be called from any thread; Process picks it up on its next pass
//   and ramps to it across that buffer, so a change never clicks.
//
// It also answers IXAPOParameters, accepting and ignoring any parameters: should
// anything address effect 0 of the mastering voice with SetEffectParameters, it
// lands here harmlessly. (In xaudio2_7, GetEffectParameters on an effect without
// IXAPOParameters faulted in the spike.)
//
// Lifetime: an instance is never deleted. Release only counts down, so a late
// Release from XAudio2 at game exit can't touch freed memory; each instance is a
// few KB and at most a few are made per session.
#include <atomic>
#include <cstdint>

#include "PeakLimiter.h"
#include "XAudio27.h"

namespace sr {

// float32 PCM (WAVE_FORMAT_IEEE_FLOAT or EXTENSIBLE/IEEE_FLOAT), 32-bit samples,
// 1..64 channels, 1000..200000 Hz. All XAudio2 2.7 mixing is float32.
bool IsFloat32Format(const WAVEFORMATEX* format) noexcept;

class BoostXapo final : public xa27::IXAPO, public xa27::IXAPOParameters
{
public:
	// {6C0E9A4E-1F0B-4B0B-9C52-5352554E4E01}: ours, not registered anywhere.
	static constexpr GUID kClsid = { 0x6C0E9A4E, 0x1F0B, 0x4B0B, { 0x9C, 0x52, 0x53, 0x52, 0x55, 0x4E, 0x4E, 0x01 } };

	// gain is clamped to [0, 16]; non-finite means 1. The first pass ramps from 1.
	explicit BoostXapo(float gain) noexcept;

	BoostXapo(const BoostXapo&) = delete;
	BoostXapo& operator=(const BoostXapo&) = delete;

	// IUnknown (both bases share it)
	HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppvObject) override;
	ULONG STDMETHODCALLTYPE AddRef() override;
	ULONG STDMETHODCALLTYPE Release() override;

	// IXAPO
	HRESULT STDMETHODCALLTYPE GetRegistrationProperties(xa27::XAPO_REGISTRATION_PROPERTIES** ppRegistrationProperties) override;
	HRESULT STDMETHODCALLTYPE IsInputFormatSupported(const WAVEFORMATEX* pOutputFormat, const WAVEFORMATEX* pRequestedInputFormat, WAVEFORMATEX** ppSupportedInputFormat) override;
	HRESULT STDMETHODCALLTYPE IsOutputFormatSupported(const WAVEFORMATEX* pInputFormat, const WAVEFORMATEX* pRequestedOutputFormat, WAVEFORMATEX** ppSupportedOutputFormat) override;
	HRESULT STDMETHODCALLTYPE Initialize(const void* pData, UINT32 DataByteSize) override;
	void STDMETHODCALLTYPE Reset() override;
	HRESULT STDMETHODCALLTYPE LockForProcess(UINT32 InputLockedParameterCount, const xa27::XAPO_LOCKFORPROCESS_BUFFER_PARAMETERS* pInputLockedParameters, UINT32 OutputLockedParameterCount, const xa27::XAPO_LOCKFORPROCESS_BUFFER_PARAMETERS* pOutputLockedParameters) override;
	void STDMETHODCALLTYPE UnlockForProcess() override;
	void STDMETHODCALLTYPE Process(UINT32 InputProcessParameterCount, const xa27::XAPO_PROCESS_BUFFER_PARAMETERS* pInputProcessParameters, UINT32 OutputProcessParameterCount, xa27::XAPO_PROCESS_BUFFER_PARAMETERS* pOutputProcessParameters, BOOL IsEnabled) override;
	UINT32 STDMETHODCALLTYPE CalcInputFrames(UINT32 OutputFrameCount) override;
	UINT32 STDMETHODCALLTYPE CalcOutputFrames(UINT32 InputFrameCount) override;

	// IXAPOParameters: accepted and ignored / zero-filled.
	void STDMETHODCALLTYPE SetParameters(const void* pParameters, UINT32 ParameterByteSize) override;
	void STDMETHODCALLTYPE GetParameters(void* pParameters, UINT32 ParameterByteSize) override;

	void SetGain(float gain) noexcept;
	[[nodiscard]] float Gain() const noexcept { return _target.load(std::memory_order_relaxed); }
	// True between a successful LockForProcess and UnlockForProcess: XAudio2 has
	// it in a live effect chain.
	[[nodiscard]] bool Locked() const noexcept { return _locked.load(std::memory_order_acquire); }
	[[nodiscard]] std::uint64_t ProcessCalls() const noexcept { return _processCalls.load(std::memory_order_relaxed); }
	// IsEnabled of the last pass (true before the first): false means someone
	// disabled the effect, and the boost is ramped to 1 while it stays so.
	[[nodiscard]] bool LastPassEnabled() const noexcept { return _lastEnabled.load(std::memory_order_relaxed); }
	[[nodiscard]] ULONG RefCount() const noexcept { return _refs.load(std::memory_order_relaxed); }
	// Audio-thread state, read racily: for logs only.
	[[nodiscard]] unsigned Channels() const noexcept { return _limiter.Channels(); }
	[[nodiscard]] unsigned LatencyFrames() const noexcept { return _limiter.LatencyFrames(); }
	[[nodiscard]] std::uint64_t ClampedSamples() const noexcept { return _limiter.ClampedSamples(); }

private:
	std::atomic<ULONG> _refs{ 1 };
	std::atomic<float> _target;
	std::atomic<bool> _locked{ false };
	std::atomic<std::uint64_t> _processCalls{ 0 };
	std::atomic<bool> _lastEnabled{ true };
	PeakLimiter _limiter;    // configured in LockForProcess, used by Process after it
	float _current{ 1.0f };  // audio thread only: the gain the last pass ended on
};

}  // namespace sr
