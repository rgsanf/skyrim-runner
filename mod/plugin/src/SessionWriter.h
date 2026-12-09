#pragma once
// The session file writer (formats section 1). Pure, CommonLib-free (std + Win32 in
// the .cpp), so the unit tests drive it against real files.
//
// Threads:
// - The game thread and event sinks call PushSample/PushEvent/PushKill: a short
//   critical section that copies one small struct (a kill's name in a fixed buffer)
//   into a preallocated ring. No formatting, no I/O, no allocation. The sinks'
//   CountEvent is one relaxed atomic add.
// - The writer thread calls Tick every 500 ms: it opens the file, formats, appends
//   and hands the bytes to Windows (WriteFile, no user-mode buffer), so every line
//   is out of the game process within a second.
// - An exit path calls WriteEndNow: atomics, a stack buffer and one WriteFile. It
//   never waits, never takes a lock and never allocates.
#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <limits>
#include <mutex>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

#include "BoundedQueue.h"
#include "EventStats.h"
#include "Format.h"
#include "Throttle.h"

namespace sr {

enum class EventKind : std::uint8_t { Kill, Hit, Load };
enum class LogLevel : std::uint8_t { Info, Warn };

enum class EndResult : std::uint8_t
{
	Written,       // this call wrote the end line
	WriteFailed,   // this call claimed the end but WriteFile failed
	Pending,       // the writer is mid-write or the file isn't open yet: the writer writes it
	AlreadyEnded,  // an earlier call wrote it
};

// Unix epoch milliseconds from the system clock (the `t` of every line).
std::int64_t UnixNowMs() noexcept;
// Milliseconds from a monotonic clock, for retry and log timing.
std::int64_t SteadyNowMs() noexcept;

// Who may write to the session file. The writer takes it around each write; an exit
// path takes it for good to write the end line. So the end line is written exactly
// once, never in the middle of another write, and nothing is written after it.
class FileGate
{
public:
	bool BeginWrite() noexcept;  // idle -> busy
	void EndWrite() noexcept;    // busy -> idle
	bool TryEnd() noexcept;      // idle -> ended
	[[nodiscard]] bool Ended() const noexcept;

private:
	enum : int { kIdle, kBusy, kEnded };
	std::atomic<int> _state{ kIdle };
};

// Appends format(entry) and a newline to out for each entry, oldest first, and
// leaves batch empty on every path, a throw included, so no entry is ever formatted
// twice. Each line goes in whole or not at all.
template <class T, class Format>
void FormatBatch(std::vector<T>& batch, std::string& out, Format&& format)
{
	struct ClearOnExit
	{
		std::vector<T>& v;
		~ClearOnExit() { v.clear(); }
	} clear{ batch };
	for (const auto& e : batch) {
		std::string line = format(e);
		line.push_back('\n');
		out += line;  // strong guarantee: out is unchanged if this throws
	}
}

class SessionWriter
{
public:
	using LogFn = std::function<void(LogLevel, std::string_view)>;

	static constexpr std::size_t kCapacity = 10000;  // ~2.7 h of samples
	static constexpr std::int64_t kRetryMs = 60000;  // open retry and log throttle period

	// Touches nothing on disk: the first Tick creates the folder and the file.
	SessionWriter(std::filesystem::path sessionsDir, std::int64_t startUtcMs, std::string pluginVersion,
		LogFn log, std::size_t capacity = kCapacity);
	// Tests only. The plugin never destroys its writer: no join can happen at exit.
	~SessionWriter();

	SessionWriter(const SessionWriter&) = delete;
	SessionWriter& operator=(const SessionWriter&) = delete;

	// Any thread. Never throws.
	void PushSample(std::int64_t tMs, const fmt_::PlayerState& s) noexcept;
	void PushEvent(EventKind k, std::int64_t tMs) noexcept;
	// A kill with the victim's name (empty: unnamed). Keeps at most kKillNameMax
	// bytes, cut on a UTF-8 character boundary; the writer cleans and escapes it.
	void PushKill(std::int64_t tMs, std::string_view name) noexcept;

