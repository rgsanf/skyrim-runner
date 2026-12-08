#include "BoostXapo.h"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace sr {

namespace {

float SaneGain(float gain) noexcept
{
	if (!std::isfinite(gain))
		return 1.0f;
	return std::clamp(gain, 0.0f, 16.0f);
}

const xa27::XAPO_REGISTRATION_PROPERTIES& Registration() noexcept
{
	static const xa27::XAPO_REGISTRATION_PROPERTIES props = [] {
		xa27::XAPO_REGISTRATION_PROPERTIES p{};
		p.clsid = BoostXapo::kClsid;
		constexpr wchar_t name[] = L"SkyrimRunner gain";
		constexpr wchar_t copyright[] = L"SkyrimRunner";
		std::memcpy(p.FriendlyName, name, sizeof name);
		std::memcpy(p.CopyrightInfo, copyright, sizeof copyright);
		p.MajorVersion = 1;
		p.MinorVersion = 0;
		p.Flags = xa27::XAPO_FLAG_CHANNELS_MUST_MATCH | xa27::XAPO_FLAG_FRAMERATE_MUST_MATCH |
		          xa27::XAPO_FLAG_BITSPERSAMPLE_MUST_MATCH | xa27::XAPO_FLAG_BUFFERCOUNT_MUST_MATCH |
		          xa27::XAPO_FLAG_INPLACE_SUPPORTED | xa27::XAPO_FLAG_INPLACE_REQUIRED;
		p.MinInputBufferCount = 1;
		p.MaxInputBufferCount = 1;
		p.MinOutputBufferCount = 1;
		p.MaxOutputBufferCount = 1;
		return p;
	}();
	return props;
}

bool SameShape(const WAVEFORMATEX& a, const WAVEFORMATEX& b) noexcept
{
	return a.nChannels == b.nChannels && a.nSamplesPerSec == b.nSamplesPerSec;
}

// A float32 format with like's channels and rate, for XAudio2 to free with
// CoTaskMemFree (XAPOFree). nullptr if like is unusable or allocation fails.
WAVEFORMATEX* SuggestFloat(const WAVEFORMATEX* like) noexcept
{
	if (!like || like->nChannels == 0 || like->nChannels > 64 || like->nSamplesPerSec < 1000 || like->nSamplesPerSec > 200000)
		return nullptr;
	auto* f = static_cast<WAVEFORMATEX*>(CoTaskMemAlloc(sizeof(WAVEFORMATEX)));
	if (!f)
		return nullptr;
	f->wFormatTag = WAVE_FORMAT_IEEE_FLOAT;
	f->nChannels = like->nChannels;
	f->nSamplesPerSec = like->nSamplesPerSec;
	f->wBitsPerSample = 32;
	f->nBlockAlign = static_cast<WORD>(like->nChannels * 4);
	f->nAvgBytesPerSec = f->nSamplesPerSec * f->nBlockAlign;
	f->cbSize = 0;
	return f;
}

// For IsInputFormatSupported and IsOutputFormatSupported: the other side is
// fixed, the requested side must be float32 of the same shape.
HRESULT CheckFormat(const WAVEFORMATEX* fixed, const WAVEFORMATEX* requested, WAVEFORMATEX** suggestion) noexcept
{
	if (!fixed || !requested)
		return E_POINTER;
	if (IsFloat32Format(fixed) && IsFloat32Format(requested) && SameShape(*fixed, *requested))
		return S_OK;
	if (suggestion)
		*suggestion = SuggestFloat(fixed);
	return xa27::XAPO_E_FORMAT_UNSUPPORTED;
}

}  // namespace

bool IsFloat32Format(const WAVEFORMATEX* f) noexcept
{
	if (!f || f->wBitsPerSample != 32 || f->nChannels == 0 || f->nChannels > 64 ||
		f->nSamplesPerSec < 1000 || f->nSamplesPerSec > 200000 || f->nBlockAlign != f->nChannels * 4)
		return false;
	if (f->wFormatTag == WAVE_FORMAT_IEEE_FLOAT)
		return true;
	if (f->wFormatTag != WAVE_FORMAT_EXTENSIBLE || f->cbSize < sizeof(WAVEFORMATEXTENSIBLE) - sizeof(WAVEFORMATEX))
		return false;
	const auto* ex = reinterpret_cast<const WAVEFORMATEXTENSIBLE*>(f);
	return IsEqualGUID(ex->SubFormat, xa27::SUBTYPE_IEEE_FLOAT) && ex->Samples.wValidBitsPerSample == 32;
}

BoostXapo::BoostXapo(float gain) noexcept :
	_target(SaneGain(gain))
{}

HRESULT BoostXapo::QueryInterface(REFIID riid, void** ppvObject)
{
	if (!ppvObject)
		return E_POINTER;
	if (IsEqualGUID(riid, xa27::IID_IXAPO) || IsEqualGUID(riid, IID_IUnknown)) {
		*ppvObject = static_cast<xa27::IXAPO*>(this);
	} else if (IsEqualGUID(riid, xa27::IID_IXAPOParameters)) {
		*ppvObject = static_cast<xa27::IXAPOParameters*>(this);
	} else {
		*ppvObject = nullptr;
		return E_NOINTERFACE;
	}
	AddRef();
	return S_OK;
}

