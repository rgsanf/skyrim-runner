#include "Volume.h"

#include "BoostXapo.h"
#include "Format.h"
#include "XAudio27.h"

#include <cstdint>
#include <cstring>
#include <format>
#include <new>
#include <optional>
#include <string>
#include <string_view>

namespace sr {

namespace {

using namespace std::literals;

constexpr std::string_view kRoute = "the XAudio2 mastering voice (gain, then a -1 dBFS lookahead limiter)"sv;

// ---- Where Skyrim VR 1.4.15 keeps its audio ----------------------------------------
//
// Offsets from SkyrimVR.exe's image base. The BSXAudio2Audio* global is SE id
// 523613, 0x30C1F28 in the VR address library (version-1-4-15-0.csv); it is what
// CommonLibVR's BSXAudio2GameSound::GetAudioImplementation reads. It's read here
// by offset because a failed id lookup ends the game (stl::report_and_fail), and
// this feature must fail closed. Every pointer is then checked: the object's
// vtable must be BSXAudio2Audio's, and the engine and master voice must be live
// XAudio2_7.dll objects.
constexpr std::uintptr_t kAudioGlobal = 0x30C1F28;
// BSXAudio2Audio's vtable: CommonLibVR VTABLE_BSXAudio2Audio, VR offset (csv id 285056).
constexpr std::uintptr_t kAudioVtable = 0x17E3588;
// BSXAudio2Audio members (CommonLibVR RE/B/BSXAudio2Audio.h, size 0x78).
constexpr std::size_t kAudioSize = 0x78;
constexpr std::size_t kEngineAt = 0x50;           // IXAudio2*
constexpr std::size_t kMasterAt = 0x58;           // IXAudio2MasteringVoice*
constexpr std::size_t kSpeakerChannelsAt = 0x74;  // std::uint32_t
constexpr unsigned kVoiceSlots = 19;               // IXAudio2Voice methods (2.7)
constexpr unsigned kEngineSlots = 16;              // IUnknown + IXAudio2 methods (2.7)

struct Range
{
	std::uintptr_t begin{};
	std::uintptr_t end{};
	[[nodiscard]] bool Contains(std::uintptr_t p) const noexcept { return p >= begin && p < end; }
};

// Structured exception handling only, so no object with a destructor may live
// here. Catches access violations alone; anything else keeps propagating.
bool GuardedCopy(std::uintptr_t address, void* out, std::size_t size) noexcept
{
	__try {
		std::memcpy(out, reinterpret_cast<const void*>(address), size);
		return true;
	} __except (GetExceptionCode() == EXCEPTION_ACCESS_VIOLATION ? EXCEPTION_EXECUTE_HANDLER : EXCEPTION_CONTINUE_SEARCH) {
		return false;
	}
}

// Committed, readable, no guard page, for the whole range.
bool Readable(std::uintptr_t address, std::size_t size) noexcept
{
	if (address == 0 || address + size < address)
		return false;
	const std::uintptr_t end = address + size;
	for (std::uintptr_t p = address; p < end;) {
		MEMORY_BASIC_INFORMATION mbi{};
		if (VirtualQuery(reinterpret_cast<LPCVOID>(p), &mbi, sizeof mbi) != sizeof mbi || mbi.State != MEM_COMMIT)
			return false;
		constexpr DWORD readable = PAGE_READONLY | PAGE_READWRITE | PAGE_WRITECOPY | PAGE_EXECUTE_READ | PAGE_EXECUTE_READWRITE | PAGE_EXECUTE_WRITECOPY;
		if ((mbi.Protect & (PAGE_GUARD | PAGE_NOACCESS)) || !(mbi.Protect & readable))
			return false;
		p = reinterpret_cast<std::uintptr_t>(mbi.BaseAddress) + mbi.RegionSize;
	}
	return true;
}

bool Read(std::uintptr_t address, void* out, std::size_t size) noexcept
{
	return Readable(address, size) && GuardedCopy(address, out, size);
}

bool ReadPtr(std::uintptr_t address, std::uintptr_t& out) noexcept
{
	out = 0;
	return Read(address, &out, sizeof out);
}

// The loaded image's address range, from its PE header.
bool ImageRange(HMODULE module, Range& range) noexcept
{
	if (!module)
		return false;
	const auto base = reinterpret_cast<std::uintptr_t>(module);
	IMAGE_DOS_HEADER dos{};
	if (!Read(base, &dos, sizeof dos) || dos.e_magic != IMAGE_DOS_SIGNATURE || dos.e_lfanew <= 0)
		return false;
	IMAGE_NT_HEADERS64 nt{};
	if (!Read(base + static_cast<std::uintptr_t>(dos.e_lfanew), &nt, sizeof nt) || nt.Signature != IMAGE_NT_SIGNATURE)
		return false;
	range = { base, base + nt.OptionalHeader.SizeOfImage };
	return true;
}

// object's vtable, and its first `slots` entries, all lie inside module.
bool IsModuleObject(std::uintptr_t object, const Range& module, unsigned slots, std::uintptr_t& vtable) noexcept
{
	if (!ReadPtr(object, vtable) || !module.Contains(vtable))
		return false;
	for (unsigned i = 0; i < slots; ++i) {
		std::uintptr_t fn = 0;
		if (!ReadPtr(vtable + i * sizeof(void*), fn) || !module.Contains(fn))
			return false;
	}
	return true;
}

struct Master
{
	xa27::IXAudio2Voice* voice{};
	UINT32 channels{};
	UINT32 rate{};
	float volume{};
	std::uint32_t speakerChannels{};
};

// The game's mastering voice, checked, or nullopt with why set.
std::optional<Master> FindMaster(std::string& why)
{
	if (!REL::Module::IsVR()) {
		why = "not Skyrim VR";
		return std::nullopt;
	}
	const auto& game = REL::Module::get();
	if (game.version() != REL::Version{ 1, 4, 15, 0 }) {
		why = std::format("the offsets are for Skyrim VR 1.4.15, not {}", game.version().string("."));
		return std::nullopt;
	}
	const std::uintptr_t base = game.base();
	Range exe{};
	if (!ImageRange(reinterpret_cast<HMODULE>(base), exe) || !exe.Contains(base + kAudioGlobal) || !exe.Contains(base + kAudioVtable)) {
		why = "SkyrimVR.exe's image isn't what was expected";
		return std::nullopt;
	}
	Range xaudio{};
	if (!ImageRange(GetModuleHandleW(L"XAudio2_7.dll"), xaudio)) {
		why = "XAudio2_7.dll isn't loaded";
		return std::nullopt;
	}

	std::uintptr_t audio = 0;
	if (!ReadPtr(base + kAudioGlobal, audio)) {
		why = "the audio global can't be read";
		return std::nullopt;
	}
	if (audio == 0) {
		why = "the game's audio isn't up yet";
		return std::nullopt;
	}
	std::uintptr_t audioVtable = 0;
	if (!Readable(audio, kAudioSize) || !ReadPtr(audio, audioVtable)) {
		why = "the audio object can't be read";
		return std::nullopt;
	}
	if (audioVtable != base + kAudioVtable) {
		why = "the game's audio object isn't BSXAudio2Audio";
		return std::nullopt;
	}

	std::uintptr_t engine = 0;
	std::uintptr_t master = 0;
	if (!ReadPtr(audio + kEngineAt, engine) || !ReadPtr(audio + kMasterAt, master) || engine == 0 || master == 0) {
		why = "the game has no XAudio2 engine or master voice yet";
		return std::nullopt;
	}
	std::uintptr_t engineVtable = 0;
	std::uintptr_t masterVtable = 0;
	if (!IsModuleObject(engine, xaudio, kEngineSlots, engineVtable) || !IsModuleObject(master, xaudio, kVoiceSlots, masterVtable) || engineVtable == masterVtable) {
		why = "the engine or master voice isn't a live XAudio2 2.7 object";
		return std::nullopt;
	}

	Master m;
	m.voice = reinterpret_cast<xa27::IXAudio2Voice*>(master);
	xa27::XAUDIO2_VOICE_DETAILS details{};
	m.voice->GetVoiceDetails(&details);
	m.channels = details.InputChannels;
	m.rate = details.InputSampleRate;
	if (m.channels == 0 || m.channels > 64 || m.rate < 1000 || m.rate > 200000) {
		why = std::format("the master voice reports {} channels at {} Hz", m.channels, m.rate);
		return std::nullopt;
	}
	m.voice->GetVolume(&m.volume);
	Read(audio + kSpeakerChannelsAt, &m.speakerChannels, sizeof m.speakerChannels);  // for the log only
	return m;
}

// Main thread only (see ApplyVolumeBoost), so no lock.
BoostXapo* g_boost = nullptr;               // the effect last attached; never freed
xa27::IXAudio2Voice* g_boostVoice = nullptr;  // the voice it was attached to
std::string g_lastFailure;

void LogOff(const std::string& why)
{
	if (why != g_lastFailure) {
		spdlog::warn("volume boost off: {}", why);
		g_lastFailure = why;
	}
}

void Apply(float gain)
{
	const std::string line = fmt_::VolumeBoostLogLine(gain, kRoute);
	if (!(gain > 1.0f)) {
		if (g_boost && g_boost->Locked())
			g_boost->SetGain(1.0f);  // already attached: back to unity (the limiter only catches peaks)
		spdlog::info("{}", line);
		return;
	}

	std::string why;
	const auto master = FindMaster(why);
	if (!master) {
		LogOff(why);
		return;
	}

	if (g_boost && g_boostVoice == master->voice && g_boost->Locked()) {
		// Still attached: only the gain changes (an atomic the audio thread reads).
		// No effect-index calls here: xaudio2_7 doesn't range-check effect
		// indices, so none is made that a concurrent chain change could invalidate.
		g_boost->SetGain(gain);
		g_lastFailure.clear();
		spdlog::info("{}", line);
		spdlog::info("volume boost: still attached ({} passes, {} samples clamped, effect {}); master voice volume {}", g_boost->ProcessCalls(),
			g_boost->ClampedSamples(), g_boost->LastPassEnabled() ? "enabled" : "DISABLED by someone else", master->volume);
		return;
	}
	if (g_boost)
		spdlog::warn("volume boost: the effect is no longer on the master voice (chain replaced or voice recreated); attaching a new one");

	auto* const boost = new (std::nothrow) BoostXapo(gain);
	if (!boost) {
		LogOff("out of memory");
		return;
	}
	xa27::XAUDIO2_EFFECT_DESCRIPTOR descriptor{ static_cast<xa27::IXAPO*>(boost), TRUE, master->channels };
	const xa27::XAUDIO2_EFFECT_CHAIN chain{ 1, &descriptor };
	// XAudio2 locks the effect (allocating its buffers) on this thread. On failure
	// it applies none of the chain, so the audio stays as it was.
	const HRESULT hr = master->voice->SetEffectChain(&chain);
	boost->Release();  // ours; XAudio2 holds its own. The object is never freed.
	if (FAILED(hr)) {
		LogOff(std::format("SetEffectChain failed (0x{:08X})", static_cast<std::uint32_t>(hr)));
		return;
	}
	if (!boost->Locked()) {
		// Attached but never locked would mean pass-through, which is harmless.
		LogOff("the effect was attached but XAudio2 didn't start it");
		g_boost = boost;
		g_boostVoice = master->voice;
		return;
	}
	g_boost = boost;
	g_boostVoice = master->voice;
	g_lastFailure.clear();
	spdlog::info("{}", line);
	spdlog::info("volume boost: attached to the master voice ({} ch, {} Hz, volume {}, game speaker channels {}); limiter latency {} frames",
		master->channels, master->rate, master->volume, master->speakerChannels, boost->LatencyFrames());
}

}  // namespace

void ApplyVolumeBoost(float gain) noexcept
{
	try {
		Apply(gain);
	} catch (...) {
		try {
			spdlog::error("volume boost off: unexpected exception");
		} catch (...) {
		}
	}
}

}  // namespace sr
