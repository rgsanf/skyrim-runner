#include "Events.h"

#include "KillTracker.h"
#include "SessionWriter.h"

namespace sr {

namespace {

// The dying actor's name as the game shows it (its base NPC's FULL), or empty. Plain
// member reads and a compile-time cast: no address-library lookup, no string copy.
std::string_view VictimName(const RE::TESObjectREFR* victim) noexcept
{
	if (!victim || !victim->Is(RE::FormType::ActorCharacter))
		return {};
	const RE::TESNPC* const npc = static_cast<const RE::Actor*>(victim)->GetActorBase();
	if (!npc)
		return {};
	const char* const name = static_cast<const RE::TESFullName*>(npc)->fullName.c_str();
	return name ? std::string_view(name) : std::string_view{};
}

class Sinks final :
	public RE::BSTEventSink<RE::TESDeathEvent>,
	public RE::BSTEventSink<RE::TESHitEvent>,
	public RE::BSTEventSink<RE::MenuOpenCloseEvent>
{
public:
	explicit Sinks(SessionWriter& writer) noexcept : _writer(writer) {}

	// Every death sends two events: dying (dead == false) at the killing blow, then
	// dead (dead == true) once the actor has finished dying. A kill by the player is
	// recorded at the dying event, or at the dead event if its dying event wasn't
	// recorded (KillTracker), so it's one kill line, at the killing blow when it can be.
	// Every event is counted for the writer's "events:" log line.
	RE::BSEventNotifyControl ProcessEvent(const RE::TESDeathEvent* e, RE::BSTEventSource<RE::TESDeathEvent>*) override
	{
		try {
			if (e) {
				_writer.CountEvent(e->dead ? EventCount::DeathDead : EventCount::DeathDying);
				const RE::TESObjectREFR* const player = RE::PlayerCharacter::GetSingleton();
				const RE::TESObjectREFR* const victim = e->actorDying.get();
				if (player && victim && victim != player) {
					const bool byPlayer = e->actorKiller.get() == player;
					if (_kills.OnDeath(victim->GetFormID(), e->dead, byPlayer)) {
						_writer.PushKill(UnixNowMs(), VictimName(victim));
						_writer.CountEvent(EventCount::KillRecorded);
					}
				}
			}
		} catch (...) {
			_writer.NoteGameThreadException();  // no logging in a sink: the writer reports it
		}
		return RE::BSEventNotifyControl::kContinue;
	}

	// Counts every hit event, those the player caused, and those recorded (the target
	// is another actor), for the writer's "events:" log line.
	RE::BSEventNotifyControl ProcessEvent(const RE::TESHitEvent* e, RE::BSTEventSource<RE::TESHitEvent>*) override
	{
		try {
			if (e) {
				_writer.CountEvent(EventCount::HitSeen);
				const RE::TESObjectREFR* const player = RE::PlayerCharacter::GetSingleton();
				if (player && e->cause.get() == player) {
					_writer.CountEvent(EventCount::HitByPlayer);
					const RE::TESObjectREFR* const target = e->target.get();
					if (target && target != player && target->Is(RE::FormType::ActorCharacter)) {
						_writer.PushEvent(EventKind::Hit, UnixNowMs());
						_writer.CountEvent(EventCount::HitRecorded);
					}
				}
			}
		} catch (...) {
			_writer.NoteGameThreadException();  // no logging in a sink: the writer reports it
		}
		return RE::BSEventNotifyControl::kContinue;
	}

	RE::BSEventNotifyControl ProcessEvent(const RE::MenuOpenCloseEvent* e, RE::BSTEventSource<RE::MenuOpenCloseEvent>*) override
	{
		try {
			if (e && e->opening && e->menuName == RE::LoadingMenu::MENU_NAME)
				_writer.PushEvent(EventKind::Load, UnixNowMs());
		} catch (...) {
			_writer.NoteGameThreadException();  // no logging in a sink: the writer reports it
		}
		return RE::BSEventNotifyControl::kContinue;
	}

private:
	SessionWriter& _writer;
	KillTracker _kills;  // the death sink only
};

}  // namespace

bool RegisterEventSinks(SessionWriter& writer) noexcept
{
	try {
		// Never freed: the event sources keep a raw pointer for the life of the game.
		auto* const sinks = new Sinks(writer);
		bool ok = true;
		if (auto* const holder = RE::ScriptEventSourceHolder::GetSingleton()) {
			holder->AddEventSink<RE::TESDeathEvent>(sinks);
			holder->AddEventSink<RE::TESHitEvent>(sinks);
		} else {
			spdlog::error("events: no ScriptEventSourceHolder, kills and hits not recorded");
			ok = false;
		}
		if (auto* const ui = RE::UI::GetSingleton()) {
			ui->AddEventSink<RE::MenuOpenCloseEvent>(sinks);
		} else {
			spdlog::error("events: no UI, loading screens not recorded");
			ok = false;
		}
		if (ok)
			spdlog::info("events: death, hit and menu sinks registered");
		return ok;
	} catch (...) {
		return false;
	}
}

}  // namespace sr
