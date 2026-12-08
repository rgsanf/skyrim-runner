#include "Sampler.h"

#include "Format.h"
#include "SessionWriter.h"

#include <chrono>
#include <cmath>
#include <exception>

namespace sr {

namespace {

std::atomic<bool> g_gameLoaded{ false };

// Game thread. Every pointer is checked; s.loaded stays false unless a game is
// loaded, the main menu is closed, and the player, their cell and a finite position
// are all there.
void ReadPlayer(fmt_::PlayerState& s)
{
	if (auto* const ui = RE::UI::GetSingleton()) {
		s.paused = ui->GameIsPaused();
		s.loading = ui->IsMenuOpen(RE::LoadingMenu::MENU_NAME);
		if (ui->IsMenuOpen(RE::MainMenu::MENU_NAME))
			return;
	}
	if (!g_gameLoaded.load())
		return;
	auto* const player = RE::PlayerCharacter::GetSingleton();
	if (!player)
		return;
	const auto* const cell = player->GetParentCell();
	if (!cell)
		return;
	const RE::NiPoint3 pos = player->GetPosition();
	if (!std::isfinite(pos.x) || !std::isfinite(pos.y) || !std::isfinite(pos.z))
		return;

	s.interior = cell->IsInteriorCell();
	if (!s.interior) {
		// Reads the cell checked above (GetWorldspace only falls back to the save
		// cell when parentCell is null).
		if (const auto* const ws = player->GetWorldspace())
			s.worldspace = ws->GetFormID();
	}
	s.x = pos.x;
	s.y = pos.y;
	s.z = pos.z;
	s.mounted = player->IsOnMount();
	if (const auto* const state = player->AsActorState())
		s.sitting = state->GetSitSleepState() != RE::SIT_SLEEP_STATE::kNormal;
	s.dead = player->IsDead();
	s.inCombat = player->IsInCombat();
	s.loaded = true;
}

}  // namespace

void Sampler::SetGameLoaded(bool loaded) noexcept
{
	g_gameLoaded.store(loaded);
}

bool Sampler::GameLoaded() noexcept
{
	return g_gameLoaded.load();
}

bool Sampler::Start() noexcept
{
	try {
		if (!SKSE::GetTaskInterface()) {
			spdlog::error("sampler: no SKSE task interface, not sampling");
			return false;
		}
		_thread = std::jthread([this](std::stop_token stop) { Run(stop); });
		return true;
	} catch (...) {
		return false;
	}
}

void Sampler::Run(std::stop_token stop) noexcept
{
	using Clock = std::chrono::steady_clock;
	using namespace std::chrono_literals;
	auto next = Clock::now() + 1s;
	while (!stop.stop_requested()) {
		std::this_thread::sleep_until(next);
		next += 1s;
		if (const auto now = Clock::now(); now > next)
			next = now + 1s;  // fell behind (PC asleep, debugger): resync rather than burst
		QueueSample();
		if (!_loggedTaskRan && _taskRan.load()) {
			_loggedTaskRan = true;
			try {
				spdlog::info("sampler: first sample task ran on the game thread");
			} catch (...) {
			}
		}
	}
}

void Sampler::QueueSample() noexcept
{
	if (_pending.exchange(true))
		return;  // the last task hasn't run yet: never pile tasks up
	try {
		const auto* const tasks = SKSE::GetTaskInterface();
		if (!tasks) {
			_pending.store(false);
			return;
		}
		tasks->AddTask([this]() { SampleOnGameThread(); });
	} catch (const std::exception& e) {
		_pending.store(false);
		ReportQueueError(e.what());
	} catch (...) {
		_pending.store(false);
		ReportQueueError("unknown exception");
	}
}

// Sampler thread: may log, at most once a minute.
void Sampler::ReportQueueError(const char* what) noexcept
{
	try {
		if (_queueErrorLog.Allow(SteadyNowMs()))
			spdlog::warn("sampler: could not queue the sample task: {} ({} more since the last report)",
				what ? what : "?", _queueErrorLog.TakeSuppressed());
	} catch (...) {
	}
}

void Sampler::SampleOnGameThread() noexcept
{
	try {
		fmt_::PlayerState s{};
		const std::int64_t t = UnixNowMs();  // stamped here, at read time
		ReadPlayer(s);
		if (fmt_::ShouldSample(s))
			_writer.PushSample(t, s);
	} catch (...) {
		_writer.NoteGameThreadException();  // game thread: no logging, the writer reports it
	}
	_taskRan.store(true);
	_pending.store(false);
}

}  // namespace sr
