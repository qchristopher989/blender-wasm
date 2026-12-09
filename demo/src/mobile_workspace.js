/**
 * Mobile touch controls and a deliberately narrow browser-agent control bridge.
 *
 * This layer provides touch-friendly keyboard controls and a narrow same-page
 * browser-agent bridge. When the matching native Blender build is loaded, it
 * can enqueue Python scripts for execution on Blender's event-loop thread.
 * Structured scene inspection is a separate milestone.
 */
const canvas = document.getElementById("canvas");
let nextRequestId = 1;
let runtimeInitialized = false;
let nativeBridgeAvailable = false;

const keyCodes = {
  Tab: 9, Enter: 13, Escape: 27, " ": 32, Home: 36,
  ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39,
  F4: 115, F5: 116, z: 90, Z: 90, g: 71, G: 71,
  r: 82, R: 82, s: 83, S: 83,
};

function dispatchKey(key, modifiers = {}) {
  if (!canvas || !runtimeInitialized || !window.Module || !window.Module.ccall) {
    return { ok: false, error: "Blender is not running yet." };
  }

  const code = keyCodes[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
  const eventInit = {
    key,
    code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
    keyCode: code,
    which: code,
    bubbles: true,
    cancelable: true,
    composed: true,
    ctrlKey: !!modifiers.ctrl,
    metaKey: !!modifiers.meta,
    shiftKey: !!modifiers.shift,
    altKey: !!modifiers.alt,
  };

  canvas.focus({ preventScroll: true });
  canvas.dispatchEvent(new KeyboardEvent("keydown", eventInit));
  canvas.dispatchEvent(new KeyboardEvent("keyup", eventInit));
  return { ok: true };
}

const actions = {
  undo: () => dispatchKey("z", { ctrl: true }),
  redo: () => dispatchKey("z", { ctrl: true, shift: true }),
  move: () => dispatchKey("g"),
  rotate: () => dispatchKey("r"),
  scale: () => dispatchKey("s"),
  editMode: () => dispatchKey("Tab"),
  save: () => dispatchKey("s", { ctrl: true }),
  escape: () => dispatchKey("Escape"),
  frameAll: () => dispatchKey("Home"),
  pythonConsole: () => {
    const a = dispatchKey("F4", { shift: true });
    return a;
  },
};

/**
 * Same-origin browser agents may use this object through page evaluation.
 * The API is intended only for a trusted same-page agent. Python execution is
 * privileged; do not expose this object as an unauthenticated network endpoint.
 */
window.__BLENDER_AI_BRIDGE__ = Object.freeze({
  version: "0.2.0",
  onRuntimeInitialized() {
    runtimeInitialized = true;
    /* Detect the native bridge at startup instead of reporting keyboard-only
     * until the first Python command is submitted. A zero result is the
     * expected "queue empty" response; a missing export throws. */
    try {
      window.Module.ccall("blender_web_ai_poll_result", "number", [], []);
      nativeBridgeAvailable = true;
    } catch (error) {
      nativeBridgeAvailable = false;
    }
  },
  getStatus() {
    return {
      runtimeReady: runtimeInitialized,
      canvasAvailable: !!canvas,
      controlLevel: nativeBridgeAvailable ? "blender-python" : "blender-ui-keyboard",
      pythonExecution: nativeBridgeAvailable,
      sceneInspection: false,
      note: nativeBridgeAvailable
        ? "Python execution is available through Blender's event loop. Structured scene inspection is not connected yet."
        : "Keyboard-level control only until the native Python bridge is present in the loaded Blender build.",
    };
  },
  press(key, modifiers) {
    return dispatchKey(String(key), modifiers || {});
  },
  runAction(name) {
    const action = actions[String(name)];
    return action ? action() : { ok: false, error: "Unsupported action." };
  },
  executePython(script) {
    if (typeof script !== "string" || !script.trim()) {
      return { ok: false, error: "A non-empty Python script is required." };
    }
    if (!runtimeInitialized || !window.Module || !window.Module.ccall) {
      return { ok: false, error: "Blender is not running yet." };
    }
    const requestId = nextRequestId;
    nextRequestId = nextRequestId >= 1073741823 ? 1 : nextRequestId + 1;
    try {
      const code = window.Module.ccall(
        "blender_web_ai_enqueue",
        "number",
        ["number", "string"],
        [requestId, script],
      );
      if (code !== 0) {
        const errors = {
          "-1": "Invalid request.",
          "-2": "Python script is empty or exceeds 32 KiB.",
          "-3": "Blender's command queue is full.",
        };
        return { ok: false, error: errors[String(code)] || ("Native bridge error " + code + ".") };
      }
      nativeBridgeAvailable = true;
      return { ok: true, requestId, queued: true };
    } catch (error) {
      return {
        ok: false,
        error: "The loaded Blender build does not expose the native Python bridge.",
      };
    }
  },
  pollResults() {
    if (!nativeBridgeAvailable || !window.Module || !window.Module.ccall) return [];
    const results = [];
    try {
      for (let i = 0; i < 32; i++) {
        const packed = window.Module.ccall("blender_web_ai_poll_result", "number", [], []);
        if (!packed) break;
        results.push({
          requestId: Math.floor(packed / 2),
          success: (packed & 1) === 1,
        });
      }
    } catch (error) {
      nativeBridgeAvailable = false;
    }
    return results;
  },
  runSequence(steps) {
    if (!Array.isArray(steps)) return { ok: false, error: "steps must be an array." };
    const results = [];
    for (const step of steps) {
      if (typeof step === "string") {
        results.push(dispatchKey(step));
      } else if (step && typeof step.key === "string") {
        results.push(dispatchKey(step.key, step.modifiers || {}));
      } else if (step && typeof step.action === "string" && actions[step.action]) {
        results.push(actions[step.action]());
      } else {
        return { ok: false, results, error: "Invalid sequence step." };
      }
      if (results[results.length - 1]?.ok === false) return { ok: false, results };
    }
    return { ok: true, results };
  },
});

const mobileStyle = document.createElement("style");
mobileStyle.textContent = `
  .blender-mobile-dock { display: none; }
  @media (max-width: 1100px), (pointer: coarse) {
    .blender-mobile-dock {
      position: fixed;
      z-index: 10000;
      left: 50%;
      bottom: max(10px, env(safe-area-inset-bottom));
      transform: translateX(-50%);
      display: flex;
      align-items: center;
      gap: 6px;
      width: max-content;
      max-width: calc(100vw - 16px);
      padding: 7px;
      overflow-x: auto;
      overscroll-behavior-x: contain;
      border: 1px solid rgba(255,255,255,.18);
      border-radius: 16px;
      background: rgba(25,25,27,.94);
      box-shadow: 0 4px 24px rgba(0,0,0,.28);
      -webkit-overflow-scrolling: touch;
      scrollbar-width: none;
      touch-action: pan-x;
    }
    .blender-mobile-dock::-webkit-scrollbar { display: none; }
    .blender-mobile-control {
      flex: 0 0 auto;
      min-width: 48px;
      min-height: 48px;
      padding: 8px 10px;
      border: 1px solid #555;
      border-radius: 11px;
      background: #343438;
      color: #fff;
      font: 600 12px/1.2 system-ui, sans-serif;
      white-space: nowrap;
      touch-action: manipulation;
    }
    .blender-mobile-control:active {
      background: #e87d0d;
      border-color: #e87d0d;
    }
    .blender-mobile-control:focus-visible {
      outline: 3px solid #f7a13a;
      outline-offset: 2px;
    }
    .blender-mobile-status {
      display: none;
      flex: 0 0 auto;
      max-width: 180px;
      padding: 0 8px;
      color: #ffd1aa;
      font: 12px/1.3 system-ui, sans-serif;
    }
    .blender-mobile-dock[data-status] .blender-mobile-status {
      display: block;
    }
  }
`;
document.head.appendChild(mobileStyle);

function addMobileDock() {
  if (document.getElementById("blender-mobile-dock")) return;

  const dock = document.createElement("nav");
  dock.id = "blender-mobile-dock";
  dock.className = "blender-mobile-dock";
  dock.setAttribute("aria-label", "Blender touch controls");

  const controls = [
    ["undo", "Undo", "↶"],
    ["redo", "Redo", "↷"],
    ["move", "Move", "Move"],
    ["rotate", "Rotate", "Rotate"],
    ["scale", "Scale", "Scale"],
    ["editMode", "Edit mode", "Edit"],
    ["pythonConsole", "Python console", "Python"],
    ["save", "Save", "Save"],
    ["escape", "Cancel", "Esc"],
  ];

  for (const [action, label, text] of controls) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "blender-mobile-control";
    button.textContent = text;
    button.setAttribute("aria-label", label);
    button.title = label;
    button.addEventListener("click", () => {
      const result = actions[action]();
      if (!result.ok) {
        dock.dataset.status = result.error;
        window.setTimeout(() => { delete dock.dataset.status; }, 2600);
      }
    });
    dock.appendChild(button);
  }

  const status = document.createElement("span");
  status.className = "blender-mobile-status";
  status.setAttribute("aria-live", "polite");
  status.textContent = "Touch controls";
  dock.appendChild(status);
  document.body.appendChild(dock);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", addMobileDock, { once: true });
} else {
  addMobileDock();
}
