#pragma once
// Pure formatting and parsing for the plugin. No CommonLib types and no PCH, so
// the unit-test exe compiles exactly this code.
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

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
std::string StartLine(std::int64_t tMs, std::string_view version);

// Parses the status file: {"v":1,"seq":12,"text":"..."} in any key order, with
// optional JSON whitespace. Decodes \" \\ \/ \b \f \n \r \t and \uXXXX (to UTF-8,
// surrogate pairs joined, lone surrogates rejected). The only key besides seq and
// text that is accepted is "v" (an integer); any other key rejects the document,
// as do duplicate keys, truncation, trailing garbage and non-integer seq.
std::optional<std::pair<std::int64_t, std::string>> ParseStatus(std::string_view json);

// <dir of dll>\SkyrimRunner\SkyrimRunnerHelper.exe
std::wstring HelperPath(std::wstring_view pluginDllPath);

}  // namespace fmt_