ULONG BoostXapo::AddRef()
{
	return _refs.fetch_add(1, std::memory_order_relaxed) + 1;
}

ULONG BoostXapo::Release()
{
	ULONG n = _refs.load(std::memory_order_relaxed);
	while (n > 0 && !_refs.compare_exchange_weak(n, n - 1, std::memory_order_acq_rel)) {
	}
	return n > 0 ? n - 1 : 0;  // never deletes (see the header)
}

HRESULT BoostXapo::GetRegistrationProperties(xa27::XAPO_REGISTRATION_PROPERTIES** pp)
{
	if (!pp)
		return E_POINTER;
	auto* props = static_cast<xa27::XAPO_REGISTRATION_PROPERTIES*>(CoTaskMemAlloc(sizeof(xa27::XAPO_REGISTRATION_PROPERTIES)));
	if (!props)
		return E_OUTOFMEMORY;
	std::memcpy(props, &Registration(), sizeof(xa27::XAPO_REGISTRATION_PROPERTIES));
	*pp = props;
	return S_OK;
}

HRESULT BoostXapo::IsInputFormatSupported(const WAVEFORMATEX* pOutputFormat, const WAVEFORMATEX* pRequestedInputFormat, WAVEFORMATEX** ppSupportedInputFormat)
{
	return CheckFormat(pOutputFormat, pRequestedInputFormat, ppSupportedInputFormat);
}

HRESULT BoostXapo::IsOutputFormatSupported(const WAVEFORMATEX* pInputFormat, const WAVEFORMATEX* pRequestedOutputFormat, WAVEFORMATEX** ppSupportedOutputFormat)
{
	return CheckFormat(pInputFormat, pRequestedOutputFormat, ppSupportedOutputFormat);
}

HRESULT BoostXapo::Initialize(const void*, UINT32)
{
	return S_OK;
}

void BoostXapo::Reset()
{
	_limiter.Reset();
}

HRESULT BoostXapo::LockForProcess(UINT32 inCount, const xa27::XAPO_LOCKFORPROCESS_BUFFER_PARAMETERS* in, UINT32 outCount, const xa27::XAPO_LOCKFORPROCESS_BUFFER_PARAMETERS* out)
{
	if (inCount != 1 || outCount != 1 || !in || !out)
		return E_INVALIDARG;
	const WAVEFORMATEX* fi = in[0].pFormat;
	const WAVEFORMATEX* fo = out[0].pFormat;
	if (!IsFloat32Format(fi) || !IsFloat32Format(fo) || !SameShape(*fi, *fo))
		return xa27::XAPO_E_FORMAT_UNSUPPORTED;
	_locked.store(false, std::memory_order_release);
	if (!_limiter.Configure(fi->nChannels, fi->nSamplesPerSec))  // allocates: not on the audio thread
		return E_OUTOFMEMORY;
	_locked.store(true, std::memory_order_release);
	return S_OK;
}

void BoostXapo::UnlockForProcess()
{
	_locked.store(false, std::memory_order_release);
}

void BoostXapo::Process(UINT32 inCount, const xa27::XAPO_PROCESS_BUFFER_PARAMETERS* in, UINT32 outCount, xa27::XAPO_PROCESS_BUFFER_PARAMETERS* out, BOOL isEnabled)
{
	if (inCount != 1 || outCount != 1 || !in || !out)
		return;
	const UINT32 frames = in->ValidFrameCount;
	const auto* src = static_cast<const float*>(in->pBuffer);
	auto* dst = static_cast<float*>(out->pBuffer);
	out->ValidFrameCount = frames;
	out->BufferFlags = in->BufferFlags;
	if (!_locked.load(std::memory_order_acquire) || !_limiter.Configured() || !dst || frames == 0)
		return;  // not set up: the input passes as it is (in place, XAudio2's only mode)
	_processCalls.fetch_add(1, std::memory_order_relaxed);
	_lastEnabled.store(isEnabled != FALSE, std::memory_order_relaxed);

	// Thru (disabled) still runs the delay and the limit, at a gain ramped to 1,
	// so switching never jumps. A silent input is fed as zeros: the delay line
	// still holds audio to play out, so the output is always valid.
	const float start = _current;
	const float end = isEnabled ? _target.load(std::memory_order_relaxed) : 1.0f;
	const bool valid = in->BufferFlags == xa27::XAPO_BUFFER_VALID && src;
	_limiter.Process(valid ? src : nullptr, dst, frames, start, end);
	_current = end;
	out->BufferFlags = xa27::XAPO_BUFFER_VALID;
}

UINT32 BoostXapo::CalcInputFrames(UINT32 outputFrameCount)
{
	return outputFrameCount;
}

UINT32 BoostXapo::CalcOutputFrames(UINT32 inputFrameCount)
{
	return inputFrameCount;
}

void BoostXapo::SetParameters(const void*, UINT32)
{}

void BoostXapo::GetParameters(void* pParameters, UINT32 parameterByteSize)
{
	if (pParameters && parameterByteSize > 0)
		std::memset(pParameters, 0, parameterByteSize);
}

void BoostXapo::SetGain(float gain) noexcept
{
	_target.store(SaneGain(gain), std::memory_order_relaxed);
}

}  // namespace sr
