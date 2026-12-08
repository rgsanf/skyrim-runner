#include "Helper.h"

#include "Format.h"
#include "SessionWriter.h"

#ifndef WIN32_LEAN_AND_MEAN
#	define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#	define NOMINMAX
#endif
#include <Windows.h>

#include <exception>
#include <string_view>
#include <system_error>
#include <utility>

extern "C" IMAGE_DOS_HEADER __ImageBase;  // this dll's base address (MSVC linker)

namespace sr {

namespace {

constexpr wchar_t kMutexName[] = L"SkyrimRunnerHelper";  // mod/helper/srhelper/paths.py MUTEX_NAME
constexpr DWORD kFlags = DETACHED_PROCESS | CREATE_NO_WINDOW;

// Wide text for the log, as UTF-8.
std::string Utf8(std::wstring_view s)
{
	if (s.empty())
		return {};
	const int size = static_cast<int>(s.size());
	const int n = WideCharToMultiByte(CP_UTF8, 0, s.data(), size, nullptr, 0, nullptr, nullptr);
	if (n <= 0)
		return "?";
	std::string out(static_cast<std::size_t>(n), '\0');
	WideCharToMultiByte(CP_UTF8, 0, s.data(), size, out.data(), n, nullptr, nullptr);
	return out;
}

// This dll's full path (long paths too), or empty.
std::wstring ThisDllPath()
{
	const auto self = reinterpret_cast<HMODULE>(&__ImageBase);
	std::wstring path(MAX_PATH, L'\0');
	while (path.size() <= 32768) {
		const DWORD n = GetModuleFileNameW(self, path.data(), static_cast<DWORD>(path.size()));
		if (n == 0)
			return {};
		if (n < path.size()) {
			path.resize(n);
			return path;
		}
		path.resize(path.size() * 2);  // truncated: try a bigger buffer
	}
	return {};
}

std::wstring HelperExe()
{
	const auto dll = ThisDllPath();
	return dll.empty() ? std::wstring{} : fmt_::HelperPath(dll);
}

// A helper holds the mutex. ERROR_ACCESS_DENIED means the mutex exists too.
bool HelperRunning() noexcept
{
	if (const HANDLE mutex = OpenMutexW(SYNCHRONIZE, FALSE, kMutexName)) {
		CloseHandle(mutex);
		return true;
	}
	return GetLastError() == ERROR_ACCESS_DENIED;
}

// CreateProcessW with no inherited handles. 0 on success, else the Win32 error.
// commandLine is a copy: CreateProcessW may write to it.
DWORD StartProcess(const std::wstring& exe, std::wstring commandLine, const std::wstring& dir, DWORD flags, DWORD& pid) noexcept
{
	STARTUPINFOW startup{};
	startup.cb = sizeof startup;
	PROCESS_INFORMATION process{};
	if (!CreateProcessW(exe.c_str(), commandLine.data(), nullptr, nullptr, FALSE, flags, nullptr, dir.c_str(), &startup, &process)) {
		const DWORD error = GetLastError();
		return error ? error : ERROR_GEN_FAILURE;
	}
	pid = process.dwProcessId;
	CloseHandle(process.hThread);
	CloseHandle(process.hProcess);
	return 0;
}

}  // namespace

HelperLauncher::HelperLauncher(std::filesystem::path trackerDir) :
	_dir(std::move(trackerDir)),
	_exe(HelperExe())
{}

void HelperLauncher::LaunchHelperIfNeeded() noexcept
{
	try {
		const bool first = !std::exchange(_checked, true);
		const bool running = HelperRunning();
		if (running && first)
			spdlog::info("helper: already running");
		const auto now = SteadyNowMs();
		const auto decision = _relaunch.Check(running, now);
		if (decision.backoffStarted)
			spdlog::warn("helper: not staying up after {} launches; retrying every {} min", RelaunchPolicy::kLaunchesBeforeBackoff,
				RelaunchPolicy::kBackoffMs / 60000);
		if (decision.launch && Launch())
			_relaunch.Launched(now);
	} catch (const std::exception& e) {
		ReportError(e.what());
	} catch (...) {
		ReportError("unknown exception");
	}
}

bool HelperLauncher::Launch()
{
	if (_exe.empty()) {  // never changes, so this logs once
		if (_loggedFailure != ERROR_INVALID_NAME) {
			_loggedFailure = ERROR_INVALID_NAME;
			spdlog::error("helper: this plugin's dll path is unknown, so the helper can't be found; not launching it");
		}
		return false;
	}
	// The helper's working folder: CreateProcessW fails if it's missing.
	std::error_code folderError;
	std::filesystem::create_directories(_dir, folderError);

	const std::wstring& dir = _dir.native();
	const std::wstring commandLine = fmt_::HelperCommandLine(_exe, dir);
	DWORD pid = 0;
	// Out of the game's job if it's in one, so the helper outlives the game and can
	// finish a run; a job that refuses breakaway fails this try.
	const DWORD breakawayError = StartProcess(_exe, commandLine, dir, kFlags | CREATE_BREAKAWAY_FROM_JOB, pid);
	const DWORD error = breakawayError == 0 ? 0 : StartProcess(_exe, commandLine, dir, kFlags, pid);

	if (error == 0) {
		_loggedFailure = 0;
		if (breakawayError == 0)
			spdlog::info("helper: launched {} (pid {})", Utf8(commandLine), pid);
		else
			spdlog::warn("helper: launched {} (pid {}) without CREATE_BREAKAWAY_FROM_JOB (with it: error {}), "
						 "so it may close when the game does",
				Utf8(commandLine), pid, breakawayError);
		return true;
	}
	if (error == _loggedFailure)
		return false;  // already logged; the check runs again in a minute
	_loggedFailure = error;
	if (error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND)
		spdlog::error("helper: {} not found; not launching it (logged once)", Utf8(_exe));
	else if (folderError)
		spdlog::error("helper: launching {} failed: error {} (creating the folder failed: error {})", Utf8(commandLine), error,
			folderError.value());
	else
		spdlog::error("helper: launching {} failed: error {} (logged once per error)", Utf8(commandLine), error);
	return false;
}

void HelperLauncher::ReportError(const char* what) noexcept
{
	try {
		if (_errorLog.Allow(SteadyNowMs()))
			spdlog::warn("helper: check failed: {} ({} more since the last report)", what ? what : "?",
				_errorLog.TakeSuppressed());
	} catch (...) {
	}
}

}  // namespace sr
