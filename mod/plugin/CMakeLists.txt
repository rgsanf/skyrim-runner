cmake_minimum_required(VERSION 3.21)

project(SkyrimRunner VERSION 0.2.0 LANGUAGES CXX)

# The plugin's version lives in the project() line above: main.cpp gets it as compile
# definitions and build-mod.ps1 reads it from that line. vcpkg.json's version-string
# has to match it.
file(READ "${CMAKE_CURRENT_SOURCE_DIR}/vcpkg.json" SKYRIMRUNNER_VCPKG_JSON)
string(JSON SKYRIMRUNNER_VCPKG_VERSION GET "${SKYRIMRUNNER_VCPKG_JSON}" "version-string")
if(NOT SKYRIMRUNNER_VCPKG_VERSION STREQUAL PROJECT_VERSION)
    message(FATAL_ERROR "vcpkg.json version-string is ${SKYRIMRUNNER_VCPKG_VERSION}, but the project version is ${PROJECT_VERSION}: set both to the same version")
endif()

set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>DLL")

# CommonLibVR (alandtse, ng branch), pinned to an exact commit. spdlog, DirectXTK
# and rapidcsv come from the vcpkg manifest next to this file.
include(FetchContent)
set(BUILD_TESTS OFF CACHE BOOL "" FORCE)
FetchContent_Declare(
    CommonLibVR
    GIT_REPOSITORY https://github.com/alandtse/CommonLibVR.git
    GIT_TAG 645723cf22c207e648db86b7170429eada48bad6
    GIT_SHALLOW FALSE
)
FetchContent_MakeAvailable(CommonLibVR)

# Pure, CommonLib-free code shared by the plugin and the unit tests: line formats,
# config.ini parsing, the bounded queue, the log throttle, the session file writer,
# the volume boost's DSP and XAPO (std + Win32) and the belt drive's decisions.
add_library(SkyrimRunnerFormat STATIC src/Format.cpp src/SessionWriter.cpp src/PeakLimiter.cpp src/BoostXapo.cpp src/BeltDrive.cpp)
target_compile_features(SkyrimRunnerFormat PUBLIC cxx_std_23)
target_include_directories(SkyrimRunnerFormat PUBLIC src)
target_link_libraries(SkyrimRunnerFormat PUBLIC ole32)

# The plugin itself.
add_library(SkyrimRunner SHARED src/main.cpp src/Sampler.cpp src/Events.cpp src/Volume.cpp src/GodMode.cpp src/Helper.cpp src/Status.cpp src/BeltDriver.cpp)
target_compile_features(SkyrimRunner PRIVATE cxx_std_23)
target_link_libraries(SkyrimRunner PRIVATE SkyrimRunnerFormat CommonLibSSE::CommonLibSSE)
target_compile_definitions(SkyrimRunner PRIVATE
    SKYRIMRUNNER_VERSION_MAJOR=${PROJECT_VERSION_MAJOR}
    SKYRIMRUNNER_VERSION_MINOR=${PROJECT_VERSION_MINOR}
    SKYRIMRUNNER_VERSION_PATCH=${PROJECT_VERSION_PATCH})
target_precompile_headers(SkyrimRunner PRIVATE src/PCH.h)
set_target_properties(SkyrimRunner PROPERTIES PREFIX "")

# Unit tests: doctest plus the pure code only (no CommonLib, no PCH).
option(SKYRIMRUNNER_TESTS "Build the SkyrimRunnerTests exe" ON)
if(SKYRIMRUNNER_TESTS)
    find_package(doctest CONFIG REQUIRED)
    find_package(spdlog CONFIG REQUIRED)
    enable_testing()
    add_executable(SkyrimRunnerTests tests/FormatTests.cpp tests/WriterTests.cpp tests/BoostXapoTests.cpp tests/PeakLimiterTests.cpp tests/HelperTests.cpp tests/EventTests.cpp tests/BeltDriveTests.cpp)
    # shell32: CommandLineToArgvW, which checks the helper's command line.
    # spdlog: LogFile.h, which opens the plugin's log.
    target_link_libraries(SkyrimRunnerTests PRIVATE SkyrimRunnerFormat doctest::doctest shell32 spdlog::spdlog)
    if(MSVC)
        target_compile_options(SkyrimRunnerTests PRIVATE /utf-8)
    endif()
    add_test(NAME SkyrimRunnerTests COMMAND SkyrimRunnerTests)
endif()
