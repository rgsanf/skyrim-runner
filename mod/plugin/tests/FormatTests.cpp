#define DOCTEST_CONFIG_IMPLEMENT_WITH_MAIN
#include <doctest/doctest.h>

#include <algorithm>
#include <cmath>
#include <iterator>
#include <limits>
#include <span>
#include <string>
#include <vector>

#include "Format.h"
#include "GodModeGuard.h"
#include "LoadSequence.h"

using namespace fmt_;

namespace {
PlayerState Base()
{
	PlayerState s;
	s.loaded = true;
	s.worldspace = 60;
	s.x = 19784.2f;
	s.y = -8123.4f;
	s.z = -2510.6f;
	return s;
}
using Status = std::optional<std::pair<std::int64_t, std::string>>;
}  // namespace

TEST_CASE("each flag bit individually")
{
	PlayerState s = Base();
	CHECK(Flags(s) == 0);
	s = Base(); s.paused = true;   CHECK(Flags(s) == 1);
	s = Base(); s.loading = true;  CHECK(Flags(s) == 2);
	s = Base(); s.mounted = true;  CHECK(Flags(s) == 4);
	s = Base(); s.sitting = true;  CHECK(Flags(s) == 8);
	s = Base(); s.dead = true;     CHECK(Flags(s) == 16);
	s = Base(); s.inCombat = true; CHECK(Flags(s) == 32);
}

TEST_CASE("all flags combined is 63")
{
	PlayerState s = Base();
	s.paused = s.loading = s.mounted = s.sitting = s.dead = s.inCombat = true;
	CHECK(Flags(s) == 63);
}

TEST_CASE("interior and loaded do not affect flags")
{
	PlayerState s = Base();
	s.interior = true;
	CHECK(Flags(s) == 0);
}

TEST_CASE("ShouldSample is false when not loaded")
{
	PlayerState s = Base();
	CHECK(ShouldSample(s));
	s.loaded = false;
	CHECK_FALSE(ShouldSample(s));
}

TEST_CASE("SampleLine exact shape, rounding half away from zero")
{
	PlayerState s = Base();
	s.inCombat = true;
	CHECK(SampleLine(1765130533001, s) ==
		R"({"k":"s","t":1765130533001,"ws":60,"x":19784,"y":-8123,"z":-2511,"f":32})");
	s.x = 0.5f; s.y = -0.5f; s.z = 2.5f;
	CHECK(SampleLine(1, s) == R"({"k":"s","t":1,"ws":60,"x":1,"y":-1,"z":3,"f":32})");
}

TEST_CASE("SampleLine writes ws 0 for interiors, large ws as unsigned decimal")
{
	PlayerState s = Base();
	s.interior = true;
	CHECK(SampleLine(5, s).find(R"("ws":0,)") != std::string::npos);
	s.interior = false;
	s.worldspace = 0xFE000001u;
	CHECK(SampleLine(5, s).find(R"("ws":4261412865,)") != std::string::npos);
}

TEST_CASE("SampleLine has no newline, balanced braces and all keys")
{
	const auto line = SampleLine(42, Base());
	CHECK(line.find('\n') == std::string::npos);
	CHECK(line.front() == '{');
	CHECK(line.back() == '}');
	for (const char* key : { "\"k\":", "\"t\":", "\"ws\":", "\"x\":", "\"y\":", "\"z\":", "\"f\":" })
		CHECK(line.find(key) != std::string::npos);
}

TEST_CASE("SampleLine writes 0 for non-finite positions")
{
	PlayerState s = Base();
	s.x = std::numeric_limits<float>::quiet_NaN();
	s.y = std::numeric_limits<float>::infinity();
	s.z = -std::numeric_limits<float>::infinity();
	CHECK(SampleLine(7, s) == R"({"k":"s","t":7,"ws":60,"x":0,"y":0,"z":0,"f":0})");
}

TEST_CASE("SampleLine handles huge finite positions without UB")
{
	PlayerState s = Base();
	s.x = 1e30f;
	s.y = -1e30f;
	const auto line = SampleLine(7, s);
	CHECK(line.front() == '{');
	CHECK(line.find("nan") == std::string::npos);
	CHECK(line.find('e') == std::string::npos);
}

TEST_CASE("EventLine and StartLine")
{
	CHECK(EventLine("kill", 1765130540210) == R"({"k":"kill","t":1765130540210})");
	CHECK(EventLine("load", 0) == R"({"k":"load","t":0})");
	CHECK(StartLine(1765130531000, "0.1.0") ==
		R"({"k":"start","t":1765130531000,"v":1,"plugin":"0.1.0"})");
}

