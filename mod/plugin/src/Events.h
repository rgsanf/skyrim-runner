#pragma once

namespace sr {

class SessionWriter;

// Registers the death, hit and menu sinks (game thread, at kDataLoaded). Each sink
// checks a few pointers, stamps the time and pushes an event; it never logs, formats
// or touches a file, and nothing it does can throw into the game. Returns false if a
// source was missing (logged).
bool RegisterEventSinks(SessionWriter& writer) noexcept;

}  // namespace sr
