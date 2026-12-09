# Native WebGL 2 compatibility audit

Status: first CPU fallback is committed in the owned Blender source fork but not yet compiled. The native WebGL 2 backend is not implemented.

## Scope

The browser platform layer already exists in the pinned Blender source fork:

- `GHOST_SystemWeb` owns browser input callbacks and the page's canvas.
- `GHOST_WindowWeb` represents the single browser window.
- The existing OpenGL configuration creates `GHOST_ContextWink`, which runs Mesa OpenGL through Wink on WebGPU.
- The existing WebGPU configuration does not create a GHOST OpenGL context; its GPU backend acquires and presents through its own WebGPU device.

The direct smoke test in `smoke/webgl2_triangle.c` deliberately bypasses Wink and creates an Emscripten WebGL 2 context using GLES 3.0. It proves only the browser graphics API path, not Blender compatibility.

## Confirmed blockers

### 1. The existing OpenGL backend requires desktop GL 4.3

In `source/blender/gpu/opengl/gl_backend.cc`, the platform is marked unsupported when `epoxy_gl_version() < 43`. It also rejects platforms that do not expose:

- At least 12 shader-storage-buffer binding locations, checking vertex, fragment, and compute stages.
- `GL_ARB_shader_draw_parameters`.
- `GL_ARB_clip_control`.

WebGL 2 is based on OpenGL ES 3.0. It does not provide desktop GL 4.3 compute shaders, shader-storage buffers, shader draw parameters, or clip control. These are hard compatibility gaps, not missing context flags.

### 2. Blender's OpenGL shader generator emits GLSL 4.30

In `source/blender/gpu/opengl/gl_shader.cc`, the generated shader preamble hardcodes `#version 430`. WebGL 2 requires GLSL ES 3.00. A port needs a separate shader target and systematic translation/rewrites for language and resource-binding differences. Merely changing the version string would not be sufficient.

### 3. Compute and storage buffers are used by the backend

The existing GL backend calls `glDispatchCompute` in `gl_compute.cc`. `gl_storage_buffer.cc` uses `GL_SHADER_STORAGE_BUFFER`, shader-storage bindings, buffer copies, and persistent mapping/synchronization paths.

WebGL 2 has no native compute shader or SSBO API. A working port would need to:
- Replace selected compute workloads with CPU implementations, or
- Re-express selected workloads using render-to-texture / transform-feedback techniques, or
- Use a different backend such as the existing WebGPU backend.

This needs a call-site inventory; it cannot safely be solved by stubbing the missing GL functions.

### 4. Browser context lifecycle is different

The browser GHOST window currently creates Wink contexts for OpenGL, including offscreen contexts that share GL objects. Blender's WebGPU path instead uses a single device and returns no-op secondary GHOST contexts.

A WebGL port likely needs one actual WebGL context, no-op secondary contexts, and strict control over which thread owns WebGL calls. This must be reconciled with Blender's GL context activation, shader compilation, render, and worker-thread assumptions before integrating it.

## Initial compute-shader inventory

A source-tree inventory of the pinned Blender revision found:

- 18 compute shader programs under `source/blender/draw/intern/shaders`, including draw-command generation, visibility/resource finalization, curves, and subdivision.
- 15 compute shader programs under `source/blender/compositor/shaders`, including inpaint, keying, mask-to-SDF, Kuwahara, summed-area tables, and preview.
- Additional compute-related code in EEVEE precomputation and GPU Python/sequencer paths.

This is an initial filename-based inventory, not yet a complete runtime call graph. It does establish that compute is used across major viewport/drawing, subdivision, and compositor systems; replacing it with CPU or texture passes is a substantial compatibility project, not a single fallback switch.

## Existing fallbacks worth reusing

Some OpenGL features already have optional paths. For example, direct-state-access operations in the GL backend can fall back to bind-based calls when DSA support is unavailable. These are promising compatibility wins, but they do not solve the hard requirements above.

### 5. The GPU backend is a larger abstraction than a window/context

Blender's `GPUBackend` interface owns compute dispatch and allocators for batches, fences, framebuffers, index buffers, pixel buffers, queries, shaders, textures, uniform/storage buffers, and vertex buffers. A standalone WebGL 2 backend would need to implement that interface, or the existing OpenGL backend would need a deliberate GLES compatibility port. Replacing only `GHOST_ContextWink` would leave the backend's API and shader assumptions unchanged.

## Recommended architecture

