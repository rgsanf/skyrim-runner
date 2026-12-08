// Task 4's pure parts: the helper's command line and which status messages show.
#include <doctest/doctest.h>

#ifndef WIN32_LEAN_AND_MEAN
#	define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#	define NOMINMAX
#endif
#include <Windows.h>
#include <shellapi.h>

#include <optional>
#include <string>
#include <string_view>

#include "Format.h"
#include "Status.h"

using fmt_::HelperCommandLine;
using sr::StatusHold;
using sr::StatusTracker;

namespace {
using Text = std::optional<std::string>;
constexpr std::wstring_view kExe =
	LR"(X:\Program Files (x86)\Steam\steamapps\common\SkyrimVR\Data\SKSE\Plugins\SkyrimRunner\SkyrimRunnerHelper.exe)";
}  // namespace

// ---- HelperCommandLine ----------------------------------------------------------

// The expected lines sit outside CHECK: MSVC's traditional preprocessor mis-reads
// raw strings that hold quotes inside macro arguments.

TEST_CASE("HelperCommandLine quotes the exe and the tracker folder, spaces and all")
{
	const std::wstring dir = LR"(C:\Users\Player\OneDrive\Documents\My Games\Skyrim VR\SKSE\SkyrimRunner)";
	const std::wstring want =
		LR"("X:\Program Files (x86)\Steam\steamapps\common\SkyrimVR\Data\SKSE\Plugins\SkyrimRunner\SkyrimRunnerHelper.exe" --dir "C:\Users\Player\OneDrive\Documents\My Games\Skyrim VR\SKSE\SkyrimRunner")";
	CHECK(HelperCommandLine(kExe, dir) == want);
}

TEST_CASE("HelperCommandLine: backslashes stay single unless a quote follows them")
{
	struct Case
	{
		std::wstring_view dir, want;
	};
	const Case cases[] = {
		{ LR"(C:\a b\c)", LR"("h.exe" --dir "C:\a b\c")" },
		{ LR"(\\server\share\My Games)", LR"("h.exe" --dir "\\server\share\My Games")" },
		// Before the closing quote, or before a literal quote, a run of backslashes doubles.
		{ LR"(C:\a b\)", LR"("h.exe" --dir "C:\a b\\")" },
		{ LR"(C:\a b\\)", LR"("h.exe" --dir "C:\a b\\\\")" },
		{ LR"(a"b)", LR"("h.exe" --dir "a\"b")" },
		{ LR"(a\"b)", LR"("h.exe" --dir "a\\\"b")" },
		{ L"", LR"("h.exe" --dir "")" },
	};
	for (const auto& c : cases)
		CHECK(HelperCommandLine(L"h.exe", c.dir) == c.want);
}

TEST_CASE("HelperCommandLine gives back the exact folder through CommandLineToArgvW")
{
	const std::wstring_view dirs[] = {
		LR"(C:\Users\Player\OneDrive\Documents\My Games\Skyrim VR\SKSE\SkyrimRunner)",
		LR"(D:\Gämes\測試 フォルダ\SkyrimRunner)",
		LR"(C:\a b\)",
		LR"(C:\a b\\)",
		LR"(\\server\share\My Games)",
		L"C:\\tab\there",
		LR"(odd "quoted" \"name\" \)",
		L"",
	};
	for (const auto dir : dirs) {
		const std::wstring line = HelperCommandLine(kExe, dir);
		int argc = 0;
		LPWSTR* const argv = CommandLineToArgvW(line.c_str(), &argc);
		REQUIRE(argv != nullptr);
		CHECK(argc == 3);
		if (argc == 3) {
			CHECK(std::wstring_view(argv[0]) == kExe);
			CHECK(std::wstring_view(argv[1]) == L"--dir");
			CHECK(std::wstring_view(argv[2]) == dir);
		}
		LocalFree(argv);
	}
}

// ---- StatusTracker::Next (a poll that parsed) ---------------------------------------

