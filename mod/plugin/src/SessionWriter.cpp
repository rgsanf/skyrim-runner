#include "SessionWriter.h"

#ifndef WIN32_LEAN_AND_MEAN
#	define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#	define NOMINMAX
#endif
#include <Windows.h>

#include <algorithm>
#include <chrono>
#include <cstring>
#include <exception>
#include <format>
#include <span>
#include <system_error>

namespace sr {

namespace {

std::string_view EventName(EventKind k) noexcept
{
	switch (k) {
	case EventKind::Kill: return "kill";
	case EventKind::Hit: return "hit";
	case EventKind::Load: return "load";
	}
	return "load";
}

// Paths go to the log as UTF-8: the ANSI conversion of path::string() throws on
// characters the code page lacks.
std::string Utf8(const std::filesystem::path& p)
{
	const auto u8 = p.u8string();
	return { u8.begin(), u8.end() };
}

}  // namespace

std::int64_t UnixNowMs() noexcept
{
	using namespace std::chrono;
	return duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
}

std::int64_t SteadyNowMs() noexcept
{
	using namespace std::chrono;
	return duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
}

bool FileGate::BeginWrite() noexcept
{
	int s = kIdle;
	return _state.compare_exchange_strong(s, kBusy);
}

void FileGate::EndWrite() noexcept
{
	int s = kBusy;
	_state.compare_exchange_strong(s, kIdle);
}

bool FileGate::TryEnd() noexcept
{
	int s = kIdle;
	return _state.compare_exchange_strong(s, kEnded);
}

bool FileGate::Ended() const noexcept
{
	return _state.load() == kEnded;
}

SessionWriter::SessionWriter(std::filesystem::path sessionsDir, std::int64_t startUtcMs, std::string pluginVersion,
	LogFn log, std::size_t capacity) :
	_dir(std::move(sessionsDir)),
	_path(_dir / fmt_::SessionFileName(startUtcMs)),
	_startMs(startUtcMs),
	_version(std::move(pluginVersion)),
	_log(std::move(log)),
	_queue(capacity)
{
	_batch.reserve(_queue.Capacity());  // so draining under the lock never allocates
}

SessionWriter::~SessionWriter()
{
	if (_thread.joinable()) {
		_thread.request_stop();
		_thread.join();
	}
	_file.store(nullptr);
	if (_handle)
		::CloseHandle(static_cast<HANDLE>(_handle));
}

void SessionWriter::PushSample(std::int64_t tMs, const fmt_::PlayerState& s) noexcept
{
	Push(Entry{ .t = tMs, .isSample = true, .state = s });
}

void SessionWriter::PushEvent(EventKind k, std::int64_t tMs) noexcept
{
	Push(Entry{ .t = tMs, .event = k });
}

void SessionWriter::PushKill(std::int64_t tMs, std::string_view name) noexcept
{
	Entry e{ .t = tMs, .event = EventKind::Kill };
	const std::size_t n = fmt_::Utf8Cut(name, e.name.size());
	if (n > 0)
		std::memcpy(e.name.data(), name.data(), n);
	e.nameLen = static_cast<std::uint8_t>(n);
	Push(e);
}

void SessionWriter::Push(const Entry& e) noexcept
{
	try {
		std::lock_guard lock(_mutex);
		_queue.Push(e);
	} catch (...) {
		NoteGameThreadException();  // the callers are the game thread and the sinks: no logging here
	}
}

void SessionWriter::Tick(std::int64_t now) noexcept
{
	try {
		if (_gate.Ended())
			return;
		if (!_handle)
			TryOpen(now);

		// While a write is failing, entries wait in the bounded queue instead of
		// piling up here; the queue drops the oldest.
		const bool take = _handle && !_writeFailing;
		std::uint64_t dropped = 0;
		{
			std::lock_guard lock(_mutex);
			if (take)
				_queue.DrainTo(_batch);
			dropped = _queue.TakeDropped();
		}
		FormatBatch(_batch, _out, [](const Entry& e) {
			if (e.isSample)
				return fmt_::SampleLine(e.t, e.state);
			if (e.event == EventKind::Kill)
				return fmt_::KillLine(e.t, std::string_view(e.name.data(), e.nameLen));
			return fmt_::EventLine(EventName(e.event), e.t);
		});

		if (_handle && !_out.empty())
			WriteOut(now);

		// An exit path found the file busy (or not open yet) and left the end to us.
		if (const auto t = _endT.load(); t != kNoEnd && WriteEndNow(t) == EndResult::Written)
			Log(LogLevel::Info, "end line written by the writer thread (handed over by the exit path)");

		ReportDrops(now, dropped);
		ReportGameThreadExceptions(now);
		ReportEventCounts(now);
	} catch (const std::exception& e) {
		_batch.clear();  // never carry entries into the next tick: they'd be written twice
		ReportTickError(now, e.what());
	} catch (...) {
		_batch.clear();
		ReportTickError(now, "unknown exception");
	}
}

void SessionWriter::TryOpen(std::int64_t now)
{
	if (_openTried && now >= _lastOpenTry && now - _lastOpenTry < kRetryMs)
		return;
	_openTried = true;
	_lastOpenTry = now;

	std::error_code ec;
	std::filesystem::create_directories(_dir, ec);  // a failure shows up as CreateFileW's error
	// FILE_APPEND_DATA without FILE_WRITE_DATA: every write lands at the end of the
	// file. Shared for read, write and delete so the helper can read (and later
	// delete) it while the game runs.
	const HANDLE h = ::CreateFileW(_path.c_str(), FILE_APPEND_DATA,
		FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_ALWAYS,
		FILE_ATTRIBUTE_NORMAL, nullptr);
	if (h == INVALID_HANDLE_VALUE) {
		const DWORD err = ::GetLastError();
		if (_openLog.Allow(now))
			Log(LogLevel::Warn, std::format("cannot open session file {} (Windows error {}); retrying once a minute",
									Utf8(_path), err));
		return;
	}
	_out.insert(0, fmt_::StartLine(_startMs, _version) + "\n");  // nothing was written before
	_handle = h;  // _file (what the exit path sees) follows once the start line is out
	Log(LogLevel::Info, std::format("session file {}", Utf8(_path)));
}

void SessionWriter::WriteOut(std::int64_t now)
{
	if (!_gate.BeginWrite())
		return;  // the end line is written; nothing may follow it
	const auto want = static_cast<DWORD>(std::min<std::size_t>(_out.size(), 1u << 30));
	DWORD wrote = 0;
	const BOOL ok = ::WriteFile(static_cast<HANDLE>(_handle), _out.data(), want, &wrote, nullptr);
	const DWORD err = ok ? 0 : ::GetLastError();
	wrote = std::min(wrote, want);
	if (wrote > 0)
		_midLine.store(_out[wrote - 1] != '\n');  // before EndWrite, so the exit path sees it
	_gate.EndWrite();
	_out.erase(0, wrote);

	const bool wasFailing = _writeFailing;
	_writeFailing = !_out.empty();
	if (!_writeFailing) {
		// Everything so far is out, the start line included: from now on an exit
		// path may write the end line itself, and the start line stays first.
		if (!_file.load())
			_file.store(_handle);
		if (wasFailing)
			Log(LogLevel::Info, "session file writes recovered");
		return;
	}
	if (_writeLog.Allow(now))
		Log(LogLevel::Warn,
			std::format("cannot write the session file (Windows error {}, {} bytes waiting); retrying, "
						"{} more failures since the last report",
				err, _out.size(), _writeLog.TakeSuppressed()));
}

void SessionWriter::ReportDrops(std::int64_t now, std::uint64_t dropped)
{
	_dropped += dropped;
	if (_dropped == 0 || !_dropLog.Allow(now))
		return;
	Log(LogLevel::Warn, std::format("dropped {} queued entries (the queue holds {}; the session file is not "
									"open or not keeping up)",
							_dropped, _queue.Capacity()));
	_dropped = 0;
}

void SessionWriter::ReportGameThreadExceptions(std::int64_t now)
{
	_gameExceptionsUnreported += _gameThreadExceptions.exchange(0, std::memory_order_relaxed);
	if (_gameExceptionsUnreported == 0 || !_gameExceptionLog.Allow(now))
		return;
	Log(LogLevel::Warn, std::format("{} exceptions caught on the game thread (sample task or event sinks) since "
									"the last report; those samples or events were skipped",
							_gameExceptionsUnreported));
	_gameExceptionsUnreported = 0;
}

// The counts since the last line, so each line holds that minute's (or longer) deltas.
void SessionWriter::ReportEventCounts(std::int64_t now)
{
	_eventCountsUnreported += _eventCounts.Take();
	if (!_eventCountsUnreported.Any() || !_eventCountLog.Allow(now))
		return;
	Log(LogLevel::Info, EventCountsLine(_eventCountsUnreported));
	_eventCountsUnreported = {};
}

void SessionWriter::ReportTickError(std::int64_t now, const char* what) noexcept
{
	try {
		if (_tickErrorLog.Allow(now))
			Log(LogLevel::Warn, std::format("session writer: unexpected error in a tick: {} ({} more since the last "
											"report); trying again next tick",
									what ? what : "?", _tickErrorLog.TakeSuppressed()));
	} catch (...) {
	}
}

EndResult SessionWriter::WriteEndNow(std::int64_t tMs) noexcept
{
	std::int64_t none = kNoEnd;
	_endT.compare_exchange_strong(none, tMs);  // the first time asked is the one written

	if (_gate.Ended())
		return EndResult::AlreadyEnded;
	void* const file = _file.load();
	if (!file)
		return EndResult::Pending;  // the writer writes it once the file opens
	if (!_gate.TryEnd())
		return _gate.Ended() ? EndResult::AlreadyEnded : EndResult::Pending;  // busy: the writer finishes, then ends

	// From here on nobody else writes. Stack buffer, one WriteFile: no lock, no heap.
	char buf[48];
	std::size_t n = 0;
	if (_midLine.load())
		buf[n++] = '\n';  // close a cut-off line so the end line parses on its own
	const std::size_t line = fmt_::EndLineInto(std::span<char>(buf + n, sizeof buf - n), _endT.load());
	if (line == 0)
		return EndResult::WriteFailed;
	n += line;
	DWORD wrote = 0;
	const BOOL ok = ::WriteFile(static_cast<HANDLE>(file), buf, static_cast<DWORD>(n), &wrote, nullptr);
	return ok && wrote == n ? EndResult::Written : EndResult::WriteFailed;
}

bool SessionWriter::StartThread() noexcept
{
	try {
		if (!_thread.joinable())
			_thread = std::jthread([this](std::stop_token stop) { Run(stop); });
		return true;
	} catch (...) {
		return false;
	}
}

void SessionWriter::Run(std::stop_token stop) noexcept
{
	using namespace std::chrono_literals;
	while (!stop.stop_requested() && !_gate.Ended()) {
		Tick(SteadyNowMs());
		if (_gate.Ended())
			break;
		std::this_thread::sleep_for(500ms);
	}
}

void SessionWriter::Log(LogLevel level, std::string_view msg) noexcept
{
	try {
		if (_log)
			_log(level, msg);
	} catch (...) {
	}
}

}  // namespace sr