1. Keep the existing WebGPU backend as the full browser backend while it remains the route with the broadest chance of preserving Blender functionality.
2. Keep the native WebGL 2 smoke target isolated; it must not silently switch the production build away from WebGPU.
3. Treat WebGL 2 as a separate, reduced-capability backend experiment, not as a drop-in replacement for Wink or WebGPU.
4. Before touching Blender source, inventory every GPU compute shader and storage-buffer consumer used by the startup UI, viewport, Workbench, EEVEE, compositor, and Cycles display paths.
5. Establish a small end-to-end Blender path (window, basic shader, vertex/index buffers, framebuffer, input, resize, present) before attempting broad rendering features.

## Verification ledger

| Item | Status |
|---|---|
| Browser GHOST system and window identified | Source inspected |
| Existing Wink path distinguished from native WebGL | Source inspected |
| Direct WebGL 2 smoke source and Make targets committed | Committed; not compiled yet |
| GL 4.3 / SSBO / compute / extension requirements identified | Source inspected |
| GLSL 4.30 generator requirement identified | Source inspected |
| Native WebGL 2 Blender backend | Not implemented |
| Full Blender WebGL 2 build | Not attempted |
| Browser runtime verification | Not run |

## External API references

- Emscripten's OpenGL guide documents its WebGL-friendly GLES 2.0/3.0 subset and the `MIN_WEBGL_VERSION` / `MAX_WEBGL_VERSION` settings: https://emscripten.org/docs/porting/multimedia_and_graphics/OpenGL-support.html
- MDN describes WebGL 2 as providing much of the OpenGL ES 3.0 feature set: https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext
- Khronos identifies compute shaders as an OpenGL ES 3.1 addition: https://www.khronos.org/news/press/khronos-releases-opengl-es-3.1-specification
- The GLSL ES 3.1 change list explicitly identifies compute shaders and shader-storage buffer objects as additions over GLSL ES 3.0: https://registry.khronos.org/OpenGL/specs/es/3.1/GLSL_ES_Specification_3.10.withchanges.pdf

These references support the API-version boundary. The Blender-specific requirements above were verified directly in the pinned source tree.

## Repository boundary

This audit concerns only the user's `blender-wasm` integration fork and the pinned source revision in the user's `blender` fork. It does not sync upstream and does not modify the Blender source fork.


## Pinned-revision runtime trace: basic Workbench viewport

This section was checked against the exact source revision pinned by this repository:
`qchristopher989/blender@fe16888d9e1e5eee3070535a221dd9ae2d671a77`.
It supersedes any assumptions drawn from newer Blender main-branch code.

### What Workbench itself does

In the pinned `source/blender/draw/engines/workbench/workbench_engine.cc`:

- Meshes are converted to draw batches and added to opaque or transparent mesh passes.
- The frame draw sequence is framebuffer clear, opaque pass, transparent pass, transparent-depth pass, volume pass, outline pass, depth-of-field pass, and anti-aliasing pass.
- Workbench's own `end_sync()` only pushes the material buffer.
- This pinned Workbench implementation has no Gaussian-splat radiance handoff. That call exists in newer source revisions and is not a dependency of our pinned revision.

This is encouraging: the Workbench rendering stages are largely conventional raster passes. Optional effects and object types can be progressively disabled or ported.

### The shared Draw Manager is the actual compute blocker

The pinned revision does, however, make compute a core dependency before Workbench can reliably render:

1. `draw_manager.cc::Manager::end_sync()` unconditionally binds the resource-finalization compute shader, binds three storage buffers, dispatches it, and issues a shader-storage memory barrier. The manager seeds a null/identity resource during `begin_sync()`, so the workload is not safely avoided just because the scene has no mesh objects.
2. `draw_view.cc::View::compute_visibility()` clears a visibility storage buffer and, when `do_visibility_` is enabled, dispatches the visibility compute shader. `Manager::submit()` ensures visibility before submitting a non-empty `PassMain`.
3. `draw_command.cc` contains a compute-based multi-draw command-generation path. Its exact activation conditions still need to be mapped to the Workbench pass types before deciding whether it can be bypassed in a minimal WebGL 2 profile.
4. `View::compute_procedural_bounds()` is another compute path used for procedural view bounds; it is not established as part of the minimum Workbench mesh path.

Therefore, a WebGL 2 port cannot simply turn off compositor, EEVEE, or advanced Workbench effects and expect basic solid mode to work. At minimum, the shared resource-finalization and visibility stages need WebGL 2-compatible implementations.

### Feasible fallback direction

