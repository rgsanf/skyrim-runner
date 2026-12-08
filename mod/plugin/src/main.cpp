#include "PCH.h"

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
            std::error_code ec;
            std::filesystem::create_directories(dir, ec);
            // spdlog is built with SPDLOG_WCHAR_TO_UTF8_SUPPORT: file names are UTF-8.
            const auto utf8 = (dir / L"SkyrimRunner.log").u8string();
            auto sink = std::make_shared<spdlog::sinks::basic_file_sink_mt>(
                std::string(reinterpret_cast<const char*>(utf8.data()), utf8.size()), true);
            auto logger = std::make_shared<spdlog::logger>("SkyrimRunner", std::move(sink));
            logger->set_pattern("[%Y-%m-%d %H:%M:%S.%e] [%l] %v");
            logger->set_level(spdlog::level::info);
            logger->flush_on(spdlog::level::info);
            spdlog::set_default_logger(std::move(logger));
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
