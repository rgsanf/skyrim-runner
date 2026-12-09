#include "Format.h"

#include <algorithm>
#include <array>
#include <charconv>
#include <chrono>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <format>

namespace fmt_ {

namespace {

// Positions are game units, nowhere near 2^31. Non-finite becomes 0, and finite
// values are clamped so the conversion to an integer is always defined.
std::int64_t RoundPos(float v)
{
	if (!std::isfinite(v))
		return 0;
	const double c = std::clamp(static_cast<double>(v), -2147483648.0, 2147483647.0);
	return std::llround(c);
}

void AppendInt(std::string& out, std::int64_t v)
{
	char buf[24];
	const auto r = std::to_chars(buf, buf + sizeof buf, v);
	out.append(buf, r.ptr);
}

// Two digits, zero-padded (v < 100).
void Append2(std::string& out, unsigned v)
{
	out.push_back(static_cast<char>('0' + v / 10 % 10));
	out.push_back(static_cast<char>('0' + v % 10));
}

void AppendUInt(std::string& out, std::uint64_t v)
{
	char buf[24];
	const auto r = std::to_chars(buf, buf + sizeof buf, v);
	out.append(buf, r.ptr);
}

void AppendQuoted(std::string& out, std::string_view s)
{
	out.push_back('"');
	for (const unsigned char c : s) {
		if (c == '"' || c == '\\') {
			out.push_back('\\');
			out.push_back(static_cast<char>(c));
		} else if (c < 0x20) {
			constexpr char hex[] = "0123456789abcdef";
			out.append("\\u00");
			out.push_back(hex[c >> 4]);
			out.push_back(hex[c & 15]);
		} else {
			out.push_back(static_cast<char>(c));
		}
	}
	out.push_back('"');
}

void AppendUtf8(std::string& out, std::uint32_t cp)
{
	if (cp < 0x80) {
		out.push_back(static_cast<char>(cp));
	} else if (cp < 0x800) {
		out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
		out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
	} else if (cp < 0x10000) {
		out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
		out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
		out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
	} else {
		out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
		out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
		out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
		out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
	}
}

class Reader
{
public:
	explicit Reader(std::string_view s) : _s(s) {}

	void SkipWs()
	{
		while (_i < _s.size() && (_s[_i] == ' ' || _s[_i] == '\t' || _s[_i] == '\n' || _s[_i] == '\r'))
			++_i;
	}
	bool Eat(char c)
	{
		if (_i < _s.size() && _s[_i] == c) {
			++_i;
			return true;
		}
		return false;
	}
	bool AtEnd() const { return _i >= _s.size(); }

	bool Hex4(std::uint32_t& out)
	{
		if (_i + 4 > _s.size())
			return false;
		std::uint32_t v = 0;
		for (int k = 0; k < 4; ++k) {
			const char c = _s[_i + k];
			v <<= 4;
			if (c >= '0' && c <= '9') v |= c - '0';
			else if (c >= 'a' && c <= 'f') v |= c - 'a' + 10;
			else if (c >= 'A' && c <= 'F') v |= c - 'A' + 10;
			else return false;
		}
		_i += 4;
		out = v;
		return true;
	}

	bool String(std::string& out)
	{
		out.clear();
		if (!Eat('"'))
			return false;
		while (_i < _s.size()) {
			const unsigned char c = static_cast<unsigned char>(_s[_i++]);
			if (c == '"')
				return true;
			if (c < 0x20)
				return false;
			if (c != '\\') {
				out.push_back(static_cast<char>(c));
				continue;
			}
			if (_i >= _s.size())
				return false;
			const char e = _s[_i++];
			switch (e) {
			case '"': out.push_back('"'); break;
			case '\\': out.push_back('\\'); break;
			case '/': out.push_back('/'); break;
			case 'b': out.push_back('\b'); break;
			case 'f': out.push_back('\f'); break;
			case 'n': out.push_back('\n'); break;
			case 'r': out.push_back('\r'); break;
			case 't': out.push_back('\t'); break;
			case 'u': {
				std::uint32_t cp;
				if (!Hex4(cp))
					return false;
				if (cp >= 0xD800 && cp <= 0xDBFF) {
					std::uint32_t lo;
					if (!Eat('\\') || !Eat('u') || !Hex4(lo) || lo < 0xDC00 || lo > 0xDFFF)
						return false;
					cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
				} else if (cp >= 0xDC00 && cp <= 0xDFFF) {
					return false;
				}
				AppendUtf8(out, cp);
				break;
			}
			default: return false;
			}
		}
		return false;  // no closing quote
	}

