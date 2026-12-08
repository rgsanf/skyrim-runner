cmake_minimum_required(VERSION 3.21)

project(SkyrimRunner VERSION 0.1.0 LANGUAGES CXX)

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

# The plugin itself. Later tasks add a second, CommonLib-free test target here.
add_library(SkyrimRunner SHARED src/main.cpp)
target_compile_features(SkyrimRunner PRIVATE cxx_std_23)
target_link_libraries(SkyrimRunner PRIVATE CommonLibSSE::CommonLibSSE)
target_precompile_headers(SkyrimRunner PRIVATE src/PCH.h)
set_target_properties(SkyrimRunner PROPERTIES PREFIX "")
