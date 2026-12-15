# Queue Management Behavior

## State Model (`client/src/store/playerStore.js`)

Each queued item receives a unique `queueItemId` (`qi-<trackId>-<seq>`) independently of its track identifier (`externalId` or `dbId`), allowing duplicate songs in the same queue without React key collisions or ambiguous removals.

Key store fields:

- `queue`: active ordered array of normalized tracks.
- `originalQueue`: unshuffled snapshot preserved for deterministic Shuffle restoration.
- `queueIndex`: zero-based pointer to `currentTrack` (`-1` when queue is empty).
- `queueHistory`: up to 25 recently played items in the current session.
- `queueSource`: descriptive origin (`Search: "..."`, `Playlist: ...`, `Saved tracks`, `YouTube Queue`, or `Illustrative session`).
- `shuffle`: boolean (`false` by default).
- `repeatMode`: `'off' | 'queue' | 'one'`.

## Supported Operations

| Action                             | Behavior                                                                                                                         |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `playNow(track, options)`          | Replaces active queue (or loads surrounding search/playlist list at `track`'s index) and starts playback.                        |
| `playNext(track)`                  | Inserts `track` immediately after `queueIndex`.                                                                                  |
| `addToQueue(track)`                | Appends `track` to the end of `queue` (initializes queue if empty).                                                              |
| `removeFromQueue(queueItemId)`     | Removes item; adjusts `queueIndex` if earlier, or advances cleanly if removing the active track.                                 |
| `reorderQueue(fromIndex, toIndex)` | Moves item via accessible Up/Down controls and keeps `queueIndex` pointed at `currentTrack`.                                     |
| `clearUpcoming()`                  | Removes all tracks after `queueIndex` while preserving the active track.                                                         |
| `toggleShuffle()`                  | Shuffles only upcoming tracks after `queueIndex` while keeping the current track in place; turning off restores `originalQueue`. |
| `cycleRepeat()`                    | Cycles `'off' -> 'queue' -> 'one'`.                                                                                              |

## Track Completion & Failure Transitions

1. Completion deduplication: `completedInstanceId` prevents the same `playbackInstanceId` from triggering `handleTrackEnded()` twice.
2. `repeatMode === 'one'`: resets active listening accumulator and reloads the current track at `0s`.
3. `repeatMode === 'queue'` at end of list: wraps back to index `0`.
4. `repeatMode === 'off'` at end of list: playback stops cleanly (`ended`).
5. Unavailable tracks & loop protection: non-retryable player errors (`2`, `100`, `101`, `150`) advance to the next track only up to `min(queue.length, 5)` consecutive failures, halting cleanly with an alert banner rather than entering an infinite skip loop.
