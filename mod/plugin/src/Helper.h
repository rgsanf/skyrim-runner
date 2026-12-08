#pragma once
// Starts the helper, SkyrimRunnerHelper.exe, when none is running (formats: the
// plugin passes --dir <TRACKER_DIR>; the helper holds the named mutex
// "SkyrimRunnerHelper" while it runs, mod/helper/srhelper/paths.py).
#include <cstdint>
#include <filesystem>
#include <string>
#include <utility>

#include "Throttle.h"

namespace sr {

// When to start the helper again. Pure (the unit tests use it); one owner thread.
// The poller checks about once a minute. A launch whose mutex hasn't appeared by the
// next check counts as one that didn't stay up. After kLaunchesBeforeBackoff of those
// in a row, the helper (a PyInstaller onefile that unpacks itself to %TEMP% on every
// start, a hitch in VR) is started only every kBackoffMs, and the back-off is logged
// once. Seeing the mutex at any check resets the count and ends the back-off.
class RelaunchPolicy
{
public:
	static constexpr int kLaunchesBeforeBackoff = 3;
	static constexpr std::int64_t kBackoffMs = 10 * 60 * 1000;

	struct Decision
	{
		bool launch{};          // start the helper now
		bool backoffStarted{};  // log the back-off (once per back-off)
	};

	// One check. running: the helper's mutex exists now. nowMs: a monotonic clock.
	Decision Check(bool running, std::int64_t nowMs) noexcept
	{
		if (running) {
			_unconfirmed = 0;
			_awaiting = false;
			_backingOff = false;
			return {};
		}
		Decision d;
		if (std::exchange(_awaiting, false) && ++_unconfirmed >= kLaunchesBeforeBackoff && !_backingOff) {
			_backingOff = true;
			d.backoffStarted = true;
		}
		// A clock that went backwards launches rather than waiting for good.
		d.launch = !_backingOff || nowMs < _lastLaunch || nowMs - _lastLaunch >= kBackoffMs;
		return d;
	}

	// The caller started the helper at nowMs (CreateProcessW succeeded). A launch that
	// failed to start isn't reported, so it doesn't count: retrying one is cheap.
	void Launched(std::int64_t nowMs) noexcept
	{
		_awaiting = true;
		_lastLaunch = nowMs;
	}

	[[nodiscard]] bool BackingOff() const noexcept { return _backingOff; }

private:
	int _unconfirmed{ 0 };      // launches in a row the mutex didn't confirm
	bool _awaiting{ false };    // a launch waits for the next check to confirm it
	bool _backingOff{ false };
	std::int64_t _lastLaunch{ 0 };
};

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
	// gives one line, not one a minute. If the helper doesn't stay up after 3 launches
	// in a row, it's started only every 10 minutes until its mutex is seen again
	// (RelaunchPolicy), logged once. Never throws.
	void LaunchHelperIfNeeded() noexcept;

private:
	bool Launch();  // true if the process started
	void ReportError(const char* what) noexcept;

	const std::filesystem::path _dir;
	const std::wstring _exe;           // empty if this dll's path couldn't be read
	bool _checked{ false };            // the first check logs a helper that's already running
	unsigned long _loggedFailure{ 0 }; // the Win32 error last logged; 0 after a launch
	RelaunchPolicy _relaunch;
	Throttle _errorLog{ 60000 };
};

}  // namespace sr
