/* SPDX-License-Identifier: GPL-2.0-or-later */

/* Minimal native WebGL 2 proof for the pinned Emscripten toolchain.
 * This deliberately uses GLES 3.0/WebGL 2 directly: no Wink, Mesa, WebGPU,
 * WebGPU translation layer, or desktop-GL compatibility emulation.
 *
 * This validates only the browser context and basic GLES 3.0 rendering path.
 * It does NOT establish that Blender's OpenGL 4.3 backend is WebGL 2 compatible.
 */

#include <stdio.h>
#include <string.h>

#include <GLES3/gl3.h>
#include <emscripten.h>
#include <emscripten/html5.h>

static void report_failure(const char *message)
{
  EM_ASM({
    document.title = "WEBGL2 FAIL";
    window.__SMOKE_DONE__ = {ok: false, message: UTF8ToString($0)};
  }, message);
}

static GLuint compile_shader(GLenum type, const char *source)
{
  GLuint shader = glCreateShader(type);
  glShaderSource(shader, 1, &source, NULL);
  glCompileShader(shader);

  GLint compiled = GL_FALSE;
  glGetShaderiv(shader, GL_COMPILE_STATUS, &compiled);
  if (!compiled) {
    char log[2048] = {0};
    glGetShaderInfoLog(shader, sizeof(log), NULL, log);
    fprintf(stderr, "WebGL2 shader compilation failed: %s\n", log);
    glDeleteShader(shader);
    return 0;
  }
  return shader;
}

int main(void)
{
  EmscriptenWebGLContextAttributes attributes;
  emscripten_webgl_init_context_attributes(&attributes);
  attributes.majorVersion = 2;
  attributes.minorVersion = 0;
  attributes.alpha = EM_FALSE;
  attributes.depth = EM_FALSE;
  attributes.stencil = EM_FALSE;
  attributes.antialias = EM_FALSE;
  attributes.enableExtensionsByDefault = EM_TRUE;

  EMSCRIPTEN_WEBGL_CONTEXT_HANDLE context =
      emscripten_webgl_create_context("#canvas", &attributes);
  if (context <= 0) {
    report_failure("Could not create a WebGL 2 context");
    return 1;
  }
  if (emscripten_webgl_make_context_current(context) != EMSCRIPTEN_RESULT_SUCCESS) {
    report_failure("Could not make the WebGL 2 context current");
    return 1;
  }

  GLint major = 0;
  GLint minor = 0;
  glGetIntegerv(GL_MAJOR_VERSION, &major);
  glGetIntegerv(GL_MINOR_VERSION, &minor);
  if (major < 3) {
    report_failure("The browser context is not OpenGL ES 3.0 / WebGL 2");
    return 1;
  }

  const char *vertex_source =
      "#version 300 es\n"
      "layout(location = 0) in vec2 position;\n"
      "void main() { gl_Position = vec4(position, 0.0, 1.0); }\n";
  const char *fragment_source =
      "#version 300 es\n"
      "precision highp float;\n"
      "out vec4 color;\n"
      "void main() { color = vec4(0.12, 0.62, 0.92, 1.0); }\n";

  GLuint vertex = compile_shader(GL_VERTEX_SHADER, vertex_source);
  GLuint fragment = compile_shader(GL_FRAGMENT_SHADER, fragment_source);
  if (!vertex || !fragment) {
    report_failure("WebGL 2 shader compilation failed");
    return 1;
  }

  GLuint program = glCreateProgram();
  glAttachShader(program, vertex);
  glAttachShader(program, fragment);
  glLinkProgram(program);

  GLint linked = GL_FALSE;
  glGetProgramiv(program, GL_LINK_STATUS, &linked);
  if (!linked) {
    char log[2048] = {0};
    glGetProgramInfoLog(program, sizeof(log), NULL, log);
    fprintf(stderr, "WebGL2 program link failed: %s\n", log);
    report_failure("WebGL 2 shader program link failed");
    return 1;
  }

  const GLfloat triangle[] = {
      0.0f, 0.75f,
      -0.7f, -0.55f,
      0.7f, -0.55f,
  };
  GLuint vao = 0;
  GLuint vbo = 0;
  glGenVertexArrays(1, &vao);
  glBindVertexArray(vao);
  glGenBuffers(1, &vbo);
  glBindBuffer(GL_ARRAY_BUFFER, vbo);
  glBufferData(GL_ARRAY_BUFFER, sizeof(triangle), triangle, GL_STATIC_DRAW);
  glEnableVertexAttribArray(0);
  glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, 2 * sizeof(GLfloat), (void *)0);

  glViewport(0, 0, 600, 600);
  glClearColor(0.035f, 0.045f, 0.065f, 1.0f);
  glClear(GL_COLOR_BUFFER_BIT);
  glUseProgram(program);
  glDrawArrays(GL_TRIANGLES, 0, 3);
  glFinish();

  if (glGetError() != GL_NO_ERROR) {
    report_failure("WebGL 2 reported a graphics error while drawing");
    return 1;
  }

  const GLubyte *version = glGetString(GL_VERSION);
  printf("Native browser graphics context: %s\n", version ? (const char *)version : "unknown");
  EM_ASM({
    document.title = "WEBGL2 OK";
    window.__SMOKE_DONE__ = {
      ok: true,
      api: "WebGL 2",
      glVersion: UTF8ToString($0),
      esVersion: [$1, $2],
      draw: "triangle rendered"
    };
  }, version, major, minor);

  return 0;
}