namespace {
// Independent check: true if s is well-formed UTF-8 (no overlongs, surrogates or code points past U+10FFFF).
bool ValidUtf8(std::string_view s)
{
	for (std::size_t i = 0; i < s.size();) {
		const auto c = static_cast<unsigned char>(s[i]);
		std::size_t n = c < 0x80 ? 1 : (c >> 5) == 6 ? 2 : (c >> 4) == 14 ? 3 : (c >> 3) == 30 ? 4 : 0;
		if (n == 0 || i + n > s.size())
			return false;
		std::uint32_t cp = n == 1 ? c : c & (0x7F >> n);
		for (std::size_t k = 1; k < n; ++k) {
			const auto d = static_cast<unsigned char>(s[i + k]);
			if ((d & 0xC0) != 0x80)
				return false;
			cp = (cp << 6) | (d & 0x3F);
		}
		constexpr std::uint32_t minFor[5] = { 0, 0, 0x80, 0x800, 0x10000 };
		if (cp < minFor[n] || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF))
			return false;
		i += n;
	}
	return true;
}

// The "n" value of a kill line, unescaped only as far as these tests need (no escapes in it).
std::string NameOf(const std::string& line)
{
	const auto at = line.find(R"("n":")");
	REQUIRE(at != std::string::npos);
	REQUIRE(line.ends_with("\"}"));
	return line.substr(at + 5, line.size() - (at + 5) - 2);
}
}  // namespace

TEST_CASE("KillLine names the victim, or leaves the name out when there is none")
{
	CHECK(KillLine(5, "Wolf") == R"({"k":"kill","t":5,"n":"Wolf"})");
	CHECK(KillLine(5, "") == R"({"k":"kill","t":5})");
	CHECK(KillLine(5, "") == EventLine("kill", 5));
	CHECK(KillLine(1765130540210, "Frost Troll") == R"({"k":"kill","t":1765130540210,"n":"Frost Troll"})");
}

TEST_CASE("KillLine escapes quotes, backslashes and control characters")
{
	// The expected line as an ordinary literal: MSVC reads \u inside a raw string in a macro argument.
	const std::string want = "{\"k\":\"kill\",\"t\":5,\"n\":\"a\\\"b\\\\c\\u000ad\\u0001e\\u001f\"}";
	CHECK(KillLine(5, "a\"b\\c\nd\x01" "e\x1f") == want);
}

TEST_CASE("KillLine cuts a long name to 64 bytes, before a character that would not fit")
{
	CHECK(NameOf(KillLine(5, std::string(200, 'x'))) == std::string(64, 'x'));
	CHECK(NameOf(KillLine(5, std::string(64, 'x'))) == std::string(64, 'x'));

	std::string e2, grin4;
	for (int i = 0; i < 20; ++i) e2 += "\xC3\xA9";             // é: 2 bytes each, 40 in all
	for (int i = 0; i < 6; ++i) grin4 += "\xF0\x9F\x98\x80";    // 😀: 4 bytes each, 24 in all
	const std::string name = "a" + e2 + grin4;                   // 65 bytes: the last 😀 crosses byte 64
	const std::string got = NameOf(KillLine(5, name));
	CHECK(got == name.substr(0, 61));
	CHECK(ValidUtf8(got));

	const std::string twoByte = "a" + e2 + e2;                   // 81 bytes: an é crosses byte 64
	CHECK(NameOf(KillLine(5, twoByte)) == twoByte.substr(0, 63));
}

TEST_CASE("KillLine never writes invalid UTF-8: each bad byte becomes U+FFFD")
{
	const std::string fffd = "\xEF\xBF\xBD";
	CHECK(NameOf(KillLine(5, "W\xF6lf")) == "W" + fffd + "lf");    // a Windows-1252 o-umlaut
	for (const std::string bad : { std::string("\x80"), std::string("\xC0\xAF"), std::string("\xED\xA0\x80"),
			 std::string("ab\xE2\x82"), std::string("\xF4\x90\x80\x80"), std::string("\xFF\xFE"),
			 std::string(64, '\x80') }) {
		const std::string line = KillLine(5, bad);
		CHECK(ValidUtf8(line));
		CHECK(NameOf(line).size() <= 64);
	}
	CHECK(NameOf(KillLine(5, std::string(64, '\x80'))) == [&] {
		std::string s;
		for (int i = 0; i < 21; ++i) s += fffd;  // 63 bytes: a 22nd would cross 64
		return s;
	}());
}

TEST_CASE("Utf8Cut backs off to the start of a character that crosses the limit")
{
	CHECK(Utf8Cut("abc", 64) == 3);
	CHECK(Utf8Cut(std::string(70, 'x'), 64) == 64);
	CHECK(Utf8Cut("a\xC3\xA9", 2) == 1);                    // é would end at byte 3
	CHECK(Utf8Cut("a\xF0\x9F\x98\x80" "b", 4) == 1);        // 😀 would end at byte 5
	CHECK(Utf8Cut("a\xF0\x9F\x98\x80" "b", 5) == 5);
	CHECK(Utf8Cut("", 64) == 0);
}

TEST_CASE("ParseStatus accepts the compact form")
{
	const auto r = ParseStatus(R"({"v":1,"seq":12,"text":"Skyrim Runner: run started"})");
	REQUIRE(r.has_value());
	CHECK(r->first == 12);
	CHECK(r->second == "Skyrim Runner: run started");
}

