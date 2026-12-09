# Native WebGL 2 compatibility audit

Status: source audit in progress. No Blender source files have been changed for a WebGL port.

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
