#include "PCH.h"

#include "LogFile.h"

#include <ShlObj.h>

using namespace std::literals;

// SKSE VR 2.0.12 loads plugins through SKSEPlugin_Query and SKSEPlugin_Load;
// SKSEPluginInfo exports both Query and the version block (Skyrim VR 1.4.15).
SKSEPluginInfo(
    .Version = REL::Version{ 0, 1, 0, 0 },
    .Name = "SkyrimRunner"sv,
    .Author = "Ryan Sanford"sv,
    .StructCompatibility = SKSE::StructCompatibility::Independent,
    .RuntimeCompatibility = { REL::Version{ 1, 4, 15, 0 } })

namespace
{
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
                spdlog::set_default_logger(std::move(logger));
            }
        } catch (...) {
        }
    }

    void OnMessage(SKSE::MessagingInterface::Message* message)
    {
        try {
            if (message && message->type == SKSE::MessagingInterface::kDataLoaded) {
                spdlog::info("data loaded");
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
        spdlog::info("SkyrimRunner 0.1.0 loaded");
        if (const auto* messaging = SKSE::GetMessagingInterface()) {
            messaging->RegisterListener(OnMessage);
        }
    } catch (...) {
    }
    return true;
}
