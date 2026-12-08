#pragma once
// Status messages from the helper (formats section 2). The helper rewrites
// TRACKER_DIR\status.json atomically as {"v":1,"seq":<int>,"text":"..."}; the
// plugin reads seq once at game start and doesn't show that message, then polls
// every 2 s and shows text as a HUD notification whenever seq goes up.
//
// StatusTracker and StatusHold are pure (the unit tests use them). StatusPoller is
// the plugin thread around them; its .cpp is the only part that touches CommonLib.
#include <cstdint>
#include <filesystem>
#include <optional>
#include <stop_token>
#include <string>
#include <string_view>
#include <thread>
#include <utility>

#include "Format.h"
#include "Throttle.h"

namespace sr {

class HelperLauncher;

// Decides which messages show. The first poll sets the baseline. Afterwards a
// message shows only when its seq is above every seq seen before, so none shows
// twice. One owner thread.
class StatusTracker
{
public:
	// A poll that read and parsed status.json. The first poll gives nullopt (its seq
	// is the baseline). After that: the text if seq went up, else nullopt.
	std::optional<std::string> Next(std::int64_t seq, std::string text)
	{
		if (!_last) {
			_last = seq;
			return std::nullopt;
		}
		if (seq <= *_last)
			return std::nullopt;
		_last = seq;
		return text;
	}

	// A poll that found no status.json, or one that didn't parse. At the first poll
	// the baseline is 0, the seq the helper counts on from when it finds no usable
	// file (status.py), so its first message this session (seq 1) shows. Later it
	// changes nothing; the next poll tries again.
	void NoStatus() noexcept
	{
		if (!_last)
			_last = 0;
	}

	// One poll: the file's bytes, or nullopt when there's no status.json. Parsed with
	// fmt_::ParseStatus; a file that doesn't parse counts as no file.
	std::optional<std::string> Poll(std::optional<std::string_view> file)
	{
		if (file) {
			if (auto status = fmt_::ParseStatus(*file))
				return Next(status->first, std::move(status->second));
		}
		NoStatus();
		return std::nullopt;
	}

	// The highest seq seen (the baseline at first); nullopt before the first poll.
	[[nodiscard]] std::optional<std::int64_t> LastSeq() const noexcept { return _last; }

private:
	std::optional<std::int64_t> _last;
};

// Holds a new message until a game is loaded; if more arrive meanwhile, the newest
// wins. Says what happened, so the poller can log it (a replaced message would
// otherwise leave no trace). One owner thread.
class StatusHold
{
public:
	struct Step
	{
		std::optional<std::string> replaced;  // a held message a newer one replaced: log it
		std::optional<std::string> holding;   // the new message, held for a loaded game: log it
		std::optional<std::string> show;      // show this now
	};

	// One poll. text: the poll's new message, if any (StatusTracker). gameLoaded:
	// whether a game is loaded now.
	Step Next(std::optional<std::string> text, bool gameLoaded)
	{
		Step step;
		if (text) {
			step.replaced = std::exchange(_held, std::move(text));
			if (!gameLoaded)
				step.holding = _held;
		}
		if (_held && gameLoaded)
			step.show = std::exchange(_held, std::nullopt);
		return step;
	}

	// The message waiting for a loaded game, if any.
	[[nodiscard]] const std::optional<std::string>& Held() const noexcept { return _held; }

private:
	std::optional<std::string> _held;
};

// The plugin thread for everything helper-side, so none of it runs on the game
// thread. Every 2 s it reads status.json, holding it open only for that one small
// read (the helper retries a rename that meets the open file, status.py).
//
// A new message waits until a game is loaded (Sampler::GameLoaded), because the HUD
// isn't up at the main menu or during a load and a notification sent then may never
// show; "treadmill connected" often comes at the main menu. If more than one arrives
// meanwhile, the newest shows (StatusHold). Holding a message and replacing a held
// one are logged, as is showing one. It goes to the game thread as one SKSE task.
//
// Right after the first read, and then every 60 s, the thread runs
// launcher.LaunchHelperIfNeeded(): the baseline is read before a helper this plugin
// starts can write anything. The plugin never destroys the poller.
class StatusPoller
{
public:
	StatusPoller(const std::filesystem::path& trackerDir, HelperLauncher& launcher);
	StatusPoller(const StatusPoller&) = delete;
	StatusPoller& operator=(const StatusPoller&) = delete;

	bool Start() noexcept;

private:
	void Run(std::stop_token stop) noexcept;
	void Poll() noexcept;
	void Show(std::string text);
	void ReportError(const char* what) noexcept;

	const std::filesystem::path _file;
	HelperLauncher& _launcher;
	StatusTracker _tracker;            // poller thread only
	StatusHold _hold;                  // poller thread only: a new message waiting for a loaded game
	Throttle _errorLog{ 60000 };       // poller thread only
	std::jthread _thread;              // never joined: the plugin never destroys its poller
};

}  // namespace sr