TEST_CASE("ParseStatus accepts what the helper writes (spaced, ensure_ascii=False)")
{
	const auto r = ParseStatus(R"({"v": 1, "seq": 12, "text": "Skyrim Runner: run started"})");
	REQUIRE(r.has_value());
	CHECK(r->first == 12);
	CHECK(r->second == "Skyrim Runner: run started");
	const auto u = ParseStatus("{\"v\": 1, \"seq\": 3, \"text\": \"caf\xC3\xA9 \xE6\xB8\xAC\"}");
	REQUIRE(u.has_value());
	CHECK(u->second == "caf\xC3\xA9 \xE6\xB8\xAC");
}

TEST_CASE("ParseStatus accepts any key order, surrounding whitespace and no v")
{
	auto r = ParseStatus(" \n{ \"text\" : \"hi\" ,\t\"seq\":\n7 }\r\n");
	REQUIRE(r.has_value());
	CHECK(*r == std::make_pair<std::int64_t, std::string>(7, "hi"));
	r = ParseStatus(R"({"text":"a","v":1,"seq":0})");
	REQUIRE(r.has_value());
	CHECK(r->first == 0);
}

TEST_CASE("ParseStatus decodes escapes")
{
	auto r = ParseStatus(R"({"seq":1,"text":"say \"hi\" \\ done \/ \n\t"})");
	REQUIRE(r.has_value());
	CHECK(r->second == "say \"hi\" \\ done / \n\t");
	r = ParseStatus("{\"seq\":1,\"text\":\"\\u0041\\u00e9\\u6e2c\"}");
	REQUIRE(r.has_value());
	CHECK(r->second == "A\xC3\xA9\xE6\xB8\xAC");
	r = ParseStatus("{\"seq\":1,\"text\":\"\\ud83d\\ude00\"}");
	REQUIRE(r.has_value());
	CHECK(r->second == "\xF0\x9F\x98\x80");
}

TEST_CASE("ParseStatus rejects bad unicode escapes")
{
	CHECK_FALSE(ParseStatus("{\"seq\":1,\"text\":\"\\ud83d\"}").has_value());
	CHECK_FALSE(ParseStatus("{\"seq\":1,\"text\":\"\\ude00\"}").has_value());
	CHECK_FALSE(ParseStatus("{\"seq\":1,\"text\":\"\\u12G4\"}").has_value());
	CHECK_FALSE(ParseStatus("{\"seq\":1,\"text\":\"\\q\"}").has_value());
}

TEST_CASE("ParseStatus rejects truncated input")
{
	const std::string full = R"({"v": 1, "seq": 12, "text": "Skyrim Runner: run started"})";
	for (std::size_t n = 0; n < full.size(); ++n)
		CHECK_FALSE(ParseStatus(std::string_view(full).substr(0, n)).has_value());
}

TEST_CASE("ParseStatus rejects missing or wrong-typed fields")
{
	CHECK_FALSE(ParseStatus(R"({"v":1,"text":"x"})").has_value());
	CHECK_FALSE(ParseStatus(R"({"v":1,"seq":1})").has_value());
	CHECK_FALSE(ParseStatus(R"({"seq":"12","text":"x"})").has_value());
	CHECK_FALSE(ParseStatus(R"({"seq":1.5,"text":"x"})").has_value());
	CHECK_FALSE(ParseStatus(R"({"seq":1e2,"text":"x"})").has_value());
	CHECK_FALSE(ParseStatus(R"({"seq":99999999999999999999,"text":"x"})").has_value());
	CHECK_FALSE(ParseStatus(R"({"seq":1,"text":5})").has_value());
	CHECK_FALSE(ParseStatus(R"({"seq":1,"text":null})").has_value());
}

TEST_CASE("ParseStatus rejects non-JSON, empties, trailing garbage, unknown and duplicate keys")
{
	CHECK_FALSE(ParseStatus("").has_value());
	CHECK_FALSE(ParseStatus("not json").has_value());
	CHECK_FALSE(ParseStatus("[]").has_value());
	CHECK_FALSE(ParseStatus(R"({"seq":1,"text":"x"} x)").has_value());
	CHECK_FALSE(ParseStatus(R"({"seq":1,"text":"x"}})").has_value());
	CHECK_FALSE(ParseStatus(R"({"seq":1,"text":"x","extra":1})").has_value());
	CHECK_FALSE(ParseStatus(R"({"seq":1,"seq":2,"text":"x"})").has_value());
	CHECK_FALSE(ParseStatus(R"({"seq":1,"text":"x",})").has_value());
	CHECK_FALSE(ParseStatus("{\"seq\":1,\"text\":\"a\nb\"}").has_value());
}

TEST_CASE("HelperPath from the plugin dll path")
{
	CHECK(HelperPath(LR"(X:\Program Files (x86)\Steam\steamapps\common\SkyrimVR\Data\SKSE\Plugins\SkyrimRunner.dll)") ==
		LR"(X:\Program Files (x86)\Steam\steamapps\common\SkyrimVR\Data\SKSE\Plugins\SkyrimRunner\SkyrimRunnerHelper.exe)");
	CHECK(HelperPath(LR"(D:\Gämes\測試\SkyrimRunner.dll)") == LR"(D:\Gämes\測試\SkyrimRunner\SkyrimRunnerHelper.exe)");
}

