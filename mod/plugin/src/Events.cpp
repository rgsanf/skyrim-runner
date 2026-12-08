#include "Events.h"

#include "SessionWriter.h"

namespace sr {

namespace {

class Sinks final :
	public RE::BSTEventSink<RE::TESDeathEvent>,
	public RE::BSTEventSink<RE::TESHitEvent>,
	public RE::BSTEventSink<RE::MenuOpenCloseEvent>
{
public:
	explicit Sinks(SessionWriter& writer) noexcept : _writer(writer) {}

	// Every death sends two events: dying (dead == false) at the killing blow, then
	// dead (dead == true) once the actor has finished dying. Only the first counts, so
	// a kill is counted once, at the moment it happened.
	RE::BSEventNotifyControl ProcessEvent(const RE::TESDeathEvent* e, RE::BSTEventSource<RE::TESDeathEvent>*) override
	{
		try {
			if (e && !e->dead) {
				const RE::TESObjectREFR* const player = RE::PlayerCharacter::GetSingleton();
				if (player && e->actorKiller.get() == player && e->actorDying.get() != player)
					_writer.PushEvent(EventKind::Kill, UnixNowMs());
			}
		} catch (...) {
			_writer.NoteGameThreadException();  // no logging in a sink: the writer reports it
		}
		return RE::BSEventNotifyControl::kContinue;
	}

	RE::BSEventNotifyControl ProcessEvent(const RE::TESHitEvent* e, RE::BSTEventSource<RE::TESHitEvent>*) override
	{
		try {
			if (e) {
				const RE::TESObjectREFR* const player = RE::PlayerCharacter::GetSingleton();
				const RE::TESObjectREFR* const target = e->target.get();
				if (player && target && e->cause.get() == player && target != player &&
					target->Is(RE::FormType::ActorCharacter))
					_writer.PushEvent(EventKind::Hit, UnixNowMs());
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
