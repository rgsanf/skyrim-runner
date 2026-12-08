#pragma once
#include <atomic>
#include <stop_token>
#include <thread>

#include "Throttle.h"

namespace sr {

class SessionWriter;

// Samples the player about once a second (formats section 1). Its own thread only
// queues an SKSE task; the task runs on the game thread, reads a handful of values
// into a PlayerState, stamps `t` and hands the struct to the writer. At most one task
// is ever queued: if the game thread hasn't run the last one (loading screens,
// stalls), the tick is skipped.
class Sampler
{
public:
	explicit Sampler(SessionWriter& writer) noexcept : _writer(writer) {}
	Sampler(const Sampler&) = delete;
	Sampler& operator=(const Sampler&) = delete;

	bool Start() noexcept;

	// Messaging listener (game thread): false from kPreLoadGame until kPostLoadGame
	// reports success or kNewGame arrives. Starts false: no game loaded at launch.
	static void SetGameLoaded(bool loaded) noexcept;
	// Any thread: the flag above (the status poller holds messages while it's false).
	static bool GameLoaded() noexcept;

private:
	void Run(std::stop_token stop) noexcept;
	void QueueSample() noexcept;
	void ReportQueueError(const char* what) noexcept;
	void SampleOnGameThread() noexcept;

	SessionWriter& _writer;
	std::atomic<bool> _pending{ false };  // a task is queued and hasn't run yet
	std::atomic<bool> _taskRan{ false };  // for one log line once the first task runs
	bool _loggedTaskRan{ false };         // sampler thread only
	Throttle _queueErrorLog{ 60000 };     // sampler thread only
	std::jthread _thread;                 // never joined: the plugin never destroys its Sampler
};

}  // namespace sr
