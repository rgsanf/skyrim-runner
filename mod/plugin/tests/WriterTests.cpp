#include <doctest/doctest.h>

#include <atomic>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

#include "BoundedQueue.h"
#include "Format.h"
#include "LogFile.h"
#include "SessionWriter.h"
#include "Throttle.h"

using namespace sr;
using namespace std::chrono_literals;

namespace {

std::vector<int> Drain(BoundedQueue<int>& q)
{
	std::vector<int> out;
	q.DrainTo(out);
	return out;
}

// A fresh empty folder under %TEMP%, removed when the test ends.
struct TempDir
{
	std::filesystem::path path;

	TempDir()
	{
		static std::atomic<int> n{ 0 };
		const auto stamp = std::chrono::steady_clock::now().time_since_epoch().count();
		path = std::filesystem::temp_directory_path() /
		       ("SkyrimRunnerTests-" + std::to_string(stamp) + "-" + std::to_string(n++));
		std::filesystem::create_directories(path);
	}
	~TempDir()
	{
		std::error_code ec;
		std::filesystem::remove_all(path, ec);
	}
};

std::string ReadAll(const std::filesystem::path& p)
{
	std::ifstream in(p, std::ios::binary);
	std::ostringstream ss;
	ss << in.rdbuf();
	return ss.str();
}

// Splits on '\n'; the text must end with '\n'.
std::vector<std::string> Lines(const std::string& text)
{
	std::vector<std::string> out;
	std::size_t from = 0;
	for (std::size_t nl; (nl = text.find('\n', from)) != std::string::npos; from = nl + 1)
		out.push_back(text.substr(from, nl - from));
	CHECK(from == text.size());
	return out;
}

struct Logs
{
	std::mutex m;
	std::vector<std::string> lines;

	SessionWriter::LogFn Fn()
	{
		return [this](LogLevel, std::string_view msg) {
			std::lock_guard lock(m);
			lines.emplace_back(msg);
		};
	}
	int Count(std::string_view needle)
	{
		std::lock_guard lock(m);
		int n = 0;
		for (const auto& l : lines)
			n += l.find(needle) != std::string::npos ? 1 : 0;
		return n;
	}
};

constexpr std::int64_t kStart = 1765130531000;  // 2025-12-07 18:02:11 UTC
const std::string kStartLine = R"({"k":"start","t":1765130531000,"v":1,"plugin":"0.1.0"})";

fmt_::PlayerState Walking()
{
	fmt_::PlayerState s;
	s.loaded = true;
	s.worldspace = 60;
	s.x = 19784.f;
	s.y = -8123.f;
	s.z = -2510.f;
	return s;
}

}  // namespace

TEST_CASE("BoundedQueue keeps FIFO order")
{
	BoundedQueue<int> q(4);
	q.Push(1);
	q.Push(2);
	q.Push(3);
	CHECK(q.Size() == 3);
	CHECK(Drain(q) == std::vector<int>{ 1, 2, 3 });
	CHECK(q.Size() == 0);
	CHECK(Drain(q).empty());
	CHECK(q.TakeDropped() == 0);
}

TEST_CASE("BoundedQueue drops the oldest when full and counts the drops")
{
	BoundedQueue<int> q(3);
	for (int i = 1; i <= 5; ++i)
		q.Push(i);
	CHECK(q.Size() == 3);
	CHECK(Drain(q) == std::vector<int>{ 3, 4, 5 });
	CHECK(q.TakeDropped() == 2);
	CHECK(q.TakeDropped() == 0);
}

TEST_CASE("BoundedQueue wraps around after partial drains")
{
	BoundedQueue<int> q(3);
	q.Push(1);
	q.Push(2);
	CHECK(Drain(q) == std::vector<int>{ 1, 2 });
	for (int i = 3; i <= 6; ++i)
		q.Push(i);
	CHECK(Drain(q) == std::vector<int>{ 4, 5, 6 });
	CHECK(q.TakeDropped() == 1);
	q.Push(7);
	CHECK(Drain(q) == std::vector<int>{ 7 });
}

TEST_CASE("BoundedQueue DrainTo appends after what the vector already holds")
{
	BoundedQueue<int> q(2);
	q.Push(9);
	std::vector<int> out{ 1 };
	q.DrainTo(out);
	CHECK(out == std::vector<int>{ 1, 9 });
}

