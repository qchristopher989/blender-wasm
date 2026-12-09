# Mobile and AI control bridge

Status: first UI-control slice implemented; browser build and device testing still required.

## Why this is the first slice

The browser runtime already hosts the real Blender canvas and exposes Emscripten's Module, but the current integration does not expose a verified same-process bpy execution or scene-inspection API. This change therefore does not pretend that Python execution is available. It establishes a small, explicit control surface that a same-page browser agent can use today.

## Current implementation

demo/src/mobile_workspace.js:

- Adds a touch-friendly control dock on narrow or coarse-pointer screens.
- Provides large buttons for Undo, Redo, Move, Rotate, Scale, Edit Mode, Python Console, Save, and Cancel.
- Dispatches keyboard events to the existing Blender canvas, rather than creating a second scene or a simulated editor.
- Exposes window.__BLENDER_AI_BRIDGE__ with getStatus, press, runAction, and runSequence methods.
- Reports its capability boundary explicitly: keyboard-level UI control only; no bpy execution and no scene inspection yet.

This bridge is intended for a trusted browser agent operating in the same page. It is not a network API, does not contain provider credentials, and must not be made remotely callable without a separate authentication and permission design.

## Next implementation milestones

1. Verify UI control: run the Vite production build, launch the WASM Blender build, and confirm each dock action reaches Blender on desktop Safari/Chrome and iPad Safari. Synthetic keyboard events may be filtered by some browser or runtime paths; if so, replace this transport rather than claiming it works.
2. Native Python bridge: add a Blender-side command queue that executes on Blender's Python-owning thread. Do not call CPython or bpy directly from the browser UI thread or a random pthread.
3. Scene inspection: expose structured, bounded scene/object summaries from the same runtime, with stable IDs and explicit error handling.
4. Agent tool surface: publish only verified operations to a browser-agent protocol (including WebMCP where supported); keep a narrow allowlist and require confirmation for destructive or file-writing actions.
5. Mobile-first workflow: add contextual, touch-sized controls and a natural language task surface after the native bridge is proven. The AI must operate the real Blender scene and return observable results, not a generated mockup.

## Reference implementations

- gessa-ai/blender-web demonstrates a substantial Blender-to-WebAssembly WebGPU port, with a pinned source revision, a web platform layer, and a conformance/deferral ledger: https://github.com/gessa-ai/blender-web
- Blender Web Agent demonstrates browser-side bpy/scene tools over a WebMCP surface: https://blenderweb.lfvr.workers.dev/

These are implementation references, not dependencies. This repository remains an independent fork and does not automatically track either project.

## Verification ledger

| Check | Status |
|---|---|
| Mobile dock module added and imported | Committed on feature branch |
| UI action mapping reviewed against current Blender shortcuts | Source-level review only |
| JavaScript/Vite production build | Not run |
| Desktop browser keyboard-event test | Not run |
| iPad Safari touch test | Not run |
| Same-process Python execution | Not implemented |
| Structured scene inspection | Not implemented |