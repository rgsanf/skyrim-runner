#include "BeltDriver.h"

#include "BoundedQueue.h"
#include "Sampler.h"
#include "SessionWriter.h"

#ifndef WIN32_LEAN_AND_MEAN
#	define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#	define NOMINMAX
#endif
#include <Windows.h>

#include <array>
#include <chrono>
#include <cmath>
#include <cstddef>
#include <exception>
#include <format>
#include <mutex>
#include <optional>
#include <span>
#include <vector>

namespace sr {

namespace {

using namespace std::chrono_literals;

constexpr auto kPoll = 250ms;
constexpr std::int64_t kOpenRetryMs = 5000;
constexpr std::int64_t kReportEveryMs = 60000;
constexpr const wchar_t* kBlockName = L"Local\\SkyrimRunnerBelt";

constexpr std::uint32_t kCoSaveId = 'SKRN';
constexpr std::uint32_t kRecordType = 'BLTD';
constexpr std::uint32_t kRecordVersion = 1;
constexpr float kMaxDelta = 1000.0f;  // a co-save value beyond this isn't ours

// ---- Shared between the game thread and the driver's thread ------------------------

std::atomic<bool> g_enabled{ true };
std::atomic<bool> g_enabledSet{ false };  // config.ini has been read at least once
std::atomic<bool> g_test{ false };          // config.ini belt_speed_test
std::atomic<float> g_scale{ 1.5f };         // config.ini belt_speed_scale (fmt_::kDefaultBeltSpeedScale)
std::atomic<bool> g_driving{ false };       // the game thread's last decision
std::atomic<float> g_delta{ 0.0f };         // our SpeedMult change now on the player (g_change's, for OnSave)
std::atomic<float> g_pendingUndo{ 0.0f };   // the change the loaded save holds
std::atomic<bool> g_reverted{ false };      // a revert since the last task: re-apply

// What the game thread tells the driver's thread to log. text is always a literal.
enum class NoteKind : std::uint8_t
{
	Driving,
	Stopped,
	Gait,
	Undid,
	SaveCleared,
	StoodUp,
	TestLetter,
	Failed
};

struct Note
{
	NoteKind kind{ NoteKind::Failed };
	float a{ 0.0f };
	float b{ 0.0f };
	Gait from{ Gait::Run };
	Gait to{ Gait::Run };
	const char* text{ nullptr };
	std::uint32_t count{ 0 };
};

struct Sample
{
	std::int64_t ms;
	float x;
	float y;
};

constexpr std::size_t kRingSize = 40;  // 10 s at 4 a second

// Every member is guarded by mutex. Created once and leaked, like everything else.
struct Shared
{
	std::mutex mutex;
	BoundedQueue<Note> notes{ 64 };
	// While driving, for the minute report.
	float mph{ 0.0f };
	float scale{ 1.0f };
	float speedMult{ 0.0f };
	Gait gait{ Gait::Run };
	float base{ 0.0f };  // SpeedMatch's measured base speed for the gait
	std::uint32_t cleared{ 0 };
	std::array<Sample, kRingSize> ring{};
	std::size_t ringHead{ 0 };
	std::size_t ringCount{ 0 };
};

Shared& Share()
{
	static Shared* const shared = new Shared;
	return *shared;
}

void PushNote(const Note& note) noexcept
{
	try {
		auto& s = Share();
		std::lock_guard lock(s.mutex);
		s.notes.Push(note);
	} catch (...) {
	}
}

// ---- Game thread only ------------------------------------------------------------------

struct GameSide
{
	bool driving{ false };
	bool savedRunning{ false };  // PlayerControls' walk/run before driving began
	bool autoMoveSet{ false };
	bool haveGait{ false };
	Gait gait{ Gait::Run };
	float target{ 0.0f };
	std::uint32_t cleared{ 0 };  // times the game cleared auto-move while driving
	bool reportedBound{ false };
	float inEffect{ 100.0f };    // the player's SpeedMult since the last task
	bool notedSneakGiveUp{ false };
	std::optional<SpeedTest> test;  // belt_speed_test: made on first drive, kept all session
	std::int64_t lastDriveMs{ 0 };
};

GameSide g_game;
SpeedMultChange g_change;  // our SpeedMult change on the player
SpeedMatch g_match;        // the speed the game really moves at (closed loop)
SneakGuard g_sneak;        // stands the player up while belt_drives is on
std::uint32_t g_standUpSent{ 0 };            // the id of the last StartSneaking call sent
std::atomic<std::uint32_t> g_standUpDone{ 0 };  // the id of the last one that has run (script machine)

// Tells the game thread a StartSneaking call has run.
struct StandUpDone : RE::BSScript::IStackCallbackFunctor
{
	explicit StandUpDone(std::uint32_t id) : id(id) {}
	void operator()(RE::BSScript::Variable) override { g_standUpDone.store(id); }
	void SetObject(const RE::BSTSmartPointer<RE::BSScript::Object>&) override {}
	std::uint32_t id;
};

// Asks the game to stand the player up with its own script command, Actor.StartSneaking,
// which ends sneaking when the actor is sneaking. (0.3.2 sent the PC sneak key to the
// sneak handler instead; in VR that did nothing.) The call runs in the script machine
// shortly after. False if the script machine or the player's script handle isn't there.
bool StandUp(RE::PlayerCharacter* player, std::uint32_t id)
{
	auto* const vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
	if (!vm)
		return false;
	auto* const policy = vm->GetObjectHandlePolicy();
	if (!policy)
		return false;
	const RE::VMHandle handle = policy->GetHandleForObject(RE::PlayerCharacter::FORMTYPE, player);
	if (handle == policy->EmptyHandle())
		return false;
	RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> done{ new StandUpDone(id) };
	return vm->DispatchMethodCall(handle, "Actor", "StartSneaking", RE::MakeFunctionArguments(), done);
}

// A revert (load or new game) since the game thread last looked: the change belonged to
// the game being left.
void TakeRevert()
{
	if (g_reverted.exchange(false)) {
		g_change.Forget();
		g_delta.store(0.0f);
		g_game.haveGait = false;  // a new game's player: apply the change afresh
	}
}

// A SpeedMult change only takes effect when the game recomputes the player's speed;
// a tiny carry weight change, made and taken back, makes it do that now.
void NudgeSpeed(RE::ActorValueOwner* avo)
{
	avo->ModActorValue(RE::ACTOR_VALUE_MODIFIER::kTemporary, RE::ActorValue::kCarryWeight, 0.01f);
	avo->ModActorValue(RE::ACTOR_VALUE_MODIFIER::kTemporary, RE::ActorValue::kCarryWeight, -0.01f);
}

// Applies one SpeedMultChange step (its amount) to the player.
void Apply(RE::ActorValueOwner* avo, float amount)
{
	if (amount != 0.0f) {
		avo->ModActorValue(RE::ACTOR_VALUE_MODIFIER::kTemporary, RE::ActorValue::kSpeedMult, amount);
		NudgeSpeed(avo);
	}
	g_delta.store(g_change.Held());
}

void Drive(RE::PlayerCharacter* player, RE::PlayerControls* controls, float mph)
{
	auto& data = controls->data;
	auto& g = g_game;
	const bool started = !g.driving;
	if (!g.driving) {
		g.driving = true;
		g.savedRunning = data.running;
		g.autoMoveSet = false;
		g.haveGait = false;
		g.cleared = 0;
		g.reportedBound = false;
		{
			auto& s = Share();
			std::lock_guard lock(s.mutex);
			s.ringCount = 0;
			s.ringHead = 0;
		}
		PushNote({ .kind = NoteKind::Driving, .a = mph });
	}

	if (g.autoMoveSet && !data.autoMove)
		++g.cleared;
	data.autoMove = true;
	g.autoMoveSet = true;
	data.running = mph >= kRunFromMph;

	const auto* const state = player->AsActorState();
	const Gait gait = GaitFor(mph, state && state->IsSprinting(), state && state->IsSneaking(), state && state->IsWalking(),
		state && state->IsRunning());
	const std::int64_t now = SteadyNowMs();
	float scale = g_scale.load();
	// belt_speed_test: the scale is the test letter's, shown on screen at each change and
	// when driving starts; only driving time counts toward the 40 s.
	if (g_test.load()) {
		if (!g.test)
			g.test.emplace(static_cast<std::uint32_t>(now));
		const std::int64_t dt = started || g.lastDriveMs == 0 ? 0 : std::min<std::int64_t>(now - g.lastDriveMs, 1000);
		if (g.test->Advance(dt) || started) {
			const std::string text = std::format("Skyrim Runner: speed {}", g.test->Letter());
			RE::SendHUDMessage::ShowHUDMessage(text.c_str());
			PushNote({ .kind = NoteKind::TestLetter, .a = g.test->Scale(), .count = static_cast<std::uint32_t>(g.test->Letter()) });
		}
		scale = g.test->Scale();
	} else {
		g.test.reset();
	}
	g.lastDriveMs = now;
	const RE::NiPoint3 pos = player->GetPosition();
	// The SpeedMult comes from the speed the game really moved at, not only from what its
	// state says (SpeedMatch); a new gait starts again from that gait's own base speed.
	if (!g.haveGait || gait != g.gait)
		g_match.Reset(gait);
	g_match.Sample(now, pos.x, pos.y, g.inEffect);
	const float target = g_match.SpeedMultFor(mph * scale * kUnitsPerSecPerMph);
	auto* const avo = player->AsActorValueOwner();
	const float current = avo->GetActorValue(RE::ActorValue::kSpeedMult);
	if (!g.haveGait || gait != g.gait || std::fabs(current - target) > 0.5f) {
		Apply(avo, g_change.To(current, target));
		if (g_change.Bounded() && !g.reportedBound) {
			g.reportedBound = true;
			PushNote({ .kind = NoteKind::Failed, .text = "the SpeedMult change hit its bound of 300; the game may not be applying it" });
		}
		if (g.haveGait && gait != g.gait)
			PushNote({ .kind = NoteKind::Gait, .a = g.target, .b = target, .from = g.gait, .to = gait });
		g.gait = gait;
		g.target = target;
		g.haveGait = true;
	}
	g.inEffect = avo->GetActorValue(RE::ActorValue::kSpeedMult);

	auto& s = Share();
	std::lock_guard lock(s.mutex);
	s.mph = mph;
	s.scale = scale;
	s.speedMult = target;
	s.gait = gait;
	s.base = g_match.Base();
	s.cleared = g.cleared;
	if (std::isfinite(pos.x) && std::isfinite(pos.y)) {
		s.ring[(s.ringHead + s.ringCount) % kRingSize] = Sample{ now, pos.x, pos.y };
		if (s.ringCount < kRingSize)
			++s.ringCount;
		else
			s.ringHead = (s.ringHead + 1) % kRingSize;
	}
}

// actorValues: the player is there and in a game, so our SpeedMult change can be taken
// back now. Otherwise it stays held: the next save takes it back first, and the next
// load's revert drops it with the old game's player.
void Stop(RE::PlayerCharacter* player, RE::PlayerControls* controls, bool actorValues, const char* reason)
{
	auto& g = g_game;
	if (controls) {
		if (g.autoMoveSet)
			controls->data.autoMove = false;
		controls->data.running = g.savedRunning;
	}
	if (actorValues && player)
		Apply(player->AsActorValueOwner(), g_change.Clear());
	g.driving = false;
	g.autoMoveSet = false;
	g.haveGait = false;
	PushNote({ .kind = NoteKind::Stopped, .text = reason, .count = g.cleared });
}

void DriveTask(bool enabled, bool fresh, bool moving, float mph)
{
	TakeRevert();

	DriveInputs in{ .enabled = enabled, .fresh = fresh, .moving = moving, .gameLoaded = Sampler::GameLoaded(), .menuOpen = false, .mounted = false, .dead = false, .sitting = false, .mph = mph };
	if (auto* const ui = RE::UI::GetSingleton()) {
		in.menuOpen = ui->GameIsPaused() || ui->IsMenuOpen(RE::MainMenu::MENU_NAME) ||
		              ui->IsMenuOpen(RE::LoadingMenu::MENU_NAME) || ui->IsMenuOpen(RE::DialogueMenu::MENU_NAME);
	}
	auto* const player = RE::PlayerCharacter::GetSingleton();
	auto* const controls = RE::PlayerControls::GetSingleton();
	if (!player || !controls) {
		in.gameLoaded = false;
	} else if (in.gameLoaded) {
		in.mounted = player->IsOnMount();
		in.dead = player->IsDead();
		if (const auto* const state = player->AsActorState())
			in.sitting = state->GetSitSleepState() != RE::SIT_SLEEP_STATE::kNormal;
	}

	// belt_drives on means never sneaking: the owner doesn't want it, and the game's sneak
	// state isn't a speed the driver can trust (see SpeedMatch).
	if (player && controls && in.gameLoaded) {
		const auto* const state = player->AsActorState();
		const bool sneaking = state && state->IsSneaking();
		const bool allowed = enabled && !in.menuOpen && !in.dead && !in.mounted && !in.sitting;
		const std::int64_t now = SteadyNowMs();
		if (g_sneak.InFlight() && g_standUpDone.load() == g_standUpSent)
			g_sneak.Done(now);
		if (g_sneak.ShouldTry(sneaking, allowed, now)) {
			g_sneak.Tried(now);
			if (StandUp(player, ++g_standUpSent)) {
				PushNote({ .kind = NoteKind::StoodUp });
			} else {
				g_sneak.Done(now);
				PushNote({ .kind = NoteKind::Failed, .text = "you were sneaking, but the game's script machine wasn't there to stand you up" });
			}
		}
		if (g_sneak.GaveUp() && !g_game.notedSneakGiveUp) {
			g_game.notedSneakGiveUp = true;
			PushNote({ .kind = NoteKind::Failed, .text = "asked the game 3 times to stand you up and it still shows sneaking; leaving it until you stand up" });
		} else if (!g_sneak.GaveUp()) {
			g_game.notedSneakGiveUp = false;
		}
	}

	const DriveDecision d = Decide(in);
	if (d.drive)
		Drive(player, controls, mph);
	else if (g_game.driving)
		Stop(player, controls, in.gameLoaded && player, d.reason);
	g_driving.store(g_game.driving);
}

// ---- The co-save -----------------------------------------------------------------------

void OnSave(SKSE::SerializationInterface* intfc)
{
	try {
		const float delta = g_delta.load();
		intfc->WriteRecord(kRecordType, kRecordVersion, delta);
	} catch (...) {
	}
}

void OnLoad(SKSE::SerializationInterface* intfc)
{
	try {
		std::uint32_t type = 0;
		std::uint32_t version = 0;
		std::uint32_t length = 0;
		while (intfc->GetNextRecordInfo(type, version, length)) {
			if (type != kRecordType || version != kRecordVersion || length != sizeof(float))
				continue;
			float delta = 0.0f;
			if (intfc->ReadRecordData(delta) == sizeof delta && std::isfinite(delta) && std::fabs(delta) <= kMaxDelta)
				g_pendingUndo.store(delta);
		}
	} catch (...) {
	}
}

// Before a load or a new game: our change belonged to the game being left.
void OnRevert(SKSE::SerializationInterface*)
{
	g_delta.store(0.0f);
	g_pendingUndo.store(0.0f);
	g_reverted.store(true);
}

const char* const kNoSerialization =
	"belt drive: no SKSE serialization interface; a save made while driving keeps the slower speed until the belt next "
	"stops";

}  // namespace

// ---- BeltDriver --------------------------------------------------------------------------

void BeltDriver::SetEnabled(bool enabled) noexcept
{
	g_enabled.store(enabled);
	g_enabledSet.store(true);
}

void BeltDriver::SetSpeedTest(bool on) noexcept
{
	g_test.store(on);
}

void BeltDriver::SetSpeedScale(float scale) noexcept
{
	if (std::isfinite(scale) && scale > 0.0f)
		g_scale.store(scale);
}

void BeltDriver::RegisterCoSave() noexcept
{
	try {
		const auto* const ser = SKSE::GetSerializationInterface();
		if (!ser) {
			spdlog::warn("{}", kNoSerialization);
			return;
		}
		ser->SetUniqueID(kCoSaveId);
		ser->SetSaveCallback(OnSave);
		ser->SetLoadCallback(OnLoad);
		ser->SetRevertCallback(OnRevert);
	} catch (...) {
	}
}

void BeltDriver::OnPreSave() noexcept
{
	try {
		TakeRevert();
		const float held = g_change.Held();
		if (held == 0.0f)
			return;
		auto* const player = RE::PlayerCharacter::GetSingleton();
		if (!player)
			return;  // OnSave records it; loading the save undoes it
		Apply(player->AsActorValueOwner(), g_change.Clear());
		g_game.haveGait = false;  // the next task puts it back
		PushNote({ .kind = NoteKind::SaveCleared, .a = held });
	} catch (...) {
		PushNote({ .kind = NoteKind::Failed, .text = "an exception taking the SpeedMult change back for a save" });
	}
}

void BeltDriver::OnPostLoad() noexcept
{
	try {
		TakeRevert();
		const float undo = g_pendingUndo.exchange(0.0f);
		if (undo == 0.0f)
			return;
		auto* const player = RE::PlayerCharacter::GetSingleton();
		if (!player) {
			PushNote({ .kind = NoteKind::Failed, .a = undo, .text = "no player to undo the save's SpeedMult change on" });
			return;
		}
		auto* const avo = player->AsActorValueOwner();
		avo->ModActorValue(RE::ACTOR_VALUE_MODIFIER::kTemporary, RE::ActorValue::kSpeedMult, -undo);
		NudgeSpeed(avo);
		PushNote({ .kind = NoteKind::Undid, .a = undo });
	} catch (...) {
		PushNote({ .kind = NoteKind::Failed, .text = "an exception undoing the save's SpeedMult change" });
	}
}

bool BeltDriver::Start() noexcept
{
	try {
		if (!SKSE::GetTaskInterface())
			return false;
		_thread = std::jthread([this](std::stop_token stop) { Run(stop); });
		return true;
	} catch (...) {
		return false;
	}
}

void BeltDriver::Run(std::stop_token stop) noexcept
{
	using Clock = std::chrono::steady_clock;
	auto next = Clock::now() + kPoll;
	while (!stop.stop_requested()) {
		std::this_thread::sleep_until(next);
		next += kPoll;
		if (const auto now = Clock::now(); now > next)
			next = now + kPoll;  // fell behind (PC asleep, debugger): resync rather than burst
		Poll();
	}
}

void BeltDriver::TryOpen(std::int64_t nowMs) noexcept
{
	_nextOpenMs = nowMs + kOpenRetryMs;
	try {
		HANDLE mapping = OpenFileMappingW(FILE_MAP_READ, FALSE, kBlockName);
		if (!mapping) {
			if (!_loggedNoBlock) {
				_loggedNoBlock = true;
				spdlog::info("belt drive: the helper's belt block isn't there yet; looking every 5 s");
			}
			return;
		}
		const void* view = MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, kBeltBlockSize);
		if (!view) {
			spdlog::warn("belt drive: found the helper's belt block but could not map it (error {})", GetLastError());
			CloseHandle(mapping);
			return;
		}
		_mapping = mapping;
		_view = view;
		spdlog::info("belt drive: found the helper's belt block");
	} catch (...) {
	}
}

