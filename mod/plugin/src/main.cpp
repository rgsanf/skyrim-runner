#include "PCH.h"

#include "BeltDriver.h"
#include "Events.h"
#include "Format.h"
#include "GodMode.h"
#include "Helper.h"
#include "LoadSequence.h"
#include "LogFile.h"
#include "Sampler.h"
#include "SessionWriter.h"
#include "Status.h"
#include "Volume.h"

#include <ShlObj.h>
#include <corecrt_startup.h>

#include <fstream>
#include <optional>
#include <thread>

using namespace std::literals;

// The plugin's version: CMakeLists.txt's project(VERSION), passed in as compile
// definitions, so it's set in one place.
#if !defined(SKYRIMRUNNER_VERSION_MAJOR) || !defined(SKYRIMRUNNER_VERSION_MINOR) || !defined(SKYRIMRUNNER_VERSION_PATCH)
#    error "SKYRIMRUNNER_VERSION_MAJOR, _MINOR and _PATCH come from CMakeLists.txt (project VERSION)"
#endif
#define SKYRIMRUNNER_STRINGIZE_(x) #x
#define SKYRIMRUNNER_STRINGIZE(x) SKYRIMRUNNER_STRINGIZE_(x)

// SKSE VR 2.0.12 loads plugins through SKSEPlugin_Query and SKSEPlugin_Load;
// SKSEPluginInfo exports both Query and the version block (Skyrim VR 1.4.15).
SKSEPluginInfo(
    .Version = REL::Version{ SKYRIMRUNNER_VERSION_MAJOR, SKYRIMRUNNER_VERSION_MINOR, SKYRIMRUNNER_VERSION_PATCH, 0 },
    .Name = "SkyrimRunner"sv,
    .Author = "Ryan Sanford"sv,
    .StructCompatibility = SKSE::StructCompatibility::Independent,
    .RuntimeCompatibility = { REL::Version{ 1, 4, 15, 0 } })

namespace
{
    // "major.minor.patch", as in the session file's start line and the log.
    constexpr std::string_view kPluginVersion = SKYRIMRUNNER_STRINGIZE(SKYRIMRUNNER_VERSION_MAJOR) "." SKYRIMRUNNER_STRINGIZE(
        SKYRIMRUNNER_VERSION_MINOR) "." SKYRIMRUNNER_STRINGIZE(SKYRIMRUNNER_VERSION_PATCH);

    // Set once at kDataLoaded and never freed: nothing of ours is destroyed at
    // exit, so no destructor can join a thread or wait on a lock then.
    std::atomic<sr::SessionWriter*> g_writer{ nullptr };
    // The log sink, kept alive for good, for the exit paths' try-lock writes.
    logfile::PathFileSink* g_logSink = nullptr;

    // <Documents>\My Games\Skyrim VR\SKSE\SkyrimRunner\ (TRACKER_DIR)
    std::filesystem::path TrackerDir()
    {
        PWSTR documents = nullptr;
        if (FAILED(SHGetKnownFolderPath(FOLDERID_Documents, 0, nullptr, &documents)) || !documents) {
            if (documents) {
                CoTaskMemFree(documents);
            }
            return {};
        }
        std::filesystem::path dir{ documents };
        CoTaskMemFree(documents);
        return dir / L"My Games" / L"Skyrim VR" / L"SKSE" / L"SkyrimRunner";
    }

    // Any failure here leaves logging as a no-op; it never reaches the game.
    void InitLog()
    {
        try {
            const auto dir = TrackerDir();
            if (dir.empty()) {
                return;
            }
            if (auto logger = logfile::Open(dir / L"SkyrimRunner.log")) {
                if (!logger->sinks().empty()) {
                    if (auto sink = std::dynamic_pointer_cast<logfile::PathFileSink>(logger->sinks().front())) {
                        g_logSink = sink.get();
                        static auto* const keep = new std::shared_ptr<logfile::PathFileSink>(std::move(sink));
                        (void)keep;
                    }
                }
                spdlog::set_default_logger(std::move(logger));
            }
        } catch (...) {
        }
    }

