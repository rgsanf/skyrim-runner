#pragma once
// The treadmill belt drives the character (config.ini [game] belt_drives).
//
// The driver's own thread reads the helper's belt block (formats section 5) every
// 250 ms and queues at most one SKSE task at a time. The task runs on the game thread:
// it decides (sr::Decide) and acts. While driving it holds:
// - PlayerControls' auto-move and walk/run;
// - one tracked temporary SpeedMult change, so the gait the player is in moves at the
//   belt's speed times config.ini's belt_speed_scale (1.5 by default), corrected each
//   second from the speed the player really moved at (sr::SpeedMatch).
// While belt_drives is on, the player never stays sneaking: the driver asks the game to
// stand them up with its own script command, Actor.StartSneaking (sr::SneakGuard).
// When it stops, it takes all of that back.
//
// The change is taken off just before every save (kSaveGame) and put back by the next
// poll, so no save file holds it. As a backup, an SKSE co-save record holds whatever
// change was on at save time, and loading that save undoes it.
//
// Game-thread code never logs: it hands notes to the driver's thread, which logs them.
// Nothing is sent to the treadmill; the helper only reads it.
#include <atomic>
#include <cstdint>
#include <stop_token>
#include <thread>

#include "BeltDrive.h"

namespace sr {

class BeltDriver
{
public:
	BeltDriver() = default;
	BeltDriver(const BeltDriver&) = delete;
	BeltDriver& operator=(const BeltDriver&) = delete;

	// At kDataLoaded. False (logged by the caller) if the thread didn't start.
	bool Start() noexcept;

	// Any thread: config.ini's belt_drives, applied on every load event.
	static void SetEnabled(bool enabled) noexcept;
	// Any thread: config.ini's belt_speed_scale (how many times the belt's speed the
	// character moves), applied on every load event. Not a positive number: ignored.
	static void SetSpeedScale(float scale) noexcept;
	// config.ini belt_speed_test: the blind speed test (sr::SpeedTest) in place of the scale.
	static void SetSpeedTest(bool on) noexcept;
	// At SKSEPluginLoad: the co-save record that undoes the SpeedMult change in a save.
	static void RegisterCoSave() noexcept;
	// Game thread, at kSaveGame (before the game writes the save): takes the SpeedMult
	// change off, so no save file holds it; the next poll puts it back.
	static void OnPreSave() noexcept;
	// Game thread, at kPostLoadGame (a game loaded) and kNewGame: undoes the SpeedMult
	// change the loaded save holds, if any.
	static void OnPostLoad() noexcept;

private:
	struct BeltNow
	{
		bool enabled{ false };
		bool fresh{ false };
		bool moving{ false };
		float mph{ 0.0f };
	};

	void Run(std::stop_token stop) noexcept;
	void Poll() noexcept;
	void TryOpen(std::int64_t nowMs) noexcept;
	bool QueueTask(const BeltNow& belt) noexcept;
	void OnGameThread(const BeltNow& belt) noexcept;
	void LogNotes() noexcept;
	void MaybeReport(std::int64_t nowMs) noexcept;

	// The driver's thread only.
	void* _mapping{ nullptr };  // HANDLE
	const void* _view{ nullptr };
	std::int64_t _nextOpenMs{ 0 };
	bool _loggedNoBlock{ false };
	BeltFreshness _freshness;
	bool _moving{ false };
	float _mph{ 0.0f };
	BeltNow _queued{};
	bool _enabledLogged{ false };
	bool _lastEnabled{ true };
	float _loggedScale{ 0.0f };
	bool _loggedTest{ false };
	bool _wasDriving{ false };
	std::int64_t _nextReportMs{ 0 };
	std::int64_t _nextGuardMs{ 0 };
	std::uint64_t _exceptions{ 0 };

	std::atomic<bool> _pending{ false };  // a task is queued and hasn't run yet
	std::jthread _thread;                 // never joined: the plugin never destroys its BeltDriver
};

}  // namespace sr