bool BeltDriver::QueueTask(const BeltNow& belt) noexcept
{
	if (_pending.exchange(true))
		return false;  // the last task hasn't run yet: never pile tasks up
	try {
		const auto* const tasks = SKSE::GetTaskInterface();
		if (!tasks) {
			_pending.store(false);
			return false;
		}
		tasks->AddTask([this, belt]() { OnGameThread(belt); });
		return true;
	} catch (...) {
		_pending.store(false);
		return false;
	}
}

void BeltDriver::OnGameThread(const BeltNow& belt) noexcept
{
	try {
		DriveTask(belt.enabled, belt.fresh, belt.moving, belt.mph);
	} catch (...) {
		PushNote({ .kind = NoteKind::Failed, .text = "an exception on the game thread" });
	}
	_pending.store(false);
}

void BeltDriver::Poll() noexcept
{
	try {
		const std::int64_t now = SteadyNowMs();
		if (!_view && now >= _nextOpenMs)
			TryOpen(now);
		if (_view) {
			const std::span<const std::byte, kBeltBlockSize> block(static_cast<const std::byte*>(_view), kBeltBlockSize);
			if (const auto r = ReadBelt(block)) {
				_freshness.Seen(r->seq, now);
				_moving = r->moving;
				_mph = r->mph;
			}
		}

		const BeltNow belt{ .enabled = g_enabled.load(), .fresh = _view != nullptr && _freshness.Fresh(now), .moving = _moving, .mph = _mph };
		if (g_enabledSet.load() && (!_enabledLogged || belt.enabled != _lastEnabled)) {
			_enabledLogged = true;
			_lastEnabled = belt.enabled;
			spdlog::info(belt.enabled ? "belt drive: on (config.ini belt_drives)" : "belt drive: off (config.ini belt_drives)");
		}
		if (const bool test = g_test.load(); g_enabledSet.load() && test != _loggedTest) {
			_loggedTest = test;
			spdlog::info(test ? "belt drive: speed test on (config.ini belt_speed_test): every 40 s of driving the speed changes to the "
			                    "next letter, A to F, each one of 1.25x-2.5x the belt's speed; belt_speed_scale is set aside"
			                  : "belt drive: speed test off; back to belt_speed_scale");
		}
		if (const float scale = g_scale.load(); g_enabledSet.load() && scale != _loggedScale) {
			_loggedScale = scale;
			spdlog::info("belt drive: the character moves at {:g}x the belt's speed (config.ini belt_speed_scale)", scale);
		}

		// Queue while driving (to keep the speed right and stop on time), while the belt
		// moves (a menu may have closed), and whenever what this thread knows changed.
		const auto tenths = [](float mph) { return std::lround(mph * 10.0f); };
		const bool changed = belt.enabled != _queued.enabled || belt.fresh != _queued.fresh ||
		                     belt.moving != _queued.moving || tenths(belt.mph) != tenths(_queued.mph);
		const bool live = belt.enabled && belt.fresh && belt.moving;
		const bool guardDue = belt.enabled && now >= _nextGuardMs;  // the sneak guard, belt stopped too
		if ((changed || live || g_driving.load() || guardDue) && QueueTask(belt)) {
			_queued = belt;
			_nextGuardMs = now + 1000;
		}

		LogNotes();
		MaybeReport(now);
	} catch (...) {
	}
}