    // ---- The end line on a clean quit -------------------------------------------
    //
    // Route 1, _crt_atexit: SkyrimVR.exe uses the UCRT DLL (it imports exit and
    // _crt_atexit from api-ms-win-crt-runtime), so exit() runs the process-wide
    // atexit table. A function registered there runs on the game's main thread
    // inside exit(), when WinMain returns after Quit, before ExitProcess: every
    // thread is still alive and the loader lock isn't held. It runs ahead of the
    // game destructors registered before it (see RegisterAtExit).
    // Route 2, DLL_PROCESS_DETACH with lpReserved != null (ExitProcess): the
    // fallback if exit() was skipped (_exit) or route 1 found the writer mid-write
    // and the writer died before finishing. Other threads are already gone,
    // possibly holding locks, and the loader lock is held.
    //
    // Neither route can run while the game is still running. Both only use
    // atomics, a stack buffer, one WriteFile and try-locks: no join, no wait, no
    // heap. The first to claim the file writes the end line; the other does
    // nothing. Neither runs on a crash or a TerminateProcess; the helper's 5-minute
    // rule covers those.
    enum class ExitRoute { AtExit, ProcessDetach };

    std::string_view ExitLogLine(ExitRoute route, sr::EndResult result) noexcept
    {
        const bool atExit = route == ExitRoute::AtExit;
        switch (result) {
        case sr::EndResult::Written:
            return atExit ? "[exit] end line written in exit() (route: _crt_atexit)\n"sv
                          : "[exit] end line written at DLL_PROCESS_DETACH (route: process detach)\n"sv;
        case sr::EndResult::WriteFailed:
            return atExit ? "[exit] end line write failed in exit()\n"sv
                          : "[exit] end line write failed at DLL_PROCESS_DETACH\n"sv;
        case sr::EndResult::Pending:
            return atExit ? "[exit] end line left to the writer thread (busy or file not open) in exit()\n"sv
                          : "[exit] end line not written: session file busy or not open at DLL_PROCESS_DETACH\n"sv;
        case sr::EndResult::AlreadyEnded:
            return atExit ? "[exit] end line already written (seen in exit())\n"sv
                          : "[exit] end line already written (seen at DLL_PROCESS_DETACH)\n"sv;
        }
        return {};
    }

    void EndAtExit(ExitRoute route) noexcept
    {
        auto* const writer = g_writer.load();
        if (!writer) {
            return;  // tracking never started (no kDataLoaded)
        }
        const auto result = writer->WriteEndNow(sr::UnixNowMs());
        if (g_logSink) {
            g_logSink->TryWriteRaw(ExitLogLine(route, result));
        }
    }

    void __cdecl OnCrtExit()
    {
        // Registered more than once (see RegisterAtExit): only the first call acts.
        static std::atomic<bool> ran{ false };
        if (ran.exchange(true)) {
            return;
        }
        EndAtExit(ExitRoute::AtExit);
    }

    // exit() runs the table last-in, first-out, so the latest registration runs
    // ahead of every game destructor registered before it (function-local statics
    // the game first uses while loading). Registering again after each load keeps
    // us ahead of those. Game thread only; capped so the table can't grow unbounded.
    bool RegisterAtExit() noexcept
    {
        static int registrations = 0;
        if (registrations >= 64) {
            return true;
        }
        if (_crt_atexit(OnCrtExit) != 0) {
            return false;
        }
        ++registrations;
        return true;
    }

    void RegisterExitRoutes()
    {
        if (RegisterAtExit()) {
            spdlog::info("exit route for the end line: _crt_atexit (inside exit(), game main thread, "
                         "re-registered after each load), with DLL_PROCESS_DETACH as the fallback");
        } else {
            spdlog::warn("exit route for the end line: _crt_atexit registration failed; DLL_PROCESS_DETACH only");
        }
    }

    // ---- Tracking ----------------------------------------------------------------

    void WriterLog(sr::LogLevel level, std::string_view message)
    {
        if (level == sr::LogLevel::Warn) {
            spdlog::warn("{}", message);
        } else {
            spdlog::info("{}", message);
        }
    }

    // Game thread, at kDataLoaded. Creates the writer (its thread does all file
    // I/O), then the event sinks and the sampler. Everything is leaked on purpose.
    void StartTracking()
    {
        static bool started = false;
        if (started) {
            return;
        }
        started = true;

        const auto dir = TrackerDir();
        if (dir.empty()) {
            spdlog::error("no Documents folder: not tracking");
            return;
        }
        auto* const writer = new sr::SessionWriter(dir / L"sessions", sr::UnixNowMs(), std::string(kPluginVersion), WriterLog);
        g_writer.store(writer);
        if (!writer->StartThread()) {
            spdlog::error("session writer thread did not start: not tracking");
            return;
        }
        if (!sr::RegisterEventSinks(*writer)) {
            spdlog::error("events: sink registration failed; kills, hits or loading screens are not recorded this session");
        }
        auto* const sampler = new sr::Sampler(*writer);
        if (sampler->Start()) {
            spdlog::info("sampler started (1 s period)");
        } else {
            spdlog::error("sampler did not start: no position samples this session");
        }
    }