TEST_CASE("SessionFileName is the UTC start second, YYYYMMDDTHHMMSSZ.jsonl")
{
	CHECK(SessionFileName(1765130531000) == "20251207T180211Z.jsonl");
	CHECK(SessionFileName(1765130531999) == "20251207T180211Z.jsonl");  // ms are dropped, not rounded
	CHECK(SessionFileName(0) == "19700101T000000Z.jsonl");
	CHECK(SessionFileName(1709251199000) == "20240229T235959Z.jsonl");  // leap day
	CHECK(SessionFileName(951868800000) == "20000301T000000Z.jsonl");
	CHECK(SessionFileName(4102444799000) == "20991231T235959Z.jsonl");
	CHECK(SessionFileName(-1) == "19691231T235959Z.jsonl");  // floors, never a bogus name
}

TEST_CASE("SessionFileName matches the helper's pattern")
{
	const auto name = SessionFileName(1765130531000);
	REQUIRE(name.size() == 22);
	for (std::size_t i : { 0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14 })
		CHECK((name[i] >= '0' && name[i] <= '9'));
	CHECK(name[8] == 'T');
	CHECK(name.substr(15) == "Z.jsonl");
}

TEST_CASE("EndLineInto writes the end line and a newline without allocating")
{
	char buf[64];
	for (const std::int64_t t : { std::int64_t{ 1765130601000 }, std::int64_t{ 0 }, std::int64_t{ -5 },
			 std::numeric_limits<std::int64_t>::max(), std::numeric_limits<std::int64_t>::min() }) {
		const std::size_t n = EndLineInto(buf, t);
		CHECK(std::string(buf, n) == EventLine("end", t) + "\n");
	}
}

TEST_CASE("EndLineInto returns 0 and stays inside a buffer that is too small")
{
	char buf[40];
	std::fill(std::begin(buf), std::end(buf), '#');
	const std::string want = EventLine("end", 1765130601000) + "\n";  // 31 bytes
	CHECK(EndLineInto(std::span<char>(buf, want.size() - 1), 1765130601000) == 0);
	CHECK(buf[want.size() - 1] == '#');
	CHECK(EndLineInto(std::span<char>(buf, want.size()), 1765130601000) == want.size());
	CHECK(std::string(buf, want.size()) == want);
	CHECK(buf[want.size()] == '#');
	CHECK(EndLineInto(std::span<char>(), 1) == 0);
}

// ---- config.ini: IniValue (formats section 3) ---------------------------------

TEST_CASE("IniValue finds a key in its section")
{
	const std::string_view ini = "[site]\nurl = https://x\nupload_key =\n\n[game]\ngod_mode = on\nvolume_boost = 4\n";
	CHECK(IniValue(ini, "game", "volume_boost") == "4");
	CHECK(IniValue(ini, "game", "god_mode") == "on");
	CHECK(IniValue(ini, "site", "url") == "https://x");
	CHECK(IniValue(ini, "site", "upload_key") == "");  // present but empty
	CHECK_FALSE(IniValue(ini, "game", "url").has_value());
	CHECK_FALSE(IniValue(ini, "treadmill", "name_prefix").has_value());
	CHECK_FALSE(IniValue("", "game", "volume_boost").has_value());
}

TEST_CASE("IniValue: section and key ignore case")
{
	const std::string_view ini = "[GaMe]\nVOLUME_Boost = 5\n";
	CHECK(IniValue(ini, "game", "volume_boost") == "5");
	CHECK(IniValue(ini, "GAME", "Volume_Boost") == "5");
}

TEST_CASE("IniValue accepts = or : and trims spaces and tabs")
{
	CHECK(IniValue("[game]\nvolume_boost: 6\n", "game", "volume_boost") == "6");
	CHECK(IniValue("[game]\nvolume_boost=7\n", "game", "volume_boost") == "7");
	CHECK(IniValue("[game]\n\t volume_boost \t=\t 3.5  \t\n", "game", "volume_boost") == "3.5");
	CHECK(IniValue("  [ game ]  \nvolume_boost = 2\n", "game", "volume_boost") == "2");
	// The first delimiter splits; the value keeps the rest.
	CHECK(IniValue("[site]\nurl = https://a:b@c\n", "site", "url") == "https://a:b@c");
	CHECK(IniValue("[site]\nurl: a=b\n", "site", "url") == "a=b");
}

TEST_CASE("IniValue skips full-line ; and # comments")
{
	const std::string_view ini =
		"[game]\n"
		"; god mode on every load (off to turn it off)\n"
		"god_mode = on\n"
		"; how much louder Skyrim plays: 1 (no boost) to 8\n"
		"  # volume_boost = 7\n"
		";volume_boost = 6\n"
		"volume_boost = 4\n";
	CHECK(IniValue(ini, "game", "volume_boost") == "4");
	CHECK(IniValue(ini, "game", "god_mode") == "on");
	// Comment lines never match as keys, even ones shaped like "key: value".
	CHECK_FALSE(IniValue(ini, "game", "; how much louder Skyrim plays").has_value());
	// An inline comment stays part of the value, as configparser reads it.
	CHECK(IniValue("[game]\nvolume_boost = 5 ; loud\n", "game", "volume_boost") == "5 ; loud");
}

