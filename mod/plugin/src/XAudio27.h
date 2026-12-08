#pragma once
// The XAudio2 2.7 ABI (DirectX SDK, June 2010): only the parts the volume boost
// uses. Skyrim VR creates XAudio2 2.7 through COM (CLSID_XAudio2 2.7, so
// %WINDIR%\System32\XAudio2_7.dll); the Windows SDK's xaudio2.h/xapo.h describe
// 2.8/2.9, whose interface ids differ, so they can't be used here.
// No CommonLib types: the unit tests include this. Structures are packed to 1
// byte, as in the SDK headers.
#include <Windows.h>
#include <Unknwn.h>
#include <mmreg.h>

namespace xa27 {

// Found in XAudio2_7.dll and XAPOFX1_5.dll (June 2010 xapo.h).
// {A90BC001-E897-E897-55E4-9E4700000000}
inline constexpr GUID IID_IXAPO = { 0xA90BC001, 0xE897, 0xE897, { 0x55, 0xE4, 0x9E, 0x47, 0x00, 0x00, 0x00, 0x00 } };
// {A90BC001-E897-E897-55E4-9E4700000001}
inline constexpr GUID IID_IXAPOParameters = { 0xA90BC001, 0xE897, 0xE897, { 0x55, 0xE4, 0x9E, 0x47, 0x00, 0x00, 0x00, 0x01 } };
// XAPOFX1_5.dll's FXMasteringLimiter, read back from the object's own registration
// properties (friendly name "FXMasteringLimiter").
// {A90BC001-E897-E897-7439-435500000001}
inline constexpr GUID CLSID_FXMasteringLimiter = { 0xA90BC001, 0xE897, 0xE897, { 0x74, 0x39, 0x43, 0x55, 0x00, 0x00, 0x00, 0x01 } };
// KSDATAFORMAT_SUBTYPE_IEEE_FLOAT {00000003-0000-0010-8000-00AA00389B71}
inline constexpr GUID SUBTYPE_IEEE_FLOAT = { 0x00000003, 0x0000, 0x0010, { 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71 } };

inline constexpr HRESULT XAPO_E_FORMAT_UNSUPPORTED = static_cast<HRESULT>(0x88970001);

inline constexpr UINT32 XAPO_FLAG_CHANNELS_MUST_MATCH = 0x01;
inline constexpr UINT32 XAPO_FLAG_FRAMERATE_MUST_MATCH = 0x02;
inline constexpr UINT32 XAPO_FLAG_BITSPERSAMPLE_MUST_MATCH = 0x04;
inline constexpr UINT32 XAPO_FLAG_BUFFERCOUNT_MUST_MATCH = 0x08;
inline constexpr UINT32 XAPO_FLAG_INPLACE_SUPPORTED = 0x10;
inline constexpr UINT32 XAPO_FLAG_INPLACE_REQUIRED = 0x20;

inline constexpr UINT32 FXMASTERINGLIMITER_MIN_RELEASE = 1;
inline constexpr UINT32 FXMASTERINGLIMITER_MAX_RELEASE = 20;
inline constexpr UINT32 FXMASTERINGLIMITER_DEFAULT_RELEASE = 6;
inline constexpr UINT32 FXMASTERINGLIMITER_MIN_LOUDNESS = 1;
inline constexpr UINT32 FXMASTERINGLIMITER_MAX_LOUDNESS = 1800;
inline constexpr UINT32 FXMASTERINGLIMITER_DEFAULT_LOUDNESS = 1000;

#pragma pack(push, 1)

struct XAPO_REGISTRATION_PROPERTIES
{
	CLSID clsid;
	WCHAR FriendlyName[256];
	WCHAR CopyrightInfo[256];
	UINT32 MajorVersion;
	UINT32 MinorVersion;
	UINT32 Flags;
	UINT32 MinInputBufferCount;
	UINT32 MaxInputBufferCount;
	UINT32 MinOutputBufferCount;
	UINT32 MaxOutputBufferCount;
};
static_assert(sizeof(XAPO_REGISTRATION_PROPERTIES) == 0x42C);

struct XAPO_LOCKFORPROCESS_BUFFER_PARAMETERS
{
	const WAVEFORMATEX* pFormat;
	UINT32 MaxFrameCount;
};
static_assert(sizeof(XAPO_LOCKFORPROCESS_BUFFER_PARAMETERS) == 12);

enum XAPO_BUFFER_FLAGS : int
{
	XAPO_BUFFER_SILENT,  // the memory may be uninitialised: assume silence
	XAPO_BUFFER_VALID,
};

struct XAPO_PROCESS_BUFFER_PARAMETERS
{
	void* pBuffer;
	XAPO_BUFFER_FLAGS BufferFlags;
	UINT32 ValidFrameCount;
};
static_assert(sizeof(XAPO_PROCESS_BUFFER_PARAMETERS) == 16);

struct XAUDIO2_EFFECT_DESCRIPTOR
{
	IUnknown* pEffect;
	BOOL InitialState;
	UINT32 OutputChannels;
};
static_assert(sizeof(XAUDIO2_EFFECT_DESCRIPTOR) == 16);

struct XAUDIO2_EFFECT_CHAIN
{
	UINT32 EffectCount;
	XAUDIO2_EFFECT_DESCRIPTOR* pEffectDescriptors;
};
static_assert(sizeof(XAUDIO2_EFFECT_CHAIN) == 12);

// 2.7 has no ActiveFlags (2.8 added it).
struct XAUDIO2_VOICE_DETAILS
{
	UINT32 CreationFlags;
	UINT32 InputChannels;
	UINT32 InputSampleRate;
};

struct FXMASTERINGLIMITER_PARAMETERS
{
	UINT32 Release;   // release time (tuning factor, no units), 1..20
	UINT32 Loudness;  // loudness target (threshold), 1..1800
};

#pragma pack(pop)

// IXAPO (2.7 interface id; the method order is the same in every version).
struct __declspec(novtable) IXAPO : public IUnknown
{
	virtual HRESULT STDMETHODCALLTYPE GetRegistrationProperties(XAPO_REGISTRATION_PROPERTIES** ppRegistrationProperties) = 0;
	virtual HRESULT STDMETHODCALLTYPE IsInputFormatSupported(const WAVEFORMATEX* pOutputFormat, const WAVEFORMATEX* pRequestedInputFormat, WAVEFORMATEX** ppSupportedInputFormat) = 0;
	virtual HRESULT STDMETHODCALLTYPE IsOutputFormatSupported(const WAVEFORMATEX* pInputFormat, const WAVEFORMATEX* pRequestedOutputFormat, WAVEFORMATEX** ppSupportedOutputFormat) = 0;
	virtual HRESULT STDMETHODCALLTYPE Initialize(const void* pData, UINT32 DataByteSize) = 0;
	virtual void STDMETHODCALLTYPE Reset() = 0;
	virtual HRESULT STDMETHODCALLTYPE LockForProcess(UINT32 InputLockedParameterCount, const XAPO_LOCKFORPROCESS_BUFFER_PARAMETERS* pInputLockedParameters, UINT32 OutputLockedParameterCount, const XAPO_LOCKFORPROCESS_BUFFER_PARAMETERS* pOutputLockedParameters) = 0;
	virtual void STDMETHODCALLTYPE UnlockForProcess() = 0;
	virtual void STDMETHODCALLTYPE Process(UINT32 InputProcessParameterCount, const XAPO_PROCESS_BUFFER_PARAMETERS* pInputProcessParameters, UINT32 OutputProcessParameterCount, XAPO_PROCESS_BUFFER_PARAMETERS* pOutputProcessParameters, BOOL IsEnabled) = 0;
	virtual UINT32 STDMETHODCALLTYPE CalcInputFrames(UINT32 OutputFrameCount) = 0;
	virtual UINT32 STDMETHODCALLTYPE CalcOutputFrames(UINT32 InputFrameCount) = 0;
};

struct __declspec(novtable) IXAPOParameters : public IUnknown
{
	virtual void STDMETHODCALLTYPE SetParameters(const void* pParameters, UINT32 ParameterByteSize) = 0;
	virtual void STDMETHODCALLTYPE GetParameters(void* pParameters, UINT32 ParameterByteSize) = 0;
};

// IXAudio2Voice (2.7): no IUnknown base. Mastering voices add nothing to it.
struct __declspec(novtable) IXAudio2Voice
{
	virtual void STDMETHODCALLTYPE GetVoiceDetails(XAUDIO2_VOICE_DETAILS* pVoiceDetails) = 0;
	virtual HRESULT STDMETHODCALLTYPE SetOutputVoices(const void* pSendList) = 0;
	virtual HRESULT STDMETHODCALLTYPE SetEffectChain(const XAUDIO2_EFFECT_CHAIN* pEffectChain) = 0;
	virtual HRESULT STDMETHODCALLTYPE EnableEffect(UINT32 EffectIndex, UINT32 OperationSet) = 0;
	virtual HRESULT STDMETHODCALLTYPE DisableEffect(UINT32 EffectIndex, UINT32 OperationSet) = 0;
	virtual void STDMETHODCALLTYPE GetEffectState(UINT32 EffectIndex, BOOL* pEnabled) = 0;
	virtual HRESULT STDMETHODCALLTYPE SetEffectParameters(UINT32 EffectIndex, const void* pParameters, UINT32 ParametersByteSize, UINT32 OperationSet) = 0;
	virtual HRESULT STDMETHODCALLTYPE GetEffectParameters(UINT32 EffectIndex, void* pParameters, UINT32 ParametersByteSize) = 0;
	virtual HRESULT STDMETHODCALLTYPE SetFilterParameters(const void* pParameters, UINT32 OperationSet) = 0;
	virtual void STDMETHODCALLTYPE GetFilterParameters(void* pParameters) = 0;
	virtual HRESULT STDMETHODCALLTYPE SetOutputFilterParameters(IXAudio2Voice* pDestinationVoice, const void* pParameters, UINT32 OperationSet) = 0;
	virtual void STDMETHODCALLTYPE GetOutputFilterParameters(IXAudio2Voice* pDestinationVoice, void* pParameters) = 0;
	virtual HRESULT STDMETHODCALLTYPE SetVolume(float Volume, UINT32 OperationSet) = 0;
	virtual void STDMETHODCALLTYPE GetVolume(float* pVolume) = 0;
	virtual HRESULT STDMETHODCALLTYPE SetChannelVolumes(UINT32 Channels, const float* pVolumes, UINT32 OperationSet) = 0;
	virtual void STDMETHODCALLTYPE GetChannelVolumes(UINT32 Channels, float* pVolumes) = 0;
	virtual HRESULT STDMETHODCALLTYPE SetOutputMatrix(IXAudio2Voice* pDestinationVoice, UINT32 SourceChannels, UINT32 DestinationChannels, const float* pLevelMatrix, UINT32 OperationSet) = 0;
	virtual void STDMETHODCALLTYPE GetOutputMatrix(IXAudio2Voice* pDestinationVoice, UINT32 SourceChannels, UINT32 DestinationChannels, float* pLevelMatrix) = 0;
	virtual void STDMETHODCALLTYPE DestroyVoice() = 0;
};

// XAPOFX1_5.dll's factory. The 2.8+ version adds (pInitData, InitDataByteSize);
// callers pass nullptr, 0, which is harmless on x64 if the DLL takes only two.
using CreateFXFn = HRESULT(__cdecl*)(REFCLSID clsid, IUnknown** ppEffect, const void* pInitData, UINT32 InitDataByteSize);

}  // namespace xa27