TEST_CASE("BoundedQueue of capacity 0 still holds one entry")
{
	BoundedQueue<int> q(0);
	CHECK(q.Capacity() == 1);
	q.Push(1);
	q.Push(2);
	CHECK(Drain(q) == std::vector<int>{ 2 });
	CHECK(q.TakeDropped() == 1);
}

TEST_CASE("Throttle allows the first call, then once per period, and counts the rest")
{
	Throttle th(60000);
	CHECK(th.Allow(1000));
	CHECK_FALSE(th.Allow(1000));
	CHECK_FALSE(th.Allow(30000));
	CHECK_FALSE(th.Allow(60999));
	CHECK(th.TakeSuppressed() == 3);
	CHECK(th.Allow(61000));
	CHECK(th.TakeSuppressed() == 0);
	CHECK_FALSE(th.Allow(61001));
	CHECK(th.Allow(200000));
	CHECK(th.TakeSuppressed() == 1);
}

TEST_CASE("Throttle re-arms if the clock goes backwards instead of going quiet")
{
	Throttle th(60000);
	CHECK(th.Allow(500000));
	CHECK(th.Allow(1000));
	CHECK_FALSE(th.Allow(2000));
}

TEST_CASE("FileGate: the end is claimed once, never during a write, and nothing is written after it")
{
	FileGate g;
	CHECK_FALSE(g.Ended());
	CHECK(g.BeginWrite());
	CHECK_FALSE(g.BeginWrite());
	CHECK_FALSE(g.TryEnd());  // writer busy: the exit path neither waits nor writes
	g.EndWrite();
	CHECK(g.BeginWrite());
	g.EndWrite();
	CHECK(g.TryEnd());
	CHECK(g.Ended());
	CHECK_FALSE(g.TryEnd());      // exactly one end line
	CHECK_FALSE(g.BeginWrite());  // nothing after it
	g.EndWrite();                 // a stray EndWrite doesn't reopen the gate
	CHECK(g.Ended());
	CHECK_FALSE(g.BeginWrite());
}

TEST_CASE("FormatBatch always empties the batch, so a throw can't get an entry formatted twice")
{
	std::vector<int> batch{ 1, 2, 3 };
	std::string out;
	const auto format = [](int v) {
		if (v == 2)
			throw std::runtime_error("boom");
		return std::to_string(v);
	};
	CHECK_THROWS_AS(FormatBatch(batch, out, format), std::runtime_error);
	REQUIRE(batch.empty());
	CHECK(out == "1\n");  // whole lines only: nothing of the entry that threw
	FormatBatch(batch, out, format);  // the next tick has nothing left over to repeat
	CHECK(out == "1\n");
	batch = { 4, 5 };
	FormatBatch(batch, out, format);
	CHECK(out == "1\n4\n5\n");
	CHECK(batch.empty());
}

// ---- The plugin's log (LogFile.h) ------------------------------------------------------

namespace {

void WriteText(const std::filesystem::path& p, std::string_view text)
{
	std::ofstream out(p, std::ios::binary | std::ios::trunc);
	out << text;
}

// Opens the log, writes one line, and closes it again.
bool LogOneLine(const std::filesystem::path& file, std::string_view line)
{
	auto logger = logfile::Open(file, "LogFileTest");
	if (!logger)
		return false;
	logger->info("{}", line);
	return true;
}

}  // namespace

TEST_CASE("LogFile: the last launch's log is kept as SkyrimRunner.1.log, replacing an older one")
{
	TempDir tmp;
	const auto log = tmp.path / "SkyrimRunner.log";
	const auto previous = tmp.path / "SkyrimRunner.1.log";
	WriteText(previous, "two launches ago\n");
	WriteText(log, "the last launch\n");
	REQUIRE(LogOneLine(log, "this launch"));
	CHECK(ReadAll(previous) == "the last launch\n");
	const auto now = ReadAll(log);
	CHECK(now.find("this launch") != std::string::npos);
	CHECK(now.find("the last launch") == std::string::npos);

	REQUIRE(LogOneLine(log, "the launch after"));  // and again at the next launch
	CHECK(ReadAll(previous).find("this launch") != std::string::npos);
	CHECK(ReadAll(log).find("the launch after") != std::string::npos);
	CHECK(ReadAll(log).find("this launch") == std::string::npos);
}