TEST_CASE("StatusTracker: the first call gives nullopt, its seq is the baseline")
{
	StatusTracker t;
	CHECK(t.Next(12, "Skyrim Runner: run saved, 3.10 mi") == Text{});
	CHECK(t.LastSeq() == std::optional<std::int64_t>(12));
}

TEST_CASE("StatusTracker: a higher seq gives its text")
{
	StatusTracker t;
	(void)t.Next(12, "old");
	CHECK(t.Next(13, "Skyrim Runner: treadmill connected") == Text("Skyrim Runner: treadmill connected"));
	CHECK(t.Next(20, "Skyrim Runner: run started") == Text("Skyrim Runner: run started"));  // seq may skip
	CHECK(t.LastSeq() == std::optional<std::int64_t>(20));
}

TEST_CASE("StatusTracker: the same or a lower seq gives nullopt, so no message shows twice")
{
	StatusTracker t;
	(void)t.Next(12, "old");
	CHECK(t.Next(12, "old") == Text{});
	CHECK(t.Next(11, "older") == Text{});
	CHECK(t.Next(13, "new") == Text("new"));
	CHECK(t.Next(13, "new") == Text{});
	CHECK(t.Next(12, "old") == Text{});
	CHECK(t.LastSeq() == std::optional<std::int64_t>(13));
}

// ---- StatusTracker::NoStatus (no status.json, or one that didn't parse) ---------------

TEST_CASE("StatusTracker: no status.json at the first poll is baseline 0, so the helper's first message shows")
{
	StatusTracker t;
	CHECK_FALSE(t.LastSeq().has_value());
	t.NoStatus();
	CHECK(t.LastSeq() == std::optional<std::int64_t>(0));
	CHECK(t.Next(1, "Skyrim Runner: treadmill connected") == Text("Skyrim Runner: treadmill connected"));
	CHECK(t.Next(1, "Skyrim Runner: treadmill connected") == Text{});
}

TEST_CASE("StatusTracker: several empty polls before the helper's first message keep baseline 0")
{
	StatusTracker t;
	t.NoStatus();
	t.NoStatus();
	t.NoStatus();
	CHECK(t.Next(1, "a") == Text("a"));
}

TEST_CASE("StatusTracker: with baseline 0, seq 0 doesn't show (the helper counts from 1)")
{
	StatusTracker t;
	t.NoStatus();
	CHECK(t.Next(0, "x") == Text{});
}

TEST_CASE("StatusTracker: a missing or bad file after the first poll changes nothing")
{
	StatusTracker t;
	(void)t.Next(12, "old");
	t.NoStatus();
	CHECK(t.LastSeq() == std::optional<std::int64_t>(12));
	CHECK(t.Next(12, "old") == Text{});  // read again after the bad poll: not repeated
	CHECK(t.Next(13, "new") == Text("new"));
	t.NoStatus();
	CHECK(t.Next(13, "new") == Text{});
}

// ---- StatusHold (a new message waits for a loaded game, newest only) -------------------

TEST_CASE("StatusHold: with a game loaded a new message shows at once, nothing held")
{
	StatusHold h;
	const auto step = h.Next(Text("Skyrim Runner: run started"), true);
	CHECK(step.show == Text("Skyrim Runner: run started"));
	CHECK(step.holding == Text{});
	CHECK(step.replaced == Text{});
	CHECK(h.Held() == Text{});
}

TEST_CASE("StatusHold: before a game loads a message is held, then shows once when one loads")
{
	StatusHold h;
	auto step = h.Next(Text("Skyrim Runner: treadmill connected"), false);
	CHECK(step.holding == Text("Skyrim Runner: treadmill connected"));
	CHECK(step.show == Text{});
	CHECK(step.replaced == Text{});
	CHECK(h.Held() == Text("Skyrim Runner: treadmill connected"));

	step = h.Next(std::nullopt, false);  // still loading: nothing new to log
	CHECK(step.holding == Text{});
	CHECK(step.show == Text{});
	CHECK(step.replaced == Text{});

	step = h.Next(std::nullopt, true);
	CHECK(step.show == Text("Skyrim Runner: treadmill connected"));
	CHECK(step.holding == Text{});
	CHECK(h.Held() == Text{});
	CHECK(h.Next(std::nullopt, true).show == Text{});  // shown once
}