The most promising first compatibility slice is a **CPU-driven Draw Manager path**, not an attempt to emulate compute shaders with WebGL 2:

- CPU resource finalization: compute the per-object derived resource data from the existing CPU-side matrices, bounds, and info records, then upload the finalized buffers.
- CPU visibility: frustum-test object bounds on the CPU and populate the visibility buffer, or temporarily bypass culling and mark all resources visible for a correctness-first prototype.
- CPU draw-command construction: determine whether the existing pass command data can be emitted directly as WebGL 2 draw calls without the compute-generated indirect multi-draw path.
- Keep the normal Workbench raster shaders and framebuffer passes as a later shader/API port; this fallback only removes the first compute dependency chain.

The "mark all visible" option is a diagnostic fallback, not a production culling strategy. It can increase draw work and must preserve the existing resource indexing and multi-view semantics.

### Revised priority

| Subsystem | Basic Workbench priority | WebGL 2 approach |
|---|---|---|
| Resource finalization | Required shared path | CPU implementation / buffer upload |
| View visibility | Required for normal pass submission when enabled | CPU frustum culling; temporary all-visible diagnostic mode |
| Multi-draw command generation | Activation conditions still being traced | CPU command generation or direct per-draw submission |
| Workbench opaque mesh pass | Core viewport | Port raster shaders and vertex formats |
| Transparency, shadows, outlines, DoF, AA | Optional for first viewport milestone | Defer or add incrementally |
| EEVEE and compositor compute workloads | Not required for a Workbench-only milestone | Defer |
| Subdivision / curves / sculpt compute paths | Feature-dependent | Defer or CPU/texture alternatives |

## Updated verification ledger

| Item | Status |
|---|---|
| Exact pinned Workbench source inspected | Complete |
| Workbench frame pass sequence identified | Complete |
| Workbench-specific Gaussian-splat dependency | Not present in pinned revision |
| Shared Draw Manager resource-finalization compute dependency | Confirmed in pinned revision |
| Shared visibility compute dependency | Confirmed in pinned revision |
| Multi-draw compute activation conditions | Confirmed for main-pass prototypes |
| CPU fallback design | Proposed; not implemented or tested |


### Multi-draw compute path: activation confirmed

The pinned Workbench passes use the Draw Manager's optimized main-pass abstraction. In the pinned `draw_pass.hh`, `PassMain` is the main-pass type backed by `DrawMultiBuf`; `PassSortable` derives from `PassMain`, so Workbench's transparent sortable passes inherit the same command-buffer strategy.

In `draw_command.cc::DrawMultiBuf::generate_commands()`, the CPU first prepares group metadata and GPU batch parameters. When `prototype_count_ > 0`, it then binds group, visibility, prototype, command, and resource-ID storage buffers and dispatches `DRW_shader_draw_command_generate`. It follows with a shader-storage barrier and converts the command buffer for indirect drawing.

The same file also contains `DrawCommandBuf::generate_commands()`, a CPU-side command finalization path that fills and uploads resource IDs without that compute dispatch. This is a concrete reuse candidate for a reduced WebGL 2 mode, but it is not a drop-in replacement yet: the pass type selection, resource-ID layout, view visibility, and final draw submission semantics must remain consistent.

The pinned `draw_view.cc::View::compute_visibility()` also confirms that visibility can be disabled by `do_visibility_`; when disabled, the visibility buffer is cleared to all-ones and the compute dispatch is skipped. Workbench does not override the default in its `View` construction, so normal Workbench uses the default `true` setting; the all-visible diagnostic mode is an explicit opt-out, not the current default.

### Updated minimum compute dependency chain

For a normal Workbench main pass, the confirmed shared chain is:

1. `Manager::end_sync()`: resource-finalization compute dispatch.
2. `Manager::submit(PassMain, View)`: ensures view visibility; when `do_visibility_` is true, `View::compute_visibility()` dispatches compute.
3. `PassMain` / `PassSortable`: `DrawMultiBuf` can dispatch compute to generate indirect multi-draw commands when there are prototypes.

This means the first WebGL 2 milestone should not begin by rewriting Workbench's shading effects. It should isolate and replace these shared Draw Manager compute stages, then validate one mesh in Workbench solid mode.


### Default visibility state and CPU translation complexity

The pinned `draw_view.hh` initializes `do_visibility_` to `true`. Workbench constructs its view with the default constructor settings, so the normal Workbench path does not automatically bypass the visibility compute shader. The public `visibility_test(false)` switch exists, and `compute_visibility()` then leaves the cleared visibility words set to all-visible, but using that switch would still leave resource finalization and multi-draw command generation to solve.