void BeltDriver::LogNotes() noexcept
{
	try {
		std::vector<Note> notes;
		std::uint64_t dropped = 0;
		{
			auto& s = Share();
			std::lock_guard lock(s.mutex);
			s.notes.DrainTo(notes);
			dropped = s.notes.TakeDropped();
		}
		for (const auto& n : notes) {
			switch (n.kind) {
			case NoteKind::Driving:
				spdlog::info("belt drive: driving at {:.1f} mph", n.a);
				break;
			case NoteKind::Stopped:
				if (n.count)
					spdlog::info("belt drive: stopped ({}); the game cleared auto-move {} times while driving", n.text ? n.text : "?", n.count);
				else
					spdlog::info("belt drive: stopped ({})", n.text ? n.text : "?");
				break;
			case NoteKind::Gait:
				spdlog::info("belt drive: gait {} -> {}, SpeedMult {:.1f} -> {:.1f}", GaitName(n.from), GaitName(n.to), n.a, n.b);
				break;
			case NoteKind::SaveCleared:
				spdlog::info("belt drive: took SpeedMult change {:.1f} off for a save; the next poll puts it back", n.a);
				break;
			case NoteKind::TestLetter:
				spdlog::info("belt drive: speed test: showing speed {} ({:g}x the belt's speed)", static_cast<char>(n.count), n.a);
				break;
			case NoteKind::StoodUp:
				spdlog::info("belt drive: you were sneaking; asked the game to stand you up (Actor.StartSneaking; belt_drives is on)");
				break;
			case NoteKind::Undid:
				spdlog::info("belt drive: undid SpeedMult delta {:.1f} from the save", n.a);
				break;
			case NoteKind::Failed:
				spdlog::warn("belt drive: {}", n.text ? n.text : "?");
				break;
			}
		}
		if (dropped)
			spdlog::warn("belt drive: {} log notes dropped", dropped);
	} catch (...) {
	}
}