	// Game thread (the sample task and the event sinks): counts an exception they
	// caught. They may not log or touch a file there, so the writer reports the count
	// at most once a minute. Never throws, never blocks.
	void NoteGameThreadException() noexcept { _gameThreadExceptions.fetch_add(1, std::memory_order_relaxed); }

	// The hit and death sinks: counts one thing they saw (EventStats.h). Lock-free;
	// the writer logs the counts at most once a minute, only when they aren't all 0.
	void CountEvent(EventCount kind) noexcept { _eventCounts.Add(kind); }

	// One round of the writer's work. Only the writer thread calls it (tests call it
	// directly). steadyMs times the open retry and the log throttles.
	void Tick(std::int64_t steadyMs) noexcept;

	// Exit path, any thread: writes the end line now if the file is idle; otherwise
	// leaves it to the writer (see EndResult). The first time asked is the one written.
	EndResult WriteEndNow(std::int64_t tMs) noexcept;

	// Starts the writer thread (Tick every 500 ms until the end line is written).
	bool StartThread() noexcept;

	[[nodiscard]] const std::filesystem::path& FilePath() const noexcept { return _path; }
	[[nodiscard]] bool Ended() const noexcept { return _gate.Ended(); }

private:
	struct Entry
	{
		std::int64_t t{};
		bool isSample{};
		EventKind event{};
		std::uint8_t nameLen{};  // a kill's name: the first nameLen bytes of name
		fmt_::PlayerState state{};
		std::array<char, fmt_::kKillNameMax> name{};
	};

	static constexpr std::int64_t kNoEnd = (std::numeric_limits<std::int64_t>::min)();  // ( ): windows.h min macro

	void Push(const Entry& e) noexcept;
	void TryOpen(std::int64_t now);
	void WriteOut(std::int64_t now);
	void ReportDrops(std::int64_t now, std::uint64_t dropped);
	void ReportGameThreadExceptions(std::int64_t now);
	void ReportEventCounts(std::int64_t now);
	void ReportTickError(std::int64_t now, const char* what) noexcept;
	void Log(LogLevel level, std::string_view msg) noexcept;
	void Run(std::stop_token stop) noexcept;

	const std::filesystem::path _dir;
	const std::filesystem::path _path;
	const std::int64_t _startMs;
	const std::string _version;
	const LogFn _log;

	// Shared with the game thread: guarded by _mutex.
	std::mutex _mutex;
	BoundedQueue<Entry> _queue;
	std::atomic<std::uint64_t> _gameThreadExceptions{ 0 };  // lock-free, see NoteGameThreadException
	EventCounters _eventCounts;                              // lock-free, see CountEvent

	// Shared with the exit path: atomics only.
	FileGate _gate;
	std::atomic<void*> _file{ nullptr };  // the HANDLE, published once the start line is written
	std::atomic<bool> _midLine{ false };  // the file ends inside a line (a failed partial write)
	std::atomic<std::int64_t> _endT{ kNoEnd };

	// Writer thread only.
	void* _handle{ nullptr };  // the HANDLE from the moment it opens; never closed while running
	std::vector<Entry> _batch;
	std::string _out;  // formatted bytes not yet accepted by WriteFile
	bool _openTried{ false };
	std::int64_t _lastOpenTry{ 0 };
	bool _writeFailing{ false };
	std::uint64_t _dropped{ 0 };
	std::uint64_t _gameExceptionsUnreported{ 0 };
	EventCounts _eventCountsUnreported{};
	Throttle _openLog{ kRetryMs };
	Throttle _writeLog{ kRetryMs };
	Throttle _gameExceptionLog{ kRetryMs };
	Throttle _tickErrorLog{ kRetryMs };
	Throttle _dropLog{ kRetryMs };
	Throttle _eventCountLog{ kRetryMs };

	std::jthread _thread;  // the destructor (tests only) stops and joins it before closing the file
};

}  // namespace sr
