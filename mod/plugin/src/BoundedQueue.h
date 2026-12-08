#pragma once
// Pure, CommonLib-free: shared by the plugin and the unit tests.
#include <cstddef>
#include <cstdint>
#include <utility>
#include <vector>

namespace sr {

// Fixed-capacity FIFO. Storage is allocated once, up front, so Push never allocates
// (the game thread pushes). When full, Push drops the oldest entry and counts it.
// Not thread-safe: the owner holds a lock around every call.
template <class T>
class BoundedQueue
{
public:
	explicit BoundedQueue(std::size_t capacity) : _buf(capacity ? capacity : 1) {}

	void Push(const T& v)
	{
		if (_size == _buf.size()) {
			_head = (_head + 1) % _buf.size();  // drop the oldest
			--_size;
			++_dropped;
		}
		_buf[(_head + _size) % _buf.size()] = v;
		++_size;
	}

	// Appends every entry, oldest first, to out and empties the queue. With out's
	// capacity reserved up front this doesn't allocate either.
	void DrainTo(std::vector<T>& out)
	{
		out.reserve(out.size() + _size);
		for (std::size_t i = 0; i < _size; ++i)
			out.push_back(_buf[(_head + i) % _buf.size()]);
		_head = 0;
		_size = 0;
	}

	[[nodiscard]] std::size_t Size() const noexcept { return _size; }
	[[nodiscard]] std::size_t Capacity() const noexcept { return _buf.size(); }

	// Entries dropped since the last call.
	std::uint64_t TakeDropped() noexcept { return std::exchange(_dropped, 0); }

private:
	std::vector<T> _buf;
	std::size_t _head{ 0 };
	std::size_t _size{ 0 };
	std::uint64_t _dropped{ 0 };
};

}  // namespace sr
