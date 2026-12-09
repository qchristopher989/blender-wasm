# Mobile and AI control bridge

Status: browser UI bridge and native Python command-queue source implemented; Blender WASM compilation, runtime tests, and device tests still required.

## Why this is the first slice

The browser runtime already hosts the real Blender canvas and exposes Emscripten's Module, but the current integration does not expose a verified same-process bpy execution or scene-inspection API. This change therefore does not pretend that Python execution is available. It establishes a small UI control surface and a native command-queue path for a trusted same-page browser agent. The native path is source-implemented but is not yet present in a rebuilt browser binary.

## Current implementation

`demo/src/mobile_workspace.js`:

- Adds a touch-friendly control dock on narrow or coarse-pointer screens.
- Provides large buttons for Undo, Redo, Move, Rotate, Scale, Edit Mode, Python Console, Save, and Cancel.
- Dispatches keyboard events to the existing Blender canvas, rather than creating a second scene or a simulated editor.
- Exposes `window.__BLENDER_AI_BRIDGE__` with `getStatus`, `press`, `runAction`, and `runSequence` methods.
- Reports its capability boundary explicitly. It exposes `executePython` and `pollResults` when the loaded Blender binary includes the native bridge; structured scene inspection is still unavailable.

This bridge is intended for a trusted browser agent operating in the same page. It is not a network API, does not contain provider credentials, and must not be made remotely callable without a separate authentication and permission design.

## Native execution path: source-level findings

The Blender fork's current source exposes a viable scheduling seam, but this is not implemented or runtime-verified yet:

1. `BLI_timer.hh` provides `BLI_timer_register` and `BLI_timer_execute`. Timer callbacks are executed by Blender's own timer system.
2. `wm_event_system.cc` calls `BLI_timer_execute()` from `wm_event_timers_execute(bContext *C)`, which is reached during `wm_event_do_notifiers`. Immediately before timer execution, Blender sets the first window as the active context window, then clears it afterward.
3. `BPY_extern_run.hh` declares `BPY_run_string_exec(bContext *C, const char *imports[], const char *expr)`. The implementation in `bpy_interface_run.cc` establishes Blender's Python context and GIL, runs the script, and restores the context.
4. `bpy_interface.cc` explicitly returns early from `BPY_context_update` when called from a non-main thread. This confirms that calling bpy from an arbitrary worker thread is not a safe bridge design.

### Intended architecture

The first native queue implementation is now committed in the owned Blender fork at `source/blender/windowmanager/intern/wm_event_system.cc`. It uses `wm_event_timers_execute(bContext *C)` as the execution seam and does not retain a `bContext *` across frames.

- Export a small native enqueue entry point for JavaScript. It validates request size/type and copies data into owned memory; it must not call bpy or mutate Blender UI/database state.
- The release linker script uses `-sPROXY_TO_PTHREAD=1`. Blender's `main()` therefore runs on a pthread worker, separate from the browser UI thread.
- The existing `demo/src/main.js` already calls native `EMSCRIPTEN_KEEPALIVE` functions through `Module.ccall` for filesystem operations. That gives this bridge a simpler, source-consistent seam: an exported enqueue function can run on the browser thread, validate and copy the request into a bounded queue protected by a mutex, and return immediately. It must not touch Blender context, Python, or scene data.
- Because `PROXY_TO_PTHREAD=1` runs Blender's `main()` and event loop on a pthread, `wm_event_timers_execute(bContext *C)` can drain that shared queue on Blender's runtime thread and invoke `BPY_run_string_exec(C, ...)` with the live context. This avoids an additional Emscripten runtime-thread proxy hop; the queue is the cross-thread handoff. Keep each event-loop drain bounded so browser interaction remains responsive.
- `blender_web_ai_poll_result` returns a packed request ID and success bit from a bounded result queue. The first version reports completion/failure only; it does not capture Python stdout/stderr or return scene data. Structured scene data needs a separate JSON result channel.
- Use data-oriented bpy access for scene inspection and edits wherever possible. The event-loop hook has a minimal window context, not a guaranteed active area/region; context-sensitive operators must not be assumed to work without an explicit valid context.
- Clear queued work and invalidate pending results safely during shutdown. File loads also need a policy for commands that were queued against the previous scene.
- Keep the command surface narrow. Add allowlisted operations and explicit confirmation for destructive, external-file, or bulk actions. Do not expose unrestricted remote Python execution.

The Blender timer API remains useful for future scheduled/background tasks, but the event-loop hook is the better first bridge seam because it already receives the live `bContext *`. This is a source-grounded design direction, not a claim that the bridge is already working. The queue and result transport are implemented in source but remain uncompiled and untested. Mutex behavior under the WASM pthread build, Python execution, queue lifecycle, and file-load behavior must be verified before this is treated as working.

## Next implementation milestones

1. Verify UI control: run the Vite production build, launch the WASM Blender build, and confirm each dock action reaches Blender on desktop Safari/Chrome and iPad Safari. Synthetic keyboard events may be filtered by some browser or runtime paths; if so, replace this transport rather than claiming it works.
2. Implement the native main-thread queue and event-loop integration described above, then compile the Blender WASM target.
3. Add structured, bounded scene/object summaries from the same runtime, with stable IDs and explicit error handling.
4. Publish only verified operations to a browser-agent protocol (including WebMCP where supported); keep a narrow allowlist and require confirmation for destructive or file-writing actions.
5. Add contextual, touch-sized controls and a natural language task surface after the native bridge is proven. The AI must operate the real Blender scene and return observable results, not a generated mockup.

## Reference implementations

- gessa-ai/blender-web demonstrates a substantial Blender-to-WebAssembly WebGPU port, with a pinned source revision, a web platform layer, and a conformance/deferral ledger: https://github.com/gessa-ai/blender-web
- Blender Web Agent demonstrates browser-side bpy/scene tools over a WebMCP surface: https://blenderweb.lfvr.workers.dev/

These are implementation references, not dependencies. This repository remains an independent fork and does not automatically track either project.

## Verification ledger

| Check | Status |
|---|---|
| Mobile dock module added and imported | Committed on feature branch |
| Blender event-loop context and Python API path | Verified in source; not yet integrated |
| Blender Python string-execution API | Verified in source; not yet integrated |
| UI action mapping reviewed against current Blender shortcuts | Source-level review only |
| JavaScript/Vite production build | Not run |\n| Blender WASM compile with native bridge | Not run |\n| Native enqueue / execute / poll round trip | Not run |
| Desktop browser keyboard-event test | Not run |
| iPad Safari touch test | Not run |
| Same-process Python execution | Not implemented |
| Structured scene inspection | Not implemented |
