#pragma once
// The volume boost (spec "Volume boost"; config.ini [game] volume_boost).
//
// Route (Task 6 ruling): one effect, BoostXapo (gain, then a -1 dBFS lookahead
// peak limiter), set as the effect chain of Skyrim VR's XAudio2 2.7 mastering
// voice. No hooks and no patching: the plugin reads BSXAudio2Audio's master voice
// pointer (validated) and calls documented XAudio2 methods.
//
// The gain lives in the effect, not in the voice's volume, so a game SetVolume on
// the master voice multiplies with it instead of replacing it. Each call checks
// that the effect is still attached and attaches a fresh one if the game replaced
// the chain.
namespace sr {

// Game main thread only (an SKSE task queued after each load event's off-thread
// config.ini read); never from an XAudio2 callback. gain comes from
// fmt_::VolumeBoost (1..8); 1 or less turns the boost off. Logs
// "volume boost <gain>x via <route>", or "volume boost off (1x)", or once per
// distinct reason "volume boost off: <reason>" and leaves the audio untouched.
// Never throws.
void ApplyVolumeBoost(float gain) noexcept;

}  // namespace sr
