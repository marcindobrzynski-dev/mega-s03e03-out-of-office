---
status: accepted
---
# One FIFO queue, instant pickup, two attempts per issue

The runner acknowledges every new issue on the next poll, then works issues one at a time in arrival order, with no priorities, because parallel builds would collide on the same code and the same deploy. An issue waiting for the owner's `/answer` leaves the queue and re-enters it when the answer appears. A failed attempt discards uncommitted changes and re-queues the issue; after the second failure the issue gets a `live: ✗` ship line and a ❌ comment, and the queue moves on.