TEST_CASE("IniValue handles CRLF, a UTF-8 BOM and no final newline")
{
	CHECK(IniValue("[game]\r\nvolume_boost = 3\r\n", "game", "volume_boost") == "3");
	CHECK(IniValue("\xEF\xBB\xBF[game]\r\nvolume_boost = 3", "game", "volume_boost") == "3");
	CHECK(IniValue("\xEF\xBB\xBF[game]\nvolume_boost = 3\n", "game", "volume_boost") == "3");
	CHECK(IniValue("[game]\nvolume_boost = 3", "game", "volume_boost") == "3");
}

TEST_CASE("IniValue: a key outside its section doesn't count")
{
	CHECK_FALSE(IniValue("volume_boost = 3\n[game]\n", "game", "volume_boost").has_value());
	CHECK_FALSE(IniValue("[site]\nvolume_boost = 3\n", "game", "volume_boost").has_value());
	CHECK_FALSE(IniValue("[game]\n[site]\nvolume_boost = 3\n", "game", "volume_boost").has_value());
	CHECK_FALSE(IniValue("[games]\nvolume_boost = 3\n", "game", "volume_boost").has_value());
	CHECK_FALSE(IniValue("[game\nvolume_boost = 3\n", "game", "volume_boost").has_value());
	// A section may appear again later; the first value wins.
	CHECK(IniValue("[game]\na = 1\n[site]\nb = 2\n[game]\nvolume_boost = 3\n", "game", "volume_boost") == "3");
	CHECK(IniValue("[game]\nvolume_boost = 2\nvolume_boost = 3\n", "game", "volume_boost") == "2");
}

TEST_CASE("IniValue ignores lines with no delimiter")
{
	CHECK(IniValue("[game]\nvolume_boost\nvolume_boost = 3\n", "game", "volume_boost") == "3");
	CHECK_FALSE(IniValue("[game]\nvolume_boost\n", "game", "volume_boost").has_value());
}

// ---- VolumeBoost ----------------------------------------------------------------

TEST_CASE("VolumeBoost: the brief's cases")
{
	CHECK(VolumeBoost("") == 4.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = 3") == 3.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = 20") == 8.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = 0.5") == 1.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = loud") == 4.0f);
	CHECK(VolumeBoost("[site]\nvolume_boost = 3") == 4.0f);
}

TEST_CASE("VolumeBoost: fractions, trailing spaces and a BOM")
{
	CHECK(VolumeBoost("[game]\nvolume_boost = 4.5") == 4.5f);
	CHECK(VolumeBoost("[game]\nvolume_boost = 4.5   \t\r\n") == 4.5f);
	CHECK(VolumeBoost("\xEF\xBB\xBF[game]\r\nvolume_boost = 5\r\n") == 5.0f);
}

TEST_CASE("VolumeBoost: Ryan's config.ini shape")
{
	const std::string_view ini =
		"[site]\r\nurl = https://skyrim-runner.vercel.app\r\nupload_key = 0123abcd\r\n\r\n"
		"[treadmill]\r\nname_prefix = HZ_\r\n\r\n"
		"[game]\r\n; god mode on every load (off to turn it off)\r\ngod_mode = on\r\n"
		"; how much louder Skyrim plays: 1 (no boost) to 8\r\nvolume_boost = 4\r\n";
	CHECK(VolumeBoost(ini) == 4.0f);
}

TEST_CASE("VolumeBoost: bounds, empties and odd numbers")
{
	CHECK(VolumeBoost("[game]\nvolume_boost = 1") == 1.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = 8") == 8.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = 0") == 1.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = -3") == 1.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = 1e1") == 8.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost =") == 4.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = 4x") == 4.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = 5 ; louder") == 4.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = 4,5") == 4.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = nan") == 4.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = inf") == 4.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = -inf") == 4.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = 1e400") == 4.0f);
	CHECK(VolumeBoost("[game]\nvolume_boost = 3\n[game]\nvolume_boost = 6") == 3.0f);
}

TEST_CASE("VolumeBoostLogLine")
{
	CHECK(VolumeBoostLogLine(4.0f, "the route") == "volume boost 4x via the route");
	CHECK(VolumeBoostLogLine(4.5f, "r") == "volume boost 4.5x via r");
	CHECK(VolumeBoostLogLine(8.0f, "r") == "volume boost 8x via r");
	CHECK(VolumeBoostLogLine(3.3f, "r") == "volume boost 3.3x via r");
	CHECK(VolumeBoostLogLine(1.0f, "r") == "volume boost off (1x)");
}

// ---- GodModeWanted ----------------------------------------------------------------

// The brief writes its third case as GOD_MODE=No; like every other key, it counts
// only under [game] (a key before any section header is in no section).
TEST_CASE("GodModeWanted: the brief's cases")
{
	CHECK(GodModeWanted(""));
	CHECK_FALSE(GodModeWanted("[game]\ngod_mode = off"));
	CHECK_FALSE(GodModeWanted("[game]\nGOD_MODE=No"));
	CHECK(GodModeWanted("[game]\ngod_mode = on"));
	CHECK(GodModeWanted("[site]\ngod_mode = off"));
	CHECK(GodModeWanted("garbage"));
}

