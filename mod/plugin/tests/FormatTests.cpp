#define DOCTEST_CONFIG_IMPLEMENT_WITH_MAIN
#include <doctest/doctest.h>

#include <algorithm>
#include <cmath>
#include <iterator>
#include <limits>
#include <span>
#include <string>

#include "Format.h"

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