TEST_CASE("LogFile: with no log yet there's nothing to keep, and the log is created")
{
	TempDir tmp;
	const auto log = tmp.path / "SkyrimRunner.log";
	REQUIRE(LogOneLine(log, "first launch"));
	CHECK_FALSE(std::filesystem::exists(tmp.path / "SkyrimRunner.1.log"));
	CHECK(ReadAll(log).find("first launch") != std::string::npos);
}

TEST_CASE("LogFile: if the old log can't be renamed, it's emptied and reused as before")
{
	TempDir tmp;
	const auto log = tmp.path / "SkyrimRunner.log";
	const auto previous = tmp.path / "SkyrimRunner.1.log";
	std::filesystem::create_directories(previous);  // a folder in the way: the rename fails
	WriteText(log, "the last launch\n");
	REQUIRE(LogOneLine(log, "this launch"));
	CHECK(std::filesystem::is_directory(previous));
	const auto now = ReadAll(log);
	CHECK(now.find("this launch") != std::string::npos);
	CHECK(now.find("the last launch") == std::string::npos);
}

TEST_CASE("SessionWriter: nothing touches the disk before the first tick; then folder, file and start line")
{
	TempDir tmp;
	const auto dir = tmp.path / std::filesystem::path(u8"Dócs 測試") / "sessions";
	Logs logs;
	SessionWriter w(dir, kStart, "0.1.0", logs.Fn());
	CHECK((w.FilePath() == dir / "20251207T180211Z.jsonl"));  // (( )): doctest can't print this path
	CHECK_FALSE(std::filesystem::exists(dir));
	w.Tick(0);
	REQUIRE(std::filesystem::exists(w.FilePath()));
	CHECK(ReadAll(w.FilePath()) == kStartLine + "\n");
	CHECK(logs.Count("session file") == 1);
}

TEST_CASE("SessionWriter: queued samples and events are written in order, one per line")
{
	TempDir tmp;
	Logs logs;
	SessionWriter w(tmp.path / "sessions", kStart, "0.1.0", logs.Fn());
	const auto s = Walking();
	w.PushSample(kStart + 1000, s);  // queued before the file exists: kept
	w.Tick(0);
	w.PushEvent(EventKind::Hit, kStart + 1500);
	w.PushEvent(EventKind::Kill, kStart + 1600);
	w.PushEvent(EventKind::Load, kStart + 1700);
	auto combat = s;
	combat.inCombat = true;
	w.PushSample(kStart + 2000, combat);
	w.Tick(500);
	const std::string want = kStartLine + "\n" +
	                         fmt_::SampleLine(kStart + 1000, s) + "\n" +
	                         fmt_::EventLine("hit", kStart + 1500) + "\n" +
	                         fmt_::EventLine("kill", kStart + 1600) + "\n" +
	                         fmt_::EventLine("load", kStart + 1700) + "\n" +
	                         fmt_::SampleLine(kStart + 2000, combat) + "\n";
	CHECK(ReadAll(w.FilePath()) == want);
	CHECK(logs.Count("fail") == 0);
}

TEST_CASE("SessionWriter: the end line is written once and nothing follows it")
{
	TempDir tmp;
	Logs logs;
	SessionWriter w(tmp.path / "sessions", kStart, "0.1.0", logs.Fn());
	w.Tick(0);
	w.PushSample(kStart + 1000, Walking());
	w.Tick(500);
	CHECK(w.WriteEndNow(kStart + 9000) == EndResult::Written);
	CHECK(w.Ended());
	w.PushSample(kStart + 9500, Walking());
	w.PushEvent(EventKind::Kill, kStart + 9600);
	w.Tick(1000);
	CHECK(w.WriteEndNow(kStart + 9999) == EndResult::AlreadyEnded);
	w.Tick(1500);
	const auto lines = Lines(ReadAll(w.FilePath()));
	REQUIRE(lines.size() == 3);
	CHECK(lines[1] == fmt_::SampleLine(kStart + 1000, Walking()));
	CHECK(lines[2] == fmt_::EventLine("end", kStart + 9000));
}