	// JSON integer: -?(0|[1-9][0-9]*), nothing after it that continues a number.
	bool Integer(std::int64_t& out)
	{
		const std::size_t start = _i;
		Eat('-');
		if (_i >= _s.size() || _s[_i] < '0' || _s[_i] > '9')
			return false;
		if (_s[_i] == '0') {
			++_i;
		} else {
			while (_i < _s.size() && _s[_i] >= '0' && _s[_i] <= '9')
				++_i;
		}
		if (_i < _s.size() && (_s[_i] == '.' || _s[_i] == 'e' || _s[_i] == 'E'))
			return false;
		const auto r = std::from_chars(_s.data() + start, _s.data() + _i, out);
		return r.ec == std::errc{} && r.ptr == _s.data() + _i;
	}

private:
	std::string_view _s;
	std::size_t _i{ 0 };
};

}  // namespace

std::uint32_t Flags(const PlayerState& s)
{
	std::uint32_t f = 0;
	if (s.paused) f |= kFlagPaused;
	if (s.loading) f |= kFlagLoading;
	if (s.mounted) f |= kFlagMounted;
	if (s.sitting) f |= kFlagSitting;
	if (s.dead) f |= kFlagDead;
	if (s.inCombat) f |= kFlagCombat;
	return f;
}

bool ShouldSample(const PlayerState& s)
{
	return s.loaded;
}

std::string SampleLine(std::int64_t tMs, const PlayerState& s)
{
	std::string out = R"({"k":"s","t":)";
	AppendInt(out, tMs);
	out += R"(,"ws":)";
	AppendUInt(out, s.interior ? 0u : s.worldspace);
	out += R"(,"x":)";
	AppendInt(out, RoundPos(s.x));
	out += R"(,"y":)";
	AppendInt(out, RoundPos(s.y));
	out += R"(,"z":)";
	AppendInt(out, RoundPos(s.z));
	out += R"(,"f":)";
	AppendUInt(out, Flags(s));
	out.push_back('}');
	return out;
}

std::string EventLine(std::string_view k, std::int64_t tMs)
{
	std::string out = R"({"k":)";
	AppendQuoted(out, k);
	out += R"(,"t":)";
	AppendInt(out, tMs);
	out.push_back('}');
	return out;
}

namespace {

// The length of the well-formed UTF-8 character at s[i], or 0 if the bytes there
// aren't one (stray continuation byte, overlong form, surrogate, past U+10FFFF, cut off).
std::size_t Utf8CharLen(std::string_view s, std::size_t i) noexcept
{
	const auto byte = [&](std::size_t k) { return static_cast<unsigned char>(s[k]); };
	const unsigned c = byte(i);
	if (c < 0x80)
		return 1;
	std::size_t n = 0;
	unsigned lo = 0x80, hi = 0xBF;  // the range of the second byte
	if (c >= 0xC2 && c <= 0xDF) {
		n = 2;
	} else if (c >= 0xE0 && c <= 0xEF) {
		n = 3;
		if (c == 0xE0) lo = 0xA0;       // no overlongs
		else if (c == 0xED) hi = 0x9F;  // no surrogates
	} else if (c >= 0xF0 && c <= 0xF4) {
		n = 4;
		if (c == 0xF0) lo = 0x90;       // no overlongs
		else if (c == 0xF4) hi = 0x8F;  // nothing past U+10FFFF
	} else {
		return 0;
	}
	if (i + n > s.size() || byte(i + 1) < lo || byte(i + 1) > hi)
		return 0;
	for (std::size_t k = 2; k < n; ++k)
		if ((byte(i + k) & 0xC0) != 0x80)
			return 0;
	return n;
}

}  // namespace

std::string KillLine(std::int64_t tMs, std::string_view name)
{
	constexpr std::string_view kReplacement = "\xEF\xBF\xBD";  // U+FFFD
	std::string clean;
	for (std::size_t i = 0; i < name.size();) {
		const std::size_t n = Utf8CharLen(name, i);
		const std::string_view ch = n ? name.substr(i, n) : kReplacement;
		if (clean.size() + ch.size() > kKillNameMax)
			break;
		clean += ch;
		i += n ? n : 1;
	}
	std::string out = R"({"k":"kill","t":)";
	AppendInt(out, tMs);
	if (!clean.empty()) {
		out += R"(,"n":)";
		AppendQuoted(out, clean);
	}
	out.push_back('}');
	return out;
}

std::size_t Utf8Cut(std::string_view s, std::size_t max) noexcept
{
	if (s.size() <= max)
		return s.size();
	std::size_t n = max;
	// s[n] is the first byte left out: if it continues a character, that character
	// doesn't fit, so leave out its lead byte too.
	for (int k = 0; k < 3 && n > 0 && (static_cast<unsigned char>(s[n]) & 0xC0) == 0x80; ++k)
		--n;
	return n;
}

std::string StartLine(std::int64_t tMs, std::string_view version)
{
	std::string out = R"({"k":"start","t":)";
	AppendInt(out, tMs);
	out += R"(,"v":1,"plugin":)";
	AppendQuoted(out, version);
	out.push_back('}');
	return out;
}

std::string SessionFileName(std::int64_t utcMs)
{
	using namespace std::chrono;
	// Years 1000..9999 keep the name at exactly 4 year digits, as the helper expects,
	// and keep the day count far from overflow whatever the clock says.
	constexpr std::int64_t kMinMs = -30610224000000;   // 1000-01-01T00:00:00Z
	constexpr std::int64_t kMaxMs = 253402300799999;   // 9999-12-31T23:59:59.999Z
	const sys_time<milliseconds> tp{ milliseconds{ std::clamp(utcMs, kMinMs, kMaxMs) } };
	const auto day = floor<days>(tp);
	const year_month_day ymd{ day };
	const hh_mm_ss hms{ floor<seconds>(tp - day) };

	std::string out;
	out.reserve(22);
	AppendInt(out, static_cast<int>(ymd.year()));
	Append2(out, static_cast<unsigned>(ymd.month()));
	Append2(out, static_cast<unsigned>(ymd.day()));
	out.push_back('T');
	Append2(out, static_cast<unsigned>(hms.hours().count()));
	Append2(out, static_cast<unsigned>(hms.minutes().count()));
	Append2(out, static_cast<unsigned>(hms.seconds().count()));
	out += "Z.jsonl";
	return out;
}

std::size_t EndLineInto(std::span<char> out, std::int64_t tMs) noexcept
{
	constexpr std::string_view head = R"({"k":"end","t":)";
	char num[24];
	const auto r = std::to_chars(num, num + sizeof num, tMs);
	const auto digits = static_cast<std::size_t>(r.ptr - num);
	const std::size_t total = head.size() + digits + 2;  // the closing brace and the newline
	if (out.size() < total)
		return 0;
	char* p = out.data();
	std::memcpy(p, head.data(), head.size());
	p += head.size();
	std::memcpy(p, num, digits);
	p += digits;
	*p++ = '}';
	*p = '\n';
	return total;
}

std::optional<std::pair<std::int64_t, std::string>> ParseStatus(std::string_view json)
{
	Reader r(json);
	r.SkipWs();
	if (!r.Eat('{'))
		return std::nullopt;

	std::optional<std::int64_t> seq;
	std::optional<std::string> text;
	bool sawV = false;

	r.SkipWs();
	if (r.Eat('}'))
		return std::nullopt;  // empty object has no seq
	for (;;) {
		r.SkipWs();
		std::string key;
		if (!r.String(key))
			return std::nullopt;
		r.SkipWs();
		if (!r.Eat(':'))
			return std::nullopt;
		r.SkipWs();
		if (key == "seq") {
			std::int64_t v;
			if (seq || !r.Integer(v))
				return std::nullopt;
			seq = v;
		} else if (key == "text") {
			std::string v;
			if (text || !r.String(v))
				return std::nullopt;
			text = std::move(v);
		} else if (key == "v") {
			std::int64_t v;
			if (sawV || !r.Integer(v))
				return std::nullopt;
			sawV = true;
		} else {
			return std::nullopt;
		}
		r.SkipWs();
		if (r.Eat(','))
			continue;
		if (r.Eat('}'))
			break;
		return std::nullopt;
	}
	r.SkipWs();
	if (!r.AtEnd() || !seq || !text)
		return std::nullopt;
	return std::make_pair(*seq, std::move(*text));
}

std::wstring HelperPath(std::wstring_view pluginDllPath)
{
	const std::filesystem::path dll{ std::wstring(pluginDllPath) };
	return (dll.parent_path() / L"SkyrimRunner" / L"SkyrimRunnerHelper.exe").wstring();
}

namespace {

// One argument after argv[0], always quoted. Backslashes are literal except in a run
// that ends at a quote: that run is doubled, plus one more to escape a literal quote.
void AppendQuotedArg(std::wstring& out, std::wstring_view arg)
{
	out.push_back(L'"');
	std::size_t backslashes = 0;
	for (const wchar_t c : arg) {
		if (c == L'\\') {
			++backslashes;
			continue;
		}
		out.append(c == L'"' ? backslashes * 2 + 1 : backslashes, L'\\');
		out.push_back(c);
		backslashes = 0;
	}
	out.append(backslashes * 2, L'\\');  // they precede the closing quote
	out.push_back(L'"');
}

}  // namespace

std::wstring HelperCommandLine(std::wstring_view exe, std::wstring_view trackerDir)
{
	std::wstring out;
	out.push_back(L'"');
	out.append(exe);  // a path holds no quotes; argv[0] ends at the next one
	out.append(L"\" --dir ");
	AppendQuotedArg(out, trackerDir);
	return out;
}

namespace {

std::string_view TrimIni(std::string_view s)
{
	constexpr std::string_view ws = " \t\r";
	const auto first = s.find_first_not_of(ws);
	if (first == std::string_view::npos)
		return {};
	const auto last = s.find_last_not_of(ws);
	return s.substr(first, last - first + 1);
}

bool EqualsNoCase(std::string_view a, std::string_view b)
{
	if (a.size() != b.size())
		return false;
	for (std::size_t i = 0; i < a.size(); ++i) {
		auto lower = [](char c) { return (c >= 'A' && c <= 'Z') ? static_cast<char>(c - 'A' + 'a') : c; };
		if (lower(a[i]) != lower(b[i]))
			return false;
	}
	return true;
}

}  // namespace

std::optional<std::string> IniValue(std::string_view ini, std::string_view section, std::string_view key)
{
	constexpr std::string_view bom = "\xEF\xBB\xBF";
	if (ini.starts_with(bom))
		ini.remove_prefix(bom.size());

	bool inSection = false;
	while (!ini.empty()) {
		const auto eol = ini.find('\n');
		const auto line = TrimIni(ini.substr(0, eol));
		ini = eol == std::string_view::npos ? std::string_view{} : ini.substr(eol + 1);

		if (line.empty() || line.front() == ';' || line.front() == '#')
			continue;
		if (line.front() == '[') {
			// As configparser: the header runs to the last ']' on the line.
			const auto close = line.rfind(']');
			if (close != std::string_view::npos) {
				inSection = EqualsNoCase(TrimIni(line.substr(1, close - 1)), section);
				continue;
			}
		}
		if (!inSection)
			continue;
		const auto delim = line.find_first_of("=:");
		if (delim == std::string_view::npos)
			continue;
		if (EqualsNoCase(TrimIni(line.substr(0, delim)), key))
			return std::string(TrimIni(line.substr(delim + 1)));
	}
	return std::nullopt;
}

namespace {

// A [game] number: the whole value a finite decimal number (no locale), clamped to
// [lo, hi]. nullopt if it isn't one.
std::optional<float> ParseClamped(std::string_view value, double lo, double hi)
{
	double v = 0.0;
	const char* const end = value.data() + value.size();
	const auto [ptr, ec] = std::from_chars(value.data(), end, v);
	if (ec != std::errc{} || ptr != end || !std::isfinite(v))
		return std::nullopt;
	return static_cast<float>(std::clamp(v, lo, hi));
}

std::optional<float> ParseVolumeBoost(std::string_view value)
{
	return ParseClamped(value, 1.0, 8.0);
}

std::optional<float> ParseBeltSpeedScale(std::string_view value)
{
	return ParseClamped(value, 0.5, 3.0);
}

}  // namespace

float BeltSpeedScale(std::string_view configIni)
{
	const auto value = IniValue(configIni, "game", "belt_speed_scale");
	if (!value || value->empty())
		return kDefaultBeltSpeedScale;
	return ParseBeltSpeedScale(*value).value_or(kDefaultBeltSpeedScale);
}

float VolumeBoost(std::string_view configIni)
{
	const auto value = IniValue(configIni, "game", "volume_boost");
	if (!value || value->empty())
		return kDefaultVolumeBoost;
	return ParseVolumeBoost(*value).value_or(kDefaultVolumeBoost);
}

std::string VolumeBoostLogLine(float gain, std::string_view route)
{
	if (!(gain > 1.0f))
		return "volume boost off (1x)";
	char buf[32];
	const auto r = std::to_chars(buf, buf + sizeof buf, gain);  // shortest round-trip form
	std::string out = "volume boost ";
	out.append(buf, r.ptr);
	out += "x via ";
	out += route;
	return out;
}

namespace {

bool AnyNoCase(std::string_view value, std::span<const std::string_view> words)
{
	return std::ranges::any_of(words, [value](std::string_view w) { return EqualsNoCase(value, w); });
}

// The on/off settings' words (god_mode, belt_drives; ASCII case ignored). Anything
// else means on, and is logged.
constexpr std::array<std::string_view, 4> kOffWords{ "off", "false", "0", "no" };
constexpr std::array<std::string_view, 4> kOnWords{ "on", "true", "1", "yes" };

// An on/off [game] setting: on unless one of kOffWords.
bool OnUnlessOff(std::string_view configIni, std::string_view key)
{
	const auto value = IniValue(configIni, "game", key);
	return !value || !AnyNoCase(*value, kOffWords);
}

// An on/off [game] setting that is off unless one of kOnWords.
bool OffUnlessOn(std::string_view configIni, std::string_view key)
{
	const auto value = IniValue(configIni, "game", key);
	return value && AnyNoCase(*value, kOnWords);
}

// The warning for an on/off [game] setting set to a word that is neither; the setting
// then means `meaning` (on or off).
void WarnOnOff(std::string_view configIni, std::string_view key, std::vector<std::string>& out, std::string_view meaning = "on")
{
	if (const auto v = IniValue(configIni, "game", key);
		v && !v->empty() && !AnyNoCase(*v, kOffWords) && !AnyNoCase(*v, kOnWords))
		out.push_back(std::format("config: {} \"{}\" not understood, using {}", key, *v, meaning));
}

}  // namespace

bool GodModeWanted(std::string_view configIni)
{
	return OnUnlessOff(configIni, "god_mode");
}

bool BeltDrivesWanted(std::string_view configIni)
{
	return OnUnlessOff(configIni, "belt_drives");
}

bool BeltSpeedTestWanted(std::string_view configIni)
{
	return OffUnlessOn(configIni, "belt_speed_test");
}

GameSettings ParseGameSettings(std::string_view configIni)
{
	return GameSettings{ .volumeBoost = VolumeBoost(configIni),
		.godMode = GodModeWanted(configIni),
		.beltDrives = BeltDrivesWanted(configIni),
		.beltSpeedScale = BeltSpeedScale(configIni),
		.beltSpeedTest = BeltSpeedTestWanted(configIni) };
}

std::vector<std::string> GameSettingsWarnings(std::string_view configIni)
{
	std::vector<std::string> out;
	if (const auto v = IniValue(configIni, "game", "volume_boost"); v && !v->empty() && !ParseVolumeBoost(*v))
		out.push_back(std::format("config: volume_boost \"{}\" not understood, using {}x", *v, kDefaultVolumeBoost));
	WarnOnOff(configIni, "god_mode", out);
	WarnOnOff(configIni, "belt_drives", out);
	if (const auto v = IniValue(configIni, "game", "belt_speed_scale"); v && !v->empty() && !ParseBeltSpeedScale(*v))
		out.push_back(std::format("config: belt_speed_scale \"{}\" not understood, using {}x", *v, kDefaultBeltSpeedScale));
	WarnOnOff(configIni, "belt_speed_test", out, "off");
	return out;
}

}  // namespace fmt_
