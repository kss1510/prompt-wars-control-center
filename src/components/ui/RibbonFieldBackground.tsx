import React, { useEffect, useRef } from 'react';

const VERT = `attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;

const FRAG = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 u_resolution;
uniform float u_time;

float grainHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 featheredMix(vec3 a, vec3 b, float x, float mid, float feather) {
  return mix(a, b, smoothstep(mid - feather, mid + feather, x));
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;

  // Center coordinates (top-left origin for light-at-top-left studio sweep) rotated by 32 deg
  vec2 centered = vec2(uv.x - 0.5, 0.5 - uv.y);
  float angle = 32.0 * 3.14159265 / 180.0;
  float ca = cos(angle);
  float sa = sin(angle);

  float alongRaw = centered.x * ca + centered.y * sa;
  float cross = -centered.x * sa + centered.y * ca;
  float along = alongRaw / (abs(ca) + abs(sa)) + 0.5;

  // Continuous wave clock and cross-axis ribbon bend
  float clock = 20.75 + u_time * 1.2;
  float offset = (14.0 / 100.0) * 0.35 * sin(cross * 2.4 * 6.2831853 + clock);
  float x = clamp(along + offset, 0.0, 1.0);

  // Palette stops: #FFFFFF @ 0.18, #78B8F9 @ 0.57, #5667FF @ 0.60, #4D2FF9 @ 1.00
  vec3 cWhite = vec3(1.0, 1.0, 1.0);
  vec3 cSky = vec3(120.0 / 255.0, 184.0 / 255.0, 249.0 / 255.0);
  vec3 cUltra = vec3(86.0 / 255.0, 103.0 / 255.0, 255.0 / 255.0);
  vec3 cCobalt = vec3(77.0 / 255.0, 47.0 / 255.0, 249.0 / 255.0);

  // Smooth feathered edges (softness = 0.24) aligned to band weights:
  // White (0%–33%), Sky Blue (38%–58%), Ultramarine (59%–80%), Deep Cobalt (80%–100%)
  float softness = 0.24;
  vec3 col = cWhite;
  col = featheredMix(col, cSky, x, 0.355, softness * 0.50);
  col = featheredMix(col, cUltra, x, 0.585, softness * 0.28);
  col = featheredMix(col, cCobalt, x, 0.800, softness * 0.50);

  // Subtle fine film grain (opacity ~0.12) using Dave Hoskins hash (no grid artifact)
  col += (grainHash(gl_FragCoord.xy) - 0.5) * 0.12;

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

const pendingReleases = new WeakMap<HTMLCanvasElement, number>();

/** Fixed full-bleed WebGL1 animated Ribbon Field background for the workspace shell. */
export function RibbonFieldBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const pending = pendingReleases.get(canvas);
    if (pending !== undefined) window.clearTimeout(pending);
    pendingReleases.delete(canvas);

    const gl = canvas.getContext('webgl', { antialias: false, alpha: false });
    if (!gl) return;

    let program: WebGLProgram | null = null;
    let buf: WebGLBuffer | null = null;
    let uResolution: WebGLUniformLocation | null = null;
    let uTime: WebGLUniformLocation | null = null;

    const initGL = () => {
      const compile = (type: number, src: string) => {
        const s = gl.createShader(type);
        if (!s) return null;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        return s;
      };
      const nextProgram = gl.createProgram();
      const vs = compile(gl.VERTEX_SHADER, VERT);
      const fs = compile(gl.FRAGMENT_SHADER, FRAG);
      if (!nextProgram || !vs || !fs) return false;
      gl.attachShader(nextProgram, vs);
      gl.attachShader(nextProgram, fs);
      gl.linkProgram(nextProgram);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.useProgram(nextProgram);

      const nextBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, nextBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const posLoc = gl.getAttribLocation(nextProgram, 'a_position');
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

      program = nextProgram;
      buf = nextBuf;
      uResolution = gl.getUniformLocation(nextProgram, 'u_resolution');
      uTime = gl.getUniformLocation(nextProgram, 'u_time');
      return true;
    };
    if (!initGL()) return;

    let raf = 0;
    let disposed = false;
    let visible = document.visibilityState === 'visible';
    let inView = true;
    let contextLost = false;
    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let reducedMotion = Boolean(motionQuery?.matches);
    let lastNow = performance.now();
    let lastDraw = 0;
    let elapsedSeconds = 0;

    const resizeCanvas = () => {
      const bounds = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const rawW = Math.max(1, Math.round(bounds.width * dpr));
      const rawH = Math.max(1, Math.round(bounds.height * dpr));
      const pixelScale = Math.min(1, Math.sqrt(1_500_000 / Math.max(1, rawW * rawH)));
      const width = Math.max(1, Math.round(rawW * pixelScale));
      const height = Math.max(1, Math.round(rawH * pixelScale));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }
    };

    const requestRender = () => {
      if (!disposed && !contextLost && visible && inView && raf === 0) {
        raf = requestAnimationFrame(render);
      }
    };

    function render(now: number) {
      raf = 0;
      if (disposed || contextLost || !visible || !inView) return;
      if (lastDraw === 0 || now - lastDraw >= 32 || reducedMotion) {
        lastDraw = now;
        const dt = Math.min((now - lastNow) / 1000, 0.1);
        lastNow = now;
        elapsedSeconds += dt;
        gl.uniform2f(uResolution, canvas.width, canvas.height);
        gl.uniform1f(uTime, elapsedSeconds);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      if (!reducedMotion) requestRender();
    }

    const resizeObserver = new ResizeObserver(() => {
      resizeCanvas();
      requestRender();
    });
    resizeObserver.observe(canvas);

    const intersectionObserver = new IntersectionObserver(([entry]) => {
      inView = entry?.isIntersecting ?? true;
      if (inView) {
        lastNow = performance.now();
        requestRender();
      } else if (raf !== 0) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    });
    intersectionObserver.observe(canvas);

    const onVisibilityChange = () => {
      visible = document.visibilityState === 'visible';
      if (visible) {
        lastNow = performance.now();
        requestRender();
      } else if (raf !== 0) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    const onMotionChange = (e: MediaQueryListEvent) => {
      reducedMotion = e.matches;
      if (!reducedMotion) {
        lastNow = performance.now();
        requestRender();
      } else if (raf !== 0) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
      if (raf !== 0) { cancelAnimationFrame(raf); raf = 0; }
    };
    const onContextRestored = () => {
      contextLost = false;
      if (!initGL()) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      lastNow = performance.now();
      lastDraw = 0;
      requestRender();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    motionQuery?.addEventListener?.('change', onMotionChange);
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    window.addEventListener('resize', resizeCanvas);

    resizeCanvas();
    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      motionQuery?.removeEventListener?.('change', onMotionChange);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      window.removeEventListener('resize', resizeCanvas);
      gl.deleteBuffer(buf);
      gl.deleteProgram(program);
      const timer = window.setTimeout(() => {
        if (pendingReleases.get(canvas) !== timer) return;
        pendingReleases.delete(canvas);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        canvas.width = 1;
        canvas.height = 1;
      }, 0);
      pendingReleases.set(canvas, timer);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className="ribbon-field-backdrop"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: -10,
        pointerEvents: 'none',
        overflow: 'hidden',
        backgroundColor: '#FFFFFF'
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          pointerEvents: 'none'
        }}
      />
    </div>
  );
}

export default RibbonFieldBackground;

