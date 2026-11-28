# Rendering

## LLM Agent streaming

Long agent responses are rendered incrementally into the outline as the bridge
streams them. The render path is deliberately kept cheap: a long response is
many rows, and it is repainted on every streamed chunk, so naive full re-writes
burn CPU, lag the tab, and starve background tabs.

### The flow

The bridge streams JSON text events over a WebSocket. The plugin accumulates
the response, and a throttled repaint writes the response rows. `setLine`
persists the row and emits `lineChanged`, which triggers the outline repaint.

### Problems this design fixes

- **CPU burn**: the original repaint rewrote every response row on every tick.
  Now only rows whose text actually changed since the last repaint are
  written, tracked in a `renderedLines` snapshot.
- **Work after the LLM is done**: repaints were chained on an unbounded
  promise queue, and completion awaited the whole chain, so the plugin kept
  doing full-row writes long after the bridge sent `done`. Now at most one
  render runs at a time; a render requested while one is in flight is
  coalesced into a single re-render of the latest text when the in-flight one
  settles. Scheduling is cancelled once the run is finished, and the final
  render waits for the in-flight render before writing the last state (response,
  status line, resume node).
- **Slow visible tab, starved hidden tab**: in a visible tab the throttle
  still batches rapid chunks (75 ms), but each repaint is now cheap. In a
  hidden tab, `setTimeout` is throttled to about a second, which starved the
  outline of updates; hidden tabs render immediately instead, which is safe
  because each render only touches changed rows.
- **Lost data when the tab freezes or crashes**: pending timers and in-flight
  state were lost when the tab went away. `visibilitychange` (to hidden) and
  `pagehide` listeners now flush pending renders, so the last known state is
  written before the tab freezes or vanishes. They are removed when the run
  completes.

### Limits

A real crash (tab killed, OS reclaim) cannot be caught client-side — no
JavaScript runs. The flush guarantees the last known state is written before
the tab goes away, but anything in flight beyond that is lost; the durable part
is the state persisted before the flush.