TEST_CASE("GodModeWanted: only off, false, 0 and no turn it off, in any case")
{
	CHECK_FALSE(GodModeWanted("[game]\ngod_mode = false"));
	CHECK_FALSE(GodModeWanted("[game]\ngod_mode = 0"));
	CHECK_FALSE(GodModeWanted("[game]\ngod_mode = no"));
	CHECK_FALSE(GodModeWanted("[game]\ngod_mode = FALSE"));
	CHECK_FALSE(GodModeWanted("[GAME]\r\nGod_Mode = Off \t\r\n"));
	CHECK_FALSE(GodModeWanted("\xEF\xBB\xBF[game]\r\ngod_mode: off\r\n"));
	CHECK(GodModeWanted("[game]\ngod_mode = yes"));
	CHECK(GodModeWanted("[game]\ngod_mode = true"));
	CHECK(GodModeWanted("[game]\ngod_mode = 1"));
	CHECK(GodModeWanted("[game]\ngod_mode ="));
	CHECK(GodModeWanted("[game]\ngod_mode = garbage"));
	CHECK(GodModeWanted("[game]\ngod_mode = offf"));
	CHECK(GodModeWanted("[game]\ngod_mode = off ; inline comments stay part of the value"));
}

TEST_CASE("GodModeWanted: a missing key, a commented-out key or one outside [game] means on")
{
	CHECK(GodModeWanted("[game]\nvolume_boost = 4\n"));
	CHECK(GodModeWanted("[game]\n; god_mode = off\n# god_mode = off\n"));
	CHECK(GodModeWanted("god_mode = off\n[game]\nvolume_boost = 4\n"));
	CHECK(GodModeWanted("[game]\nvolume_boost = 4\n[site]\ngod_mode = off\n"));
	CHECK_FALSE(GodModeWanted("[game]\ngod_mode = off\n[game]\ngod_mode = on\n"));  // the first one wins
}

// ---- BeltDrivesWanted -------------------------------------------------------------

TEST_CASE("BeltDrivesWanted: on by default; off only for off, false, 0 or no, in any case")
{
	CHECK(BeltDrivesWanted(""));
	CHECK(BeltDrivesWanted("[game]\nbelt_drives = on\n"));
	CHECK(BeltDrivesWanted("[game]\nbelt_drives = sometimes\n"));
	CHECK(BeltDrivesWanted("[site]\nbelt_drives = off\n"));
	CHECK_FALSE(BeltDrivesWanted("[game]\nbelt_drives = off\n"));
	CHECK_FALSE(BeltDrivesWanted("[game]\nbelt_drives = False\n"));
	CHECK_FALSE(BeltDrivesWanted("[game]\nbelt_drives = 0\n"));
	CHECK_FALSE(BeltDrivesWanted("[game]\r\nBELT_DRIVES = NO\r\n"));
	CHECK(ParseGameSettings("").beltDrives);
	CHECK_FALSE(ParseGameSettings("[game]\nbelt_drives = off\n").beltDrives);
	CHECK(ParseGameSettings("[game]\nbelt_drives = off\n").godMode);  // each setting its own
}

// ---- BeltSpeedScale -----------------------------------------------------------------

TEST_CASE("BeltSpeedScale: 1.5 by default; a decimal number, clamped to 0.5-3")
{
	CHECK(BeltSpeedScale("") == 1.5f);
	CHECK(BeltSpeedScale("[game]\ngod_mode = on\n") == 1.5f);
	CHECK(BeltSpeedScale("[game]\nbelt_speed_scale = 1\n") == 1.0f);
	CHECK(BeltSpeedScale("[game]\nbelt_speed_scale = 1.25\n") == 1.25f);
	CHECK(BeltSpeedScale("[game]\r\nBELT_SPEED_SCALE = 2 \r\n") == 2.0f);
	CHECK(BeltSpeedScale("[game]\nbelt_speed_scale = 10\n") == 3.0f);
	CHECK(BeltSpeedScale("[game]\nbelt_speed_scale = 0.1\n") == 0.5f);
	CHECK(BeltSpeedScale("[game]\nbelt_speed_scale = fast\n") == 1.5f);
	CHECK(BeltSpeedScale("[game]\nbelt_speed_scale = 2x\n") == 1.5f);
	CHECK(BeltSpeedScale("[game]\nbelt_speed_scale = nan\n") == 1.5f);
	CHECK(BeltSpeedScale("[game]\nbelt_speed_scale =\n") == 1.5f);
	CHECK(BeltSpeedScale("[site]\nbelt_speed_scale = 2\n") == 1.5f);
	CHECK(ParseGameSettings("").beltSpeedScale == 1.5f);
	CHECK(ParseGameSettings("[game]\nbelt_speed_scale = 1.2\n").beltSpeedScale == 1.2f);
}

// ---- GameSettingsWarnings: set but not understood ---------------------------------

namespace {
using Lines = std::vector<std::string>;
}

