#pragma once

// No CommonLib types: the unit-test target can reuse this.

#include <spdlog/details/null_mutex.h>
#include <spdlog/sinks/base_sink.h>
#include <spdlog/spdlog.h>

#include <filesystem>
#include <fstream>
#include <memory>
#include <mutex>
#include <string_view>

namespace logfile
{
    // spdlog's own file sink takes a narrow filename (the ANSI code page unless
    // SPDLOG_WCHAR_FILENAMES is defined, which would change filename_t for the
    // compiled spdlog library). This sink opens a std::filesystem::path, which is
    // wide on Windows, so non-ASCII folders work. It flushes after every line.
    class PathFileSink final : public spdlog::sinks::base_sink<std::mutex>
    {
    public:
        explicit PathFileSink(const std::filesystem::path& file) :
            _out(file, std::ios::out | std::ios::trunc | std::ios::binary) {}

        [[nodiscard]] bool is_open() const { return _out.is_open(); }

        // Exit paths only: writes text as-is (no timestamp, the caller adds the
        // newline) if no other thread holds the sink right now. Never waits, so a
        // thread that died holding the lock at process exit can't hang the game.
        bool TryWriteRaw(std::string_view text) noexcept
        {
            try {
                std::unique_lock lock(mutex_, std::try_to_lock);
                if (!lock.owns_lock() || !_out.is_open()) {
                    return false;
                }
                _out.write(text.data(), static_cast<std::streamsize>(text.size()));
                _out.flush();
                return !_out.fail();
            } catch (...) {
                return false;
            }
        }

    protected:
        void sink_it_(const spdlog::details::log_msg& msg) override
        {
            spdlog::memory_buf_t formatted;
            formatter_->format(msg, formatted);
            _out.write(formatted.data(), static_cast<std::streamsize>(formatted.size()));
            _out.flush();
        }

        void flush_() override { _out.flush(); }

    private:
        std::ofstream _out;
    };

    // Keeps the last launch's log, so a crashed session's log survives one relaunch:
    // renames <stem><ext> to <stem>.1<ext> (SkyrimRunner.log to SkyrimRunner.1.log),
    // replacing an older one. False if there's no log yet or the rename failed (a
    // folder in the way, the file held open without delete sharing); then Open just
    // empties the log as before. Never throws.
    inline bool KeepPrevious(const std::filesystem::path& file) noexcept
    {
        try {
            std::error_code ec;
            if (!std::filesystem::is_regular_file(file, ec)) {
                return false;
            }
            auto name = file.stem();
            name += ".1";
            name += file.extension();
            const auto previous = file.parent_path() / name;
            std::filesystem::rename(file, previous, ec);  // MSVC: MoveFileExW with MOVEFILE_REPLACE_EXISTING
            return !ec;
        } catch (...) {
            return false;
        }
    }

    // Creates the directory, keeps the last launch's log (KeepPrevious) and opens the
    // log empty. Returns nullptr on any failure; never throws.
    inline std::shared_ptr<spdlog::logger> Open(const std::filesystem::path& file, const char* name = "SkyrimRunner") noexcept
    {
        try {
            std::error_code ec;
            std::filesystem::create_directories(file.parent_path(), ec);
            KeepPrevious(file);  // a failure leaves the old log to be emptied, as before
            auto sink = std::make_shared<PathFileSink>(file);
            if (!sink->is_open()) {
                return nullptr;
            }
            auto logger = std::make_shared<spdlog::logger>(name, std::move(sink));
            logger->set_pattern("[%Y-%m-%d %H:%M:%S.%e] [%l] %v");
            logger->set_level(spdlog::level::info);
            logger->flush_on(spdlog::level::info);
            return logger;
        } catch (...) {
            return nullptr;
        }
    }
}