    // ---- The helper and its status messages --------------------------------------------
    //
    // Game thread, at kDataLoaded: creates the launcher and starts the status poller.
    // The poller's thread does all of the helper-side work (status.json, the mutex
    // check, CreateProcessW); the game thread only ever shows a notification. Both are
    // leaked on purpose, like the sampler.
    void StartHelper()
    {
        static bool started = false;
        if (started) {
            return;
        }
        started = true;

        try {
            const auto dir = TrackerDir();
            if (dir.empty()) {
                spdlog::error("no Documents folder: the helper isn't launched and no status messages show");
                return;
            }
            auto* const launcher = new sr::HelperLauncher(dir);
            auto* const poller = new sr::StatusPoller(dir, *launcher);
            if (poller->Start()) {
                spdlog::info("status poller started (status.json every 2 s, helper check every 60 s)");
            } else {
                spdlog::error("status poller did not start: no helper launch and no status messages this session");
            }
        } catch (const std::exception& e) {
            spdlog::error("helper: start failed: {}", e.what());
        }
    }

    // Game thread, at kDataLoaded: the belt drive's thread (it reads the helper's belt
    // block; the game-thread work is its SKSE tasks). Leaked on purpose, like the sampler.
    void StartBeltDriver()
    {
        static bool started = false;
        if (started) {
            return;
        }
        started = true;

        try {
            auto* const driver = new sr::BeltDriver();
            if (driver->Start()) {
                spdlog::info("belt driver started (belt block every 250 ms)");
            } else {
                spdlog::error("belt driver did not start: the belt won't move the character this session");
            }
        } catch (const std::exception& e) {
            spdlog::error("belt driver: start failed: {}", e.what());
        }
    }

    // ---- config.ini, read off the game thread on each load event ----------------------
    //
    // Each load event (kDataLoaded, kPostLoadGame, kNewGame) takes a number and
    // starts a short-lived worker thread. The worker reads config.ini once, parses
    // every [game] setting from that one read (fmt_::GameSettings) and hands them back
    // with SKSE's task interface. The task applies them on the game thread, where the
    // XAudio2 calls and the god-mode flag stay serialised with the game. No file is
    // read on the game thread. The volume boost applies on every load event; god mode
    // only on those that loaded a game (kPostLoadGame that succeeded, kNewGame), not
    // at kDataLoaded, which fires at the main menu.
    // Workers can finish out of order (back-to-back kDataLoaded and kPostLoadGame):
    // g_loads drops a result older than one already applied, so the last load event
    // wins.

    sr::LoadSequence g_loads;  // game thread only: OnLoadEvent and the apply task

    // Never throws, so the catch blocks of noexcept functions can call it: all the
    // formatting happens inside its own try.
    void LogConfigError(std::string_view message, const char* detail = nullptr) noexcept
    {
        try {
            if (detail) {
                spdlog::error("config.ini: {} ({})", message, detail);
            } else {
                spdlog::error("config.ini: {}", message);
            }
        } catch (...) {
        }
    }

    // Worker thread. TRACKER_DIR\config.ini (formats section 3), read through a wide
    // path. nullopt if it's missing, unreadable or over 64 KB: the defaults apply.
    // Never throws; an exception is logged.
    std::optional<std::string> ReadConfigIni() noexcept
    {
        try {
            const auto dir = TrackerDir();
            if (dir.empty()) {
                return std::nullopt;
            }
            std::ifstream in(dir / L"config.ini", std::ios::in | std::ios::binary);
            if (!in) {
                return std::nullopt;
            }
            std::string text;
            char buf[4096];
            while (in.read(buf, sizeof buf), in.gcount() > 0) {
                text.append(buf, static_cast<std::size_t>(in.gcount()));
                if (text.size() > 64 * 1024) {
                    return std::nullopt;
                }
            }
            if (in.bad()) {
                return std::nullopt;
            }
            return text;
        } catch (const std::exception& e) {
            LogConfigError("read failed", e.what());
        } catch (...) {
            LogConfigError("read failed", "unknown exception");
        }
        return std::nullopt;
    }