TEST_CASE("GameSettingsWarnings: the brief's line for volume_boost, and the same idea for god_mode")
{
	CHECK(GameSettingsWarnings("[game]\nvolume_boost = 6 ; louder\n") ==
		Lines{ R"(config: volume_boost "6 ; louder" not understood, using 4x)" });
	CHECK(GameSettingsWarnings("[game]\r\ngod_mode = off ; no god mode\r\n") ==
		Lines{ R"(config: god_mode "off ; no god mode" not understood, using on)" });
}

TEST_CASE("GameSettingsWarnings: both, volume_boost first, each as written (trimmed)")
{
	CHECK(GameSettingsWarnings("[game]\ngod_mode = sure\nvolume_boost = \tloud \n") ==
		Lines{ R"(config: volume_boost "loud" not understood, using 4x)",
			R"(config: god_mode "sure" not understood, using on)" });
}

TEST_CASE("GameSettingsWarnings: a belt_drives value not understood is listed, after god_mode's")
{
	CHECK(GameSettingsWarnings("[game]\nbelt_drives = sometimes\n") ==
		Lines{ R"(config: belt_drives "sometimes" not understood, using on)" });
	CHECK(GameSettingsWarnings("[game]\nbelt_drives = maybe\ngod_mode = sure\n") ==
		Lines{ R"(config: god_mode "sure" not understood, using on)",
			R"(config: belt_drives "maybe" not understood, using on)" });
	CHECK(GameSettingsWarnings("[game]\nbelt_drives = off\nbelt_drives_x = 1\n").empty());
}

TEST_CASE("GameSettingsWarnings: a belt_speed_scale that isn't a number is listed last; a clamped one isn't")
{
	CHECK(GameSettingsWarnings("[game]\nbelt_speed_scale = fast\n") ==
		Lines{ R"(config: belt_speed_scale "fast" not understood, using 1.5x)" });
	CHECK(GameSettingsWarnings("[game]\nbelt_speed_scale = fast\nbelt_drives = maybe\n") ==
		Lines{ R"(config: belt_drives "maybe" not understood, using on)",
			R"(config: belt_speed_scale "fast" not understood, using 1.5x)" });
	CHECK(GameSettingsWarnings("[game]\nbelt_speed_scale = 9\n").empty());
	CHECK(GameSettingsWarnings("[game]\nbelt_speed_scale =\n").empty());
}

TEST_CASE("BeltSpeedTestWanted: off by default; on only for on, true, 1 or yes, in any case")
{
	CHECK_FALSE(BeltSpeedTestWanted(""));
	CHECK_FALSE(BeltSpeedTestWanted("[game]\nbelt_speed_test = off\n"));
	CHECK_FALSE(BeltSpeedTestWanted("[game]\nbelt_speed_test = maybe\n"));
	CHECK_FALSE(BeltSpeedTestWanted("[game]\nbelt_speed_test =\n"));
	CHECK_FALSE(BeltSpeedTestWanted("[site]\nbelt_speed_test = on\n"));
	CHECK(BeltSpeedTestWanted("[game]\nbelt_speed_test = on\n"));
	CHECK(BeltSpeedTestWanted("[game]\nbelt_speed_test = 1\n"));
	CHECK(BeltSpeedTestWanted("[game]\r\nBELT_SPEED_TEST = Yes\r\n"));
	CHECK(ParseGameSettings("[game]\nbelt_speed_test = true\n").beltSpeedTest);
	CHECK_FALSE(ParseGameSettings("").beltSpeedTest);
}

TEST_CASE("GameSettingsWarnings: a belt_speed_test that's neither on nor off is listed last, using off")
{
	CHECK(GameSettingsWarnings("[game]\nbelt_speed_test = maybe\nbelt_speed_scale = fast\n") ==
		Lines{ R"(config: belt_speed_scale "fast" not understood, using 1.5x)",
			R"(config: belt_speed_test "maybe" not understood, using off)" });
	CHECK(GameSettingsWarnings("[game]\nbelt_speed_test = on\n").empty());
	CHECK(GameSettingsWarnings("[game]\nbelt_speed_test = no\n").empty());
}

TEST_CASE("GameSettingsWarnings: every volume_boost the parser ignores is listed")
{
	for (const std::string_view v : { "loud", "4x", "4,5", "nan", "inf", "-inf", "1e400", "5 ; louder", "0x4" }) {
		const std::string ini = "[game]\nvolume_boost = " + std::string(v) + "\n";
		CHECK(VolumeBoost(ini) == kDefaultVolumeBoost);
		CHECK(GameSettingsWarnings(ini) ==
			Lines{ "config: volume_boost \"" + std::string(v) + "\" not understood, using 4x" });
	}
}

