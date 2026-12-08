#pragma once
// Starts the helper, SkyrimRunnerHelper.exe, when none is running (formats: the
// plugin passes --dir <TRACKER_DIR>; the helper holds the named mutex
// "SkyrimRunnerHelper" while it runs, mod/helper/srhelper/paths.py).
#include <filesystem>
#include <string>

#include "Throttle.h"

namespace sr {

// Used by the status poller's thread only, never the game thread: creating the
// folder and CreateProcessW can take a while. The plugin never destroys it.
class HelperLauncher
{
public:
	// trackerDir is TRACKER_DIR. The exe is fmt_::HelperPath of this plugin's dll.
	explicit HelperLauncher(std::filesystem::path trackerDir);
	HelperLauncher(const HelperLauncher&) = delete;
	HelperLauncher& operator=(const HelperLauncher&) = delete;

	// If OpenMutexW(SYNCHRONIZE, FALSE, L"SkyrimRunnerHelper") succeeds, a helper is
	// running and nothing happens. Otherwise it creates TRACKER_DIR and starts
	// "<exe>" --dir "<TRACKER_DIR>" in TRACKER_DIR with DETACHED_PROCESS |
	// CREATE_NO_WINDOW, first with CREATE_BREAKAWAY_FROM_JOB so the helper outlives
	// the game to finish a run, then without it if that try fails. One log line per
	// launch. A failure is logged once until the outcome changes, so a missing exe
	// gives one line, not one a minute. Never throws.
	void LaunchHelperIfNeeded() noexcept;

private:
	void Launch();
	void ReportError(const char* what) noexcept;

	const std::filesystem::path _dir;
	const std::wstring _exe;           // empty if this dll's path couldn't be read
	bool _checked{ false };            // the first check logs a helper that's already running
	unsigned long _loggedFailure{ 0 }; // the Win32 error last logged; 0 after a launch
	Throttle _errorLog{ 60000 };
};

}  // namespace sr