The resource-finalization shader was also inspected. Its work is deterministic per resource and is a realistic CPU-port candidate: transform the local bounding-box origin and axes into world space, derive the bounding sphere and inner radius, handle negative scale and degenerate axes, and normalize the object-coordinate transform values. This is more contained than porting a general compute pipeline, though the CPU implementation must match Blender's math and data layouts exactly.

The visibility shader is a separate per-resource frustum test against the inscribed sphere, bounding sphere, and oriented box for each view. A CPU implementation can reuse equivalent intersection logic, but it must preserve multi-view bit packing and disabled-view handling.

The multi-draw generation shader is the most complex of the three: it compacts visible instances, separates front-facing and back-facing groups, builds indirect draw commands, and writes per-instance resource IDs. A first correctness-oriented WebGL 2 implementation may instead use CPU-generated individual draw commands and forego batching, but that requires a deliberate pass backend path and must account for inverted transforms and any custom IDs.

This narrows the work into three discrete tasks rather than a generic "port compute" effort:
1. CPU resource finalization.
2. CPU visibility / all-visible diagnostic option.
3. CPU direct draw-command generation replacing the `DrawMultiBuf` compute/indirect path for the minimal profile.

## First CPU fallback implementation (source committed; not yet built)

The first Draw Manager fallback has now been added to the owned Blender source fork:

- Source commit: `186e68991b75acf72aa714e66d662ad868d51d64`
- File: `source/blender/draw/intern/draw_manager.cc`
- Compile-time gate: `WITH_DRAW_MANAGER_CPU_RESOURCE_FINALIZE`
- The CPU routine mirrors `draw_resource_finalize_comp.glsl`: transformed bounds corners, bounding sphere, inner-sphere radius, negative-scale handling, degenerate-scale rejection, and normalized object-coordinate transform values.
- In the flagged build, CPU finalization happens before the existing host buffers are uploaded. The resource-finalization compute dispatch is omitted only in that flagged build.
- Without the flag, the original GPU upload and compute-dispatch path remains unchanged.

The `blender-wasm` Makefile now pins the Blender source fork to that exact source commit and provides an isolated `blender-gl-cpu-finalize` build target. This target uses the existing Wink/OpenGL build environment as an intermediate compile/runtime checkpoint; it is explicitly not a native WebGL 2 Blender backend.

**Verification status:** source and Makefile changes are committed and fetched back for inspection. The new build has not been compiled or run. No browser-render verification has been performed. The next gate is compile the isolated CPU-finalize build, correct any C++/format issues, then compare its Workbench output against the unchanged GPU path. Native WebGL 2 still requires the separate GLES 3.0 backend and shader compatibility work described above.

## Conservative Workbench visibility checkpoint (source committed; not yet built)

A second narrowly scoped diagnostic fallback has been added in the owned Blender source fork:

- Source commit: `1b48c671659aed0afd25b763e1b2d63294dbb89a`
- File: `source/blender/draw/engines/workbench/workbench_engine.cc`
- Under `WITH_DRAW_MANAGER_CPU_RESOURCE_FINALIZE`, Workbench calls `view_.visibility_test(false)`.
- Blender's existing visibility buffer is initialized to all ones, so this preserves a conservative all-visible mask and skips the visibility compute dispatch. It deliberately does **not** perform CPU frustum culling; objects outside the view may still be submitted.
- The normal build path is unchanged. The wasm Makefile now pins this newer source revision.

The isolated build target was also corrected: CMake now configures into `$(BLENDER_GL_BUILD)`, matching the selected Ninja directory, and the experimental Ninja command no longer suppresses build failures with `|| true`.

**Verification remains pending:** these changes have been committed and fetched back, but no compile or runtime test has been performed. Draw-command generation still has its own compute dispatch and is the next major Workbench blocker.

## Draw-command generation: CPU fallback boundary identified

The next blocker is more than replacing one compute dispatch. The current `DrawMultiBuf` path:
- Builds host-side `DrawGroup` and `DrawPrototype` records.
- Uses compute to compact visible prototypes into two indirect commands per group (negative-scale and normal-facing).
- Writes a resource-ID stream, including per-view IDs and optional custom IDs.
- Executes those commands through `GPU_batch_draw_indirect`.

There is an existing CPU command generator for `PassSimple` (`DrawCommandBuf::finalize_commands`), but it is not a drop-in for `PassMain`/Workbench: those passes use `DrawMultiBuf` and rely on grouping, visibility, front-face partitioning, and indirect execution.