TEST_CASE("StatusHold: a newer message replaces the held one, which is reported")
{
	StatusHold h;
	(void)h.Next(Text("a"), false);
	auto step = h.Next(Text("b"), false);
	CHECK(step.replaced == Text("a"));
	CHECK(step.holding == Text("b"));
	CHECK(step.show == Text{});
	step = h.Next(Text("c"), false);
	CHECK(step.replaced == Text("b"));
	CHECK(step.holding == Text("c"));
	step = h.Next(std::nullopt, true);
	CHECK(step.show == Text("c"));
	CHECK(step.replaced == Text{});
}

TEST_CASE("StatusHold: a message that arrives as the game loads replaces the held one and shows")
{
	StatusHold h;
	(void)h.Next(Text("a"), false);
	const auto step = h.Next(Text("b"), true);
	CHECK(step.replaced == Text("a"));
	CHECK(step.holding == Text{});
	CHECK(step.show == Text("b"));
	CHECK(h.Held() == Text{});
}

TEST_CASE("StatusHold: no message, nothing to do")
{
	StatusHold h;
	for (const bool loaded : { false, true }) {
		const auto step = h.Next(std::nullopt, loaded);
		CHECK(step.show == Text{});
		CHECK(step.holding == Text{});
		CHECK(step.replaced == Text{});
	}
}

// ---- StatusTracker::Poll (the file's bytes, through ParseStatus) ----------------------

TEST_CASE("StatusTracker::Poll: the file at game start is the baseline, later rises show")
{
	StatusTracker t;
	CHECK(t.Poll(R"({"v": 1, "seq": 57, "text": "Skyrim Runner: run saved, 3.10 mi"})") == Text{});
	CHECK(t.Poll(R"({"v": 1, "seq": 57, "text": "Skyrim Runner: run saved, 3.10 mi"})") == Text{});
	CHECK(t.Poll(R"({"v": 1, "seq": 58, "text": "Skyrim Runner: treadmill connected"})") ==
		Text("Skyrim Runner: treadmill connected"));
}

TEST_CASE("StatusTracker::Poll: no file at game start, then the helper's first message shows")
{
	StatusTracker t;
	CHECK(t.Poll(std::nullopt) == Text{});
	CHECK(t.Poll(std::nullopt) == Text{});
	CHECK(t.Poll(R"({"v": 1, "seq": 1, "text": "Skyrim Runner: treadmill connected"})") ==
		Text("Skyrim Runner: treadmill connected"));
}

TEST_CASE("StatusTracker::Poll: an unparsable file at game start counts as no file (baseline 0)")
{
	for (const std::string_view bad : { "", "not json", R"({"v":1,"seq":57,"text":"x","extra":1})", R"({"v":1,"seq":5)" }) {
		StatusTracker t;
		CHECK(t.Poll(bad) == Text{});
		CHECK(t.Poll(R"({"v":1,"seq":1,"text":"first"})") == Text("first"));
	}
}

TEST_CASE("StatusTracker::Poll: bad or missing files later are skipped and never repeat a message")
{
	StatusTracker t;
	(void)t.Poll(R"({"v":1,"seq":4,"text":"a"})");
	CHECK(t.Poll(R"({"v":1,"seq":5,"text":"b"})") == Text("b"));
	CHECK(t.Poll(R"({"v":1,"seq":6,"te)") == Text{});
	CHECK(t.Poll(std::nullopt) == Text{});
	CHECK(t.Poll(R"({"v":1,"seq":5,"text":"b"})") == Text{});
	CHECK(t.Poll(R"({"v":1,"seq":6,"text":"c"})") == Text("c"));
}