TEST_CASE("SessionWriter: an end asked for before the file opens is written by the writer, after the start line")
{
	TempDir tmp;
	Logs logs;
	SessionWriter w(tmp.path / "sessions", kStart, "0.1.0", logs.Fn());
	w.PushEvent(EventKind::Kill, kStart + 3000);
	CHECK(w.WriteEndNow(kStart + 4000) == EndResult::Pending);
	CHECK_FALSE(w.Ended());
	CHECK(w.WriteEndNow(kStart + 5000) == EndResult::Pending);  // the first time asked is kept
	w.Tick(0);
	CHECK(w.Ended());
	CHECK(ReadAll(w.FilePath()) == kStartLine + "\n" +
	                                   fmt_::EventLine("kill", kStart + 3000) + "\n" +
	                                   fmt_::EventLine("end", kStart + 4000) + "\n");
}

TEST_CASE("SessionWriter: a failed open is retried and logged once a minute, and queued lines survive")
{
	TempDir tmp;
	Logs logs;
	const auto dir = tmp.path / "sessions";
	{
		std::ofstream block(dir);  // a file where the folder should be
		block << "x";
	}
	SessionWriter w(dir, kStart, "0.1.0", logs.Fn());
	w.PushEvent(EventKind::Kill, kStart + 100);
	w.Tick(0);
	CHECK(logs.Count("cannot open") == 1);
	w.Tick(500);
	w.Tick(59999);
	CHECK(logs.Count("cannot open") == 1);
	w.Tick(60000);  // second attempt, still blocked
	CHECK(logs.Count("cannot open") == 2);
	std::filesystem::remove(dir);
	w.PushEvent(EventKind::Hit, kStart + 200);
	w.Tick(119999);
	CHECK_FALSE(std::filesystem::exists(w.FilePath()));  // no attempt before the minute is up
	w.Tick(120000);
	REQUIRE(std::filesystem::exists(w.FilePath()));
	CHECK(ReadAll(w.FilePath()) == kStartLine + "\n" +
	                                   fmt_::EventLine("kill", kStart + 100) + "\n" +
	                                   fmt_::EventLine("hit", kStart + 200) + "\n");
	CHECK(logs.Count("cannot open") == 2);
}

TEST_CASE("SessionWriter: a kill carries its name, cut on a character boundary")
{
	TempDir tmp;
	Logs logs;
	SessionWriter w(tmp.path / "sessions", kStart, "0.1.0", logs.Fn());
	w.Tick(0);
	std::string longName = "a";
	for (int i = 0; i < 40; ++i)
		longName += "\xC3\xA9";  // é, 2 bytes: 81 in all, so an é crosses byte 64
	w.PushKill(kStart + 5, "Wolf");
	w.PushKill(kStart + 6, "");
	w.PushKill(kStart + 7, longName);
	w.Tick(500);
	const auto lines = Lines(ReadAll(w.FilePath()));
	REQUIRE(lines.size() == 4);
	CHECK(lines[1] == R"({"k":"kill","t":1765130531005,"n":"Wolf"})");
	CHECK(lines[2] == R"({"k":"kill","t":1765130531006})");
	CHECK(lines[3] == fmt_::KillLine(kStart + 7, longName.substr(0, 63)));
}

TEST_CASE("SessionWriter: a full queue drops the oldest named kills first")
{
	TempDir tmp;
	Logs logs;
	SessionWriter w(tmp.path / "sessions", kStart, "0.1.0", logs.Fn(), 3);
	w.Tick(0);
	const char* names[] = { "k1", "k2", "k3", "k4", "k5" };
	for (int i = 0; i < 5; ++i)
		w.PushKill(kStart + i, names[i]);
	w.Tick(1000);
	const auto lines = Lines(ReadAll(w.FilePath()));
	REQUIRE(lines.size() == 4);
	CHECK(lines[1] == fmt_::KillLine(kStart + 2, "k3"));
	CHECK(lines[2] == fmt_::KillLine(kStart + 3, "k4"));
	CHECK(lines[3] == fmt_::KillLine(kStart + 4, "k5"));
	CHECK(logs.Count("dropped 2 ") == 1);
}