A WebGL 2 route must address **both** command generation and command execution:
1. Generate the resource-ID stream on the CPU from the existing host-side prototypes/groups, preserving negative-scale partitioning, multi-view encoding, and custom IDs.
2. Replace indirect execution with direct instanced draws, while preserving the base-instance/resource-ID addressing semantics. WebGL 2 lacks the desktop indirect-draw and base-instance features used by this path, so this is also a GPU abstraction/backend change—not just a CPU loop.

The all-visible diagnostic mode makes a first Workbench test simpler, but it does not solve this execution boundary. No speculative DrawMulti changes have been committed yet.


## Direct-draw execution: base-instance semantics confirmed

The next execution boundary has now been traced through Blender's GPU abstraction and OpenGL backend at the current owned source fork revision.

- `GPU_batch_draw_advanced(batch, vertex_first, vertex_count, instance_first, instance_count)` forwards `instance_first` to `Batch::draw()`. The public API documentation describes it as the start of instance-rate vertex attributes; it is not, by itself, a portable WebGL 2 resource-ID offset mechanism.
- `GLBatch::draw()` implements this argument using desktop OpenGL `glDrawElementsInstancedBaseVertexBaseInstance` or `glDrawArraysInstancedBaseInstance`. Those base-instance entry points are not available in WebGL 2.
- `DrawMulti::execute()` currently issues one or two indirect draws per group, using the generated indirect command buffer. The two partitions preserve inverted/negative-scale front-face behavior.
- `DrawMultiBuf::generate_commands()` computes each group's prefix-sum start, derives batch vertex/index parameters, and sizes a resource-ID stream that also accounts for view count and optional custom IDs.
- The existing `DrawCommandBuf::finalize_commands()` path explicitly documents the resource-ID workaround as a storage buffer plus `gl_InstanceID`; it fills a CPU-side resource-ID array. However, it asserts that the source batch has one instance-rate draw instance and it is designed for `PassSimple`, not a drop-in replacement for Workbench `PassMain`.

### Consequence for a WebGL 2 implementation

A correctness-first WebGL 2 path cannot simply call `GPU_batch_draw_advanced()` with the resource-ID buffer offset and assume the desktop behavior carries over. The backend currently relies on a base-instance draw API to establish that offset. WebGL 2's `gl_InstanceID` starts at zero for each draw, so a shader-side resource-ID lookup needs an explicit per-draw base offset supplied through a WebGL 2-compatible mechanism (for example, a uniform) or a different resource-addressing design.

The next implementation design must therefore cover all of the following together:

1. CPU generation of visible resource IDs and group draw metadata.
2. Direct non-indirect WebGL 2 draw submission.
3. An explicit per-draw resource-ID base offset that replaces desktop base-instance behavior.
4. Preservation of per-view resource-ID encoding, optional custom IDs, and negative-scale/front-face partitioning.
5. Shader compatibility for the resource-ID lookup path; changing only the C++ draw call is insufficient.

No code change has been made for this boundary yet. This is a traced compatibility requirement, not a claim that the WebGL 2 draw path is implemented.

**Verification status:** source inspection only. No compilation, browser rendering, or WebGL 2 runtime test has been performed.


### Shader-side resource-ID lookup traced

The resource-ID lookup is centralized in `source/blender/draw/intern/shaders/draw_model_lib.glsl`:

- Vertex shaders read `res_id_buf[gpu_BaseInstance + gl_InstanceID]`, or the equivalent `res_id_with_custom_id_buf` when custom IDs are enabled.
- The resulting resource ID is then used by shared helpers such as `drw_resource_id()`, `drw_modelmat()`, and `drw_modelinv()`.
- Fragment/library shader stages receive the resource ID through the existing varying interface.

This confirms the exact compatibility seam: the WebGL 2 profile needs to replace the vertex-stage `gpu_BaseInstance` contribution with a per-draw offset that WebGL 2 can express, while leaving the resource-ID buffer layout and downstream model-matrix lookups intact. A candidate is a dedicated per-draw integer uniform added to the resource-ID shader create-info and used in the shared lookup expression. That candidate still needs validation against Blender's shader-create-info system, all affected shaders, and the backend uniform binding conventions before implementation.

This is preferable to rewriting every Workbench material shader independently because the lookup is centralized in a shared shader library. It does not, however, remove the need to implement CPU command generation and preserve the custom-ID and multi-view buffer layouts.