    // Game thread (an SKSE task): applies one load event's settings unless a later
    // load event's are already applied. gameLoaded: the event loaded a game.
    void ApplySettings(std::uint64_t load, bool gameLoaded, const fmt_::GameSettings& settings) noexcept
    {
        try {
            if (!g_loads.Accept(load)) {
                spdlog::info("config.ini settings of load event {} dropped: a later load event's are already applied", load);
                return;
            }
            sr::ApplyVolumeBoost(settings.volumeBoost);
            sr::BeltDriver::SetEnabled(settings.beltDrives);
            sr::BeltDriver::SetSpeedScale(settings.beltSpeedScale);
            sr::BeltDriver::SetSpeedTest(settings.beltSpeedTest);
            if (gameLoaded) {
                sr::EnsureGodMode(settings.godMode);
            }
        } catch (...) {
        }
    }

    // Worker thread, one per load event: the only config.ini read for that event.
    void ReadSettingsWorker(std::uint64_t load, bool gameLoaded) noexcept
    {
        try {
            const auto ini = ReadConfigIni();
            if (!ini) {
                spdlog::info("config.ini missing or unreadable: using the defaults");
            }
            const std::string_view text = ini ? std::string_view(*ini) : std::string_view{};
            const auto settings = fmt_::ParseGameSettings(text);
            for (const auto& warning : fmt_::GameSettingsWarnings(text)) {
                spdlog::warn("{}", warning);  // a value set but not understood: the default applies
            }
            const auto* const tasks = SKSE::GetTaskInterface();
            if (!tasks) {
                LogConfigError("no SKSE task interface; this load event's settings were not applied");
                return;
            }
            tasks->AddTask([load, gameLoaded, settings]() { ApplySettings(load, gameLoaded, settings); });
        } catch (const std::exception& e) {
            LogConfigError("worker failed; this load event's settings were not applied", e.what());
        } catch (...) {
            LogConfigError("worker failed; this load event's settings were not applied", "unknown exception");
        }
    }

    // Game thread, on kDataLoaded, kPostLoadGame and kNewGame. Reads no file.
    void OnLoadEvent(bool gameLoaded)
    {
        const auto load = g_loads.Next();
        try {
            std::thread(ReadSettingsWorker, load, gameLoaded).detach();  // short-lived; nothing waits for it
        } catch (const std::exception& e) {
            LogConfigError("the worker thread did not start; this load event's settings were not applied", e.what());
        }
    }

    void OnMessage(SKSE::MessagingInterface::Message* message)
    {
        try {
            if (!message) {
                return;
            }
            switch (message->type) {
            case SKSE::MessagingInterface::kDataLoaded:
                spdlog::info("data loaded");
                StartTracking();
                StartHelper();
                StartBeltDriver();
                OnLoadEvent(false);  // the main menu: no game loaded yet
                break;
            case SKSE::MessagingInterface::kSaveGame:
                sr::BeltDriver::OnPreSave();  // no save file holds the belt's speed change
                break;
            case SKSE::MessagingInterface::kPreLoadGame:
                sr::Sampler::SetGameLoaded(false);
                break;
            case SKSE::MessagingInterface::kPostLoadGame: {
                // data is the load's success flag, cast to a pointer.
                const bool loaded = message->data != nullptr;
                sr::Sampler::SetGameLoaded(loaded);
                if (loaded) {
                    sr::BeltDriver::OnPostLoad();  // undo the save's SpeedMult change, if any
                }
                RegisterAtExit();
                OnLoadEvent(loaded);
                break;
            }
            case SKSE::MessagingInterface::kNewGame:
                sr::Sampler::SetGameLoaded(true);
                sr::BeltDriver::OnPostLoad();
                RegisterAtExit();
                OnLoadEvent(true);
                break;
            default:
                break;
            }
        } catch (...) {
        }
    }
}

SKSEPluginLoad(const SKSE::LoadInterface* skse)
{
    try {
        SKSE::Init(skse, { .log = false });
        InitLog();
        spdlog::info("SkyrimRunner {} loaded", kPluginVersion);
        RegisterExitRoutes();
        if (const auto* messaging = SKSE::GetMessagingInterface()) {
            messaging->RegisterListener(OnMessage);
        }
        sr::BeltDriver::RegisterCoSave();
    } catch (...) {
    }
    return true;
}

// lpReserved != null means the process is exiting (ExitProcess), not a FreeLibrary.
extern "C" BOOL WINAPI DllMain(HINSTANCE, DWORD reason, LPVOID reserved)
{
    if (reason == DLL_PROCESS_DETACH && reserved != nullptr) {
        EndAtExit(ExitRoute::ProcessDetach);
    }
    return TRUE;
}