TEST_CASE("SessionWriter: overflow drops the oldest entries and logs the count at most once a minute")
{
	TempDir tmp;
	Logs logs;
	SessionWriter w(tmp.path / "sessions", kStart, "0.1.0", logs.Fn(), 3);
	w.Tick(0);
	for (int i = 1; i <= 5; ++i)
		w.PushEvent(EventKind::Hit, kStart + i);
	w.Tick(1000);
	CHECK(logs.Count("dropped 2 ") == 1);
	for (int i = 6; i <= 10; ++i)
		w.PushEvent(EventKind::Hit, kStart + i);
	w.Tick(2000);
	CHECK(logs.Count("dropped") == 1);  // throttled; the 2 new drops wait
	w.Tick(61000);
	CHECK(logs.Count("dropped") == 2);
	CHECK(logs.Count("dropped 2 ") == 2);
	w.Tick(200000);
	CHECK(logs.Count("dropped") == 2);  // nothing new to report
	const auto lines = Lines(ReadAll(w.FilePath()));
	REQUIRE(lines.size() == 7);
	CHECK(lines[1] == fmt_::EventLine("hit", kStart + 3));
	CHECK(lines[3] == fmt_::EventLine("hit", kStart + 5));
	CHECK(lines[4] == fmt_::EventLine("hit", kStart + 8));
	CHECK(lines[6] == fmt_::EventLine("hit", kStart + 10));
}

TEST_CASE("SessionWriter: exceptions caught on the game thread are counted and reported at most once a minute")
{
	TempDir tmp;
	Logs logs;
	SessionWriter w(tmp.path / "sessions", kStart, "0.1.0", logs.Fn());
	w.Tick(0);
	CHECK(logs.Count("game thread") == 0);
	for (int i = 0; i < 3; ++i)
		w.NoteGameThreadException();
	w.Tick(1000);
	CHECK(logs.Count("3 exceptions caught on the game thread") == 1);
	w.NoteGameThreadException();
	w.NoteGameThreadException();
	w.Tick(2000);
	CHECK(logs.Count("game thread") == 1);  // throttled; the 2 new ones wait
	w.Tick(61000);
	CHECK(logs.Count("2 exceptions caught on the game thread") == 1);
	w.Tick(200000);
	CHECK(logs.Count("game thread") == 2);  // nothing new to report
}

TEST_CASE("SessionWriter: the sinks' event counts are logged at most once a minute, and only when not 0")
{
	TempDir tmp;
	Logs logs;
	SessionWriter w(tmp.path / "sessions", kStart, "0.1.0", logs.Fn());
	w.Tick(0);
	CHECK(logs.Count("events:") == 0);
	auto count = [&](EventCount kind, int n) {
		for (int i = 0; i < n; ++i)
			w.CountEvent(kind);
	};
	count(EventCount::HitSeen, 14);
	count(EventCount::HitByPlayer, 9);
	count(EventCount::HitRecorded, 9);
	count(EventCount::DeathDying, 2);
	count(EventCount::DeathDead, 2);
	count(EventCount::KillRecorded, 2);
	w.Tick(1000);
	CHECK(logs.Count("events: hit seen 14, by player 9, recorded 9; death dying 2, dead 2, kills 2") == 1);
	count(EventCount::HitSeen, 1);
	w.Tick(2000);
	CHECK(logs.Count("events:") == 1);  // throttled: the new count waits
	count(EventCount::DeathDead, 1);
	w.Tick(61000);
	CHECK(logs.Count("events: hit seen 1, by player 0, recorded 0; death dying 0, dead 1, kills 0") == 1);
	w.Tick(200000);
	CHECK(logs.Count("events:") == 2);  // nothing new: no line
}

TEST_CASE("SessionWriter: the writer thread writes within a second and stops after the end line")
{
	TempDir tmp;
	Logs logs;
	std::filesystem::path file;
	{
		SessionWriter w(tmp.path / "sessions", kStart, "0.1.0", logs.Fn());
		file = w.FilePath();
		REQUIRE(w.StartThread());
		w.PushEvent(EventKind::Load, kStart + 1);
		const std::string want = kStartLine + "\n" + fmt_::EventLine("load", kStart + 1) + "\n";
		bool seen = false;
		for (int i = 0; i < 50 && !seen; ++i) {
			std::this_thread::sleep_for(100ms);
			seen = std::filesystem::exists(file) && ReadAll(file) == want;
		}
		CHECK(seen);
		const auto r = w.WriteEndNow(kStart + 2);
		CHECK((r == EndResult::Written || r == EndResult::Pending));
		for (int i = 0; i < 50 && !w.Ended(); ++i)
			std::this_thread::sleep_for(100ms);
		CHECK(w.Ended());
	}  // the destructor stops and joins the thread (tests only; the plugin never destroys it)
	const auto lines = Lines(ReadAll(file));
	REQUIRE(lines.size() == 3);
	CHECK(lines[2] == fmt_::EventLine("end", kStart + 2));
}
