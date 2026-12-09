#pragma once
// Pure formatting and parsing for the plugin. No CommonLib types and no PCH, so
// the unit-test exe compiles exactly this code.
#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace fmt_ {

struct PlayerState
{
	bool loaded{};
	bool paused{};
	bool loading{};
	bool mounted{};
	bool sitting{};
	bool dead{};
	bool inCombat{};
	bool interior{};
	std::uint32_t worldspace{};
	float x{}, y{}, z{};
};

// Sample flag bits (formats section 1).
inline constexpr std::uint32_t kFlagPaused = 1;
inline constexpr std::uint32_t kFlagLoading = 2;
inline constexpr std::uint32_t kFlagMounted = 4;
inline constexpr std::uint32_t kFlagSitting = 8;
inline constexpr std::uint32_t kFlagDead = 16;
inline constexpr std::uint32_t kFlagCombat = 32;

std::uint32_t Flags(const PlayerState& s);
bool ShouldSample(const PlayerState& s);

// Lines carry no trailing newline; the writer adds it.
std::string SampleLine(std::int64_t tMs, const PlayerState& s);
std::string EventLine(std::string_view k, std::int64_t tMs);

// A kill line's name is at most this many bytes of UTF-8 (formats section 1).
inline constexpr std::size_t kKillNameMax = 64;

// {"k":"kill","t":<ms>,"n":"<name>"}. The name is made valid UTF-8 (each byte that
// isn't part of a well-formed character becomes U+FFFD), cut before the first
// character that would take it past kKillNameMax bytes, and JSON-escaped. With no
// name left it's {"k":"kill","t":<ms>}, the same as EventLine("kill", tMs).
std::string KillLine(std::int64_t tMs, std::string_view name);

// How many bytes of s to keep for at most max bytes without ending inside a UTF-8
// character: max itself, backed off over up to 3 continuation bytes. No allocation,
// for the game thread's copy of a kill's name.
std::size_t Utf8Cut(std::string_view s, std::size_t max) noexcept;
std::string StartLine(std::int64_t tMs, std::string_view version);

// The session file's name for a launch at utcMs (Unix epoch ms, UTC):
// "YYYYMMDDTHHMMSSZ.jsonl", the start second rounded down (formats section 1).
std::string SessionFileName(std::int64_t utcMs);

// Writes EventLine("end", tMs) plus a newline into out and returns the byte count,
// or 0 (out untouched) if it doesn't fit. No allocation: the exit path calls it
// when the heap may be unusable.
std::size_t EndLineInto(std::span<char> out, std::int64_t tMs) noexcept;

// Parses the status file: {"v":1,"seq":12,"text":"..."} in any key order, with
// optional JSON whitespace. Decodes \" \\ \/ \b \f \n \r \t and \uXXXX (to UTF-8,
// surrogate pairs joined, lone surrogates rejected). The only key besides seq and
// text that is accepted is "v" (an integer); any other key rejects the document,
// as do duplicate keys, truncation, trailing garbage and non-integer seq.
std::optional<std::pair<std::int64_t, std::string>> ParseStatus(std::string_view json);

// <dir of dll>\SkyrimRunner\SkyrimRunnerHelper.exe
std::wstring HelperPath(std::wstring_view pluginDllPath);

// The helper's command line: "<exe>" --dir "<trackerDir>" (formats: the plugin
// passes --dir <TRACKER_DIR>). The exe is argv[0], which takes no escapes, so it's
// only wrapped in quotes. The folder is quoted for CommandLineToArgvW and the C
// runtime: spaces, tabs, quotes and a trailing backslash come through unchanged.
std::wstring HelperCommandLine(std::wstring_view exe, std::wstring_view trackerDir);

// One value from config.ini (formats section 3). Section and key match without
// regard to ASCII case; the delimiter is the first '=' or ':' on the line; spaces
// and tabs around keys and values are trimmed. Full-line ';' and '#' comments are
// skipped (an inline "; ..." stays part of the value, as in Python's
// configparser). "\r\n" works, and a UTF-8 BOM at the start is skipped. A key
// counts only inside its section; if it's there twice, the first one wins.
// nullopt if the key isn't in the section.
std::optional<std::string> IniValue(std::string_view ini, std::string_view section, std::string_view key);

// volume_boost under [game]: the whole value must be a decimal number (no
// locale). Missing, unparsable, NaN or infinite gives 4.0; anything else is
// clamped to [1.0, 8.0]. 1 means no boost.
inline constexpr float kDefaultVolumeBoost = 4.0f;
float VolumeBoost(std::string_view configIni);

// The plugin's log line: "volume boost 4x via <route>" with the gain in its
// shortest form (4x, 4.5x), or "volume boost off (1x)" when the gain is 1 or less.
std::string VolumeBoostLogLine(float gain, std::string_view route);

// god_mode under [game]: false only for off, false, 0 or no (ASCII case ignored).
// A missing section or key, an empty value or any other value means true (a value
// that isn't on, true, 1 or yes either is listed by GameSettingsWarnings).
bool GodModeWanted(std::string_view configIni);

// belt_drives under [game]: whether the treadmill belt moves the character. Read
// exactly as god_mode is: false only for off, false, 0 or no.
bool BeltDrivesWanted(std::string_view configIni);

// belt_speed_scale under [game]: how many times the belt's speed the character moves in
// game. The whole value must be a decimal number (no locale). Missing, unparsable, NaN
// or infinite gives 1.5; anything else is clamped to [0.5, 3.0]. 1 is the belt's real
// speed at Skyrim's 70 units per metre.
inline constexpr float kDefaultBeltSpeedScale = 1.5f;
float BeltSpeedScale(std::string_view configIni);

// belt_speed_test under [game]: the blind speed test (sr::SpeedTest) in place of
// belt_speed_scale. Off unless on, true, 1 or yes (ASCII case ignored).
bool BeltSpeedTestWanted(std::string_view configIni);

// Every [game] setting the plugin applies on a load event, parsed from one read
// of config.ini (a worker thread reads and parses; the game thread applies). A new
// [game] setting gets a field here, so it rides the same read.
struct GameSettings
{
	float volumeBoost{ kDefaultVolumeBoost };
	bool godMode{ true };
	bool beltDrives{ true };
	float beltSpeedScale{ kDefaultBeltSpeedScale };
	bool beltSpeedTest{ false };
};
GameSettings ParseGameSettings(std::string_view configIni);

// The [game] values that are set but not understood, as log lines for the config
// worker, volume_boost first:
//   config: volume_boost "6 ; louder" not understood, using 4x
//   config: god_mode "off ; no god mode" not understood, using on
//   config: belt_drives "sometimes" not understood, using on
//   config: belt_speed_scale "fast" not understood, using 1.5x
//   config: belt_speed_test "maybe" not understood, using off
// The value is shown trimmed, as read. A missing or empty value just means the
// default and isn't listed; nor is a volume_boost or belt_speed_scale that's only
// clamped. god_mode and
// belt_drives are understood as off, false, 0 or no, and on, true, 1 or yes (ASCII
// case ignored).
std::vector<std::string> GameSettingsWarnings(std::string_view configIni);

}  // namespace fmt_
