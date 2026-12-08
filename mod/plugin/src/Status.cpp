#include "Status.h"

#include "Helper.h"
#include "Sampler.h"
#include "SessionWriter.h"

#ifndef WIN32_LEAN_AND_MEAN
#	define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#	define NOMINMAX
#endif
#include <Windows.h>

#include <chrono>
#include <exception>

namespace sr {

namespace {

constexpr DWORD kMaxStatusBytes = 4096;  // the helper writes about 100

enum class FileState { Missing, Unreadable, Read };

struct StatusFile
{
	FileState state{};
	std::string bytes;
};

// Poller thread. The file is open only for one read of about 100 bytes, sharing
// read, write and delete. The helper's os.replace still fails while it's open
// (MoveFileExW, measured), and the helper retries that 10 times, 100 ms apart
// (status.py). Missing is "not found" only; any other open or read failure (a lock,
// a file being replaced) is Unreadable.
StatusFile ReadStatusFile(const std::filesystem::path& path)
{
	const HANDLE file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
		nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
	if (file == INVALID_HANDLE_VALUE) {
		const DWORD error = GetLastError();
		const bool missing = error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND;
		return { missing ? FileState::Missing : FileState::Unreadable, {} };
	}
	struct Close
	{
		HANDLE h;
		~Close() { CloseHandle(h); }
	} close{ file };

	std::string bytes(kMaxStatusBytes + 1, '\0');
	DWORD total = 0;
	while (total < bytes.size()) {
		DWORD got = 0;
		if (!ReadFile(file, bytes.data() + total, static_cast<DWORD>(bytes.size()) - total, &got, nullptr))
			return { FileState::Unreadable, {} };
		if (got == 0)
			break;
		total += got;
	}
	if (total > kMaxStatusBytes)
		total = 0;  // too big to be the helper's: empty, so it doesn't parse
	bytes.resize(total);
	return { FileState::Read, std::move(bytes) };
}

}  // namespace

StatusPoller::StatusPoller(const std::filesystem::path& trackerDir, HelperLauncher& launcher) :
	_file(trackerDir / L"status.json"),
	_launcher(launcher)
{}

bool StatusPoller::Start() noexcept
{
	try {
		_thread = std::jthread([this](std::stop_token stop) { Run(stop); });
		return true;
	} catch (...) {
		return false;
	}
}

void StatusPoller::Run(std::stop_token stop) noexcept
{
	using Clock = std::chrono::steady_clock;
	using namespace std::chrono_literals;
	constexpr auto kPeriod = 2s;
	constexpr int kPollsPerHelperCheck = 30;  // 60 s

	Poll();  // the baseline, read before a helper started below can write anything
	_launcher.LaunchHelperIfNeeded();
	int polls = 0;
	auto next = Clock::now() + kPeriod;
	while (!stop.stop_requested()) {
		std::this_thread::sleep_until(next);
		next += kPeriod;
		if (const auto now = Clock::now(); now > next)
			next = now + kPeriod;  // fell behind (PC asleep, debugger): resync rather than burst
		Poll();
		if (++polls == kPollsPerHelperCheck) {
			polls = 0;
			_launcher.LaunchHelperIfNeeded();
		}
	}
}

void StatusPoller::Poll() noexcept
{
	try {
		const auto file = ReadStatusFile(_file);
		if (file.state == FileState::Unreadable)
			return;  // there but not readable right now: the next poll tries again
		const bool first = !_tracker.LastSeq();
		auto text = _tracker.Poll(file.state == FileState::Read ? std::optional<std::string_view>(file.bytes) : std::nullopt);
		if (first)
			spdlog::info("status: baseline seq {}; messages with a higher seq show in game", _tracker.LastSeq().value_or(0));
		auto step = _hold.Next(std::move(text), Sampler::GameLoaded());  // the newest message wins
		if (step.replaced)
			spdlog::info("status: replaced held \"{}\"", *step.replaced);
		if (step.holding)
			spdlog::info("status: holding \"{}\" until a game is loaded", *step.holding);
		if (step.show)
			Show(std::move(*step.show));
	} catch (const std::exception& e) {
		ReportError(e.what());
	} catch (...) {
		ReportError("unknown exception");
	}
}

// Poller thread. Only the notification itself runs on the game thread: one SKSE task
// holding a copy of the text. SendHUDMessage::ShowHUDMessage is CommonLibVR's name
// for the game's notification function (RE::DebugNotification in older CommonLib;
// SE id 52050, present in the VR address library).
void StatusPoller::Show(std::string text)
{
	const auto* const tasks = SKSE::GetTaskInterface();
	if (!tasks) {
		ReportError("no SKSE task interface, so a status message wasn't shown");
		return;
	}
	tasks->AddTask([text]() {
		try {
			RE::SendHUDMessage::ShowHUDMessage(text.c_str());
		} catch (...) {
		}
	});
	spdlog::info("status: showing \"{}\"", text);
}

// Poller thread: may log, at most once a minute.
void StatusPoller::ReportError(const char* what) noexcept
{
	try {
		if (_errorLog.Allow(SteadyNowMs()))
			spdlog::warn("status: {} ({} more since the last report)", what ? what : "?", _errorLog.TakeSuppressed());
	} catch (...) {
	}
}

}  // namespace sr