void BeltDriver::MaybeReport(std::int64_t nowMs) noexcept
{
	try {
		const bool driving = g_driving.load();
		if (driving && !_wasDriving)
			_nextReportMs = nowMs + kReportEveryMs;
		_wasDriving = driving;
		if (!driving || nowMs < _nextReportMs)
			return;
		_nextReportMs = nowMs + kReportEveryMs;

		float mph = 0.0f;
		float scale = 1.0f;
		float speedMult = 0.0f;
		Gait gait = Gait::Run;
		float base = 0.0f;
		std::uint32_t cleared = 0;
		std::vector<Sample> samples;
		{
			auto& s = Share();
			std::lock_guard lock(s.mutex);
			mph = s.mph;
			scale = s.scale;
			speedMult = s.speedMult;
			gait = s.gait;
			base = s.base;
			cleared = s.cleared;
			samples.reserve(s.ringCount);
			for (std::size_t i = 0; i < s.ringCount; ++i)
				samples.push_back(s.ring[(s.ringHead + i) % kRingSize]);
		}

		// Horizontal path length over the ring (turns included), skipping jumps no
		// runner makes (fast travel, a load door).
		double path = 0.0;
		double spanMs = 0.0;
		for (std::size_t i = 1; i < samples.size(); ++i) {
			const double dt = static_cast<double>(samples[i].ms - samples[i - 1].ms);
			const double d = std::hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
			if (dt <= 0.0 || d / dt > 2.0)  // over 2000 units/s
				continue;
			path += d;
			spanMs += dt;
		}
		// mph here is in Skyrim's own unit (70 units per metre).
		const double targetMph = static_cast<double>(mph) * scale;
		const double targetUps = targetMph * kUnitsPerSecPerMph;
		if (spanMs >= 3000.0) {
			const double ups = path / (spanMs / 1000.0);
			spdlog::info(
				"belt drive: belt {:.1f} mph x{:g}, target {:.1f} mph ({:.0f} u/s), gait {} (base {:.0f} u/s measured, {:.0f} "
				"assumed), SpeedMult {:.1f}, actual {:.0f} u/s ({:.1f} mph), auto-move cleared {} times",
				mph, scale, targetMph, targetUps, GaitName(gait), base, BaseSpeed(gait), speedMult, ups, ups / kUnitsPerSecPerMph,
				cleared);
		} else {
			spdlog::info(
				"belt drive: belt {:.1f} mph x{:g}, target {:.1f} mph ({:.0f} u/s), gait {} (base {:.0f} u/s measured, {:.0f} "
				"assumed), SpeedMult {:.1f}, actual not measured yet, auto-move cleared {} times",
				mph, scale, targetMph, targetUps, GaitName(gait), base, BaseSpeed(gait), speedMult, cleared);
		}
	} catch (...) {
	}
}

}  // namespace sr