TEST_CASE("GameSettingsWarnings: understood, missing or empty values list nothing")
{
	CHECK(GameSettingsWarnings("").empty());
	CHECK(GameSettingsWarnings("garbage").empty());
	CHECK(GameSettingsWarnings("[game]\nvolume_boost =\ngod_mode =\n").empty());
	for (const std::string_view v : { "1", "3", "4.5", "8", "20", "0.5", "-3", "1e1" })  // clamped, but understood
		CHECK(GameSettingsWarnings("[game]\nvolume_boost = " + std::string(v) + "\n").empty());
	for (const std::string_view v : { "on", "off", "true", "false", "1", "0", "yes", "no", "ON", "Off", "No", "TRUE" })
		CHECK(GameSettingsWarnings("[game]\ngod_mode = " + std::string(v) + "\n").empty());
	CHECK(GameSettingsWarnings("[site]\nvolume_boost = loud\ngod_mode = maybe\n").empty());  // not [game]
	CHECK(GameSettingsWarnings("[game]\n; volume_boost = loud\n").empty());
}

// ---- GodModeGuard: the flag's byte before it's written ----------------------------

TEST_CASE("GodModeGuard: 0 is turned on, 1 is already on, every time")
{
	sr::GodModeGuard guard;
	for (int i = 0; i < 3; ++i) {
		CHECK(guard.Check(0) == sr::GodModeStep::TurnOn);
		CHECK(guard.Check(1) == sr::GodModeStep::AlreadyOn);
	}
}

TEST_CASE("GodModeGuard: any byte but 0 or 1 is refused")
{
	for (int byte = 2; byte <= 255; ++byte) {
		sr::GodModeGuard guard;
		CHECK(guard.Check(static_cast<std::uint8_t>(byte)) == sr::GodModeStep::Refuse);
	}
}

TEST_CASE("GodModeGuard: after one refusal the flag is never written this session, and the refusal is logged once")
{
	sr::GodModeGuard guard;
	CHECK(guard.Check(0) == sr::GodModeStep::TurnOn);
	CHECK(guard.Check(0x80) == sr::GodModeStep::Refuse);
	CHECK(guard.Check(0) == sr::GodModeStep::Refused);  // the address is suspect: a 0 there isn't written either
	CHECK(guard.Check(1) == sr::GodModeStep::Refused);
	CHECK(guard.Check(0x80) == sr::GodModeStep::Refused);
}

// ---- Load events: one off-thread read of config.ini, applied in order ------------

TEST_CASE("GameSettings: one config.ini read gives every [game] setting")
{
	CHECK(ParseGameSettings("").volumeBoost == kDefaultVolumeBoost);
	CHECK(ParseGameSettings("[game]\nvolume_boost = 6\n").volumeBoost == 6.0f);
	CHECK(ParseGameSettings("[site]\nvolume_boost = 6\n").volumeBoost == kDefaultVolumeBoost);
	CHECK(ParseGameSettings("[game]\nvolume_boost = 20\n").volumeBoost == 8.0f);
	const std::string_view ini =
		"[site]\r\nurl = https://skyrim-runner.vercel.app\r\n\r\n"
		"[game]\r\ngod_mode = on\r\nvolume_boost = 2.5\r\n";
	CHECK(ParseGameSettings(ini).volumeBoost == VolumeBoost(ini));
	CHECK(ParseGameSettings(ini).volumeBoost == 2.5f);
	CHECK(ParseGameSettings(ini).godMode);
}

TEST_CASE("GameSettings: god_mode rides the same read")
{
	CHECK(ParseGameSettings("").godMode);
	CHECK(ParseGameSettings("[site]\ngod_mode = off\n").godMode);
	const std::string_view off = "[game]\r\ngod_mode = off\r\nvolume_boost = 6\r\n";
	CHECK_FALSE(ParseGameSettings(off).godMode);
	CHECK(ParseGameSettings(off).godMode == GodModeWanted(off));
	CHECK(ParseGameSettings(off).volumeBoost == 6.0f);
}

TEST_CASE("LoadSequence: results that come back in order all apply")
{
	sr::LoadSequence loads;
	const auto dataLoaded = loads.Next();
	const auto postLoadGame = loads.Next();
	CHECK(dataLoaded != postLoadGame);
	CHECK(loads.Accept(dataLoaded));
	CHECK(loads.Accept(postLoadGame));
}

TEST_CASE("LoadSequence: a stale result after a newer one is dropped, so the last load event wins")
{
	sr::LoadSequence loads;
	const auto dataLoaded = loads.Next();
	const auto postLoadGame = loads.Next();
	CHECK(loads.Accept(postLoadGame));
	CHECK_FALSE(loads.Accept(dataLoaded));
	const auto newGame = loads.Next();
	CHECK(loads.Accept(newGame));
}

TEST_CASE("LoadSequence: an older result still applies if the newer read never comes back")
{
	sr::LoadSequence loads;
	const auto first = loads.Next();
	(void)loads.Next();  // its worker failed: no result
	CHECK(loads.Accept(first));
}

TEST_CASE("LoadSequence: each result applies once, and numbers never handed out are refused")
{
	sr::LoadSequence loads;
	CHECK_FALSE(loads.Accept(0));
	CHECK_FALSE(loads.Accept(1));
	const auto first = loads.Next();
	CHECK_FALSE(loads.Accept(first + 1));
	CHECK(loads.Accept(first));
	CHECK_FALSE(loads.Accept(first));
	CHECK_FALSE(loads.Accept(0));
}
