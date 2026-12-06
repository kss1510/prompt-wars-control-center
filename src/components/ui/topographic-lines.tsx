import React, { useEffect, useRef } from 'react';
import { useInView, useReducedMotion } from 'framer-motion';

export interface TopographicLinesProps {
  className?: string;
  style?: React.CSSProperties;
  levels?: number;
  speed?: number;
  scale?: number;
  lineColor?: string;
  interactive?: boolean;
}

// Fast deterministic 2D hash -> [0, 1]
function hash2(ix: number, iy: number): number {
  let n = ix * 374761393 + iy * 668265263;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function smoothNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fade(fx);
  const v = fade(fy);

  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);

  const x1 = a + (b - a) * u;
  const x2 = c + (d - c) * u;
  return x1 + (x2 - x1) * v;
}

function terrainHeight(nx: number, ny: number, t: number): number {
  const n1 = smoothNoise2D(nx + t * 0.16, ny - t * 0.11);
  const n2 = smoothNoise2D(nx * 2.03 - t * 0.14 + 13.7, ny * 2.03 + t * 0.18 + 7.3);
  const n3 = smoothNoise2D(nx * 4.07 + t * 0.09 + 29.1, ny * 4.07 - t * 0.07 + 19.4);
  return n1 * 0.58 + n2 * 0.29 + n3 * 0.13;
}

function edgeLerp(v0: number, v1: number, iso: number): number {
  const diff = v1 - v0;
  if (Math.abs(diff) < 1e-6) return 0.5;
  const t = (iso - v0) / diff;
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/**
 * Animated Marching-Squares topographic contour-line canvas background.
 */
export function TopographicLines({
  className = '',
  style,
  levels = 13,
  speed = 1,
  scale = 170,
  lineColor,
  interactive = true
}: TopographicLinesProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pointer = useRef({
    x: 0,
    y: 0,
    smoothX: 0,
    smoothY: 0,
    hasPos: false,
    target: 0,
    strength: 0
  });
  const ripples = useRef<Array<{ x: number; y: number; start: number }>>([]);
  const timeRef = useRef(0);
  const boundsRef = useRef({ left: 0, top: 0 });
  const inView = useInView(containerRef, { amount: 'some' });
  const inViewRef = useRef(inView);
  inViewRef.current = inView;
  const syncInViewRef = useRef<(() => void) | null>(null);
  const reduce = useReducedMotion();

  useEffect(() => {
    if (!interactive || reduce) return undefined;

    const updateBounds = () => {
      const targetCanvas = canvasRef.current;
      if (!targetCanvas) return;
      const rect = targetCanvas.getBoundingClientRect();
      boundsRef.current = { left: rect.left, top: rect.top };
    };
    updateBounds();

    const readCoords = (event: PointerEvent) => ({
      x: event.clientX - boundsRef.current.left,
      y: event.clientY - boundsRef.current.top
    });

    const handleMove = (event: PointerEvent) => {
      const coords = readCoords(event);
      if (!coords) return;
      const ptr = pointer.current;
      if (!ptr.hasPos) {
        ptr.smoothX = coords.x;
        ptr.smoothY = coords.y;
        ptr.hasPos = true;
      }
      ptr.x = coords.x;
      ptr.y = coords.y;
      ptr.target = 1;
    };

    const handleDown = (event: PointerEvent) => {
      const coords = readCoords(event);
      if (!coords) return;
      const ptr = pointer.current;
      if (!ptr.hasPos) {
        ptr.smoothX = coords.x;
        ptr.smoothY = coords.y;
        ptr.hasPos = true;
      }
      ptr.x = coords.x;
      ptr.y = coords.y;
      ptr.target = 1;
      ripples.current = [
        ...ripples.current.slice(-2),
        { x: coords.x, y: coords.y, start: timeRef.current }
      ];
    };

    const handleTouchEnd = (event: PointerEvent) => {
      if (event.pointerType === 'touch') {
        pointer.current.target = 0;
      }
    };

    const handleLeave = () => {
      pointer.current.target = 0;
    };

    window.addEventListener('pointermove', handleMove, { passive: true });
    window.addEventListener('pointerdown', handleDown, { passive: true });
    window.addEventListener('pointerup', handleTouchEnd, { passive: true });
    window.addEventListener('resize', updateBounds, { passive: true });
    document.documentElement.addEventListener('mouseleave', handleLeave);

    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerdown', handleDown);
      window.removeEventListener('pointerup', handleTouchEnd);
      window.removeEventListener('resize', updateBounds);
      document.documentElement.removeEventListener('mouseleave', handleLeave);
    };
  }, [interactive, reduce]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let disposed = false;
    let visible = document.visibilityState === 'visible';
    let lastNow = performance.now();
    let lastDraw = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let cols = 0;
    let rows = 0;
    let cell = 12;
    let field = new Float32Array(0);

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      boundsRef.current = { left: rect.left, top: rect.top };
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);

      const targetW = Math.max(1, Math.round(width * dpr));
      const targetH = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      cell = width >= 1600 ? 14 : 11;
      cols = Math.ceil(width / cell) + 2;
      rows = Math.ceil(height / cell) + 2;
      if (field.length !== cols * rows) {
        field = new Float32Array(cols * rows);
      }
    };

    const drawFrame = (timeSec: number) => {
      if (width <= 0 || height <= 0 || cols < 2 || rows < 2) return;

      const invScale = 1 / Math.max(40, scale);
      const t = timeSec * speed;
      const ptr = pointer.current;
      const activeRipples = ripples.current.filter((r) => timeSec - r.start < 1.9);
      if (activeRipples.length !== ripples.current.length) {
        ripples.current = activeRipples;
      }

      for (let j = 0; j < rows; j++) {
        const py = j * cell;
        const ny = py * invScale;
        const rowOffset = j * cols;
        for (let i = 0; i < cols; i++) {
          const px = i * cell;
          let h = terrainHeight(px * invScale, ny, t);
          if (interactive && !reduce) {
            if (ptr.strength > 0.002) {
              const dx = px - ptr.smoothX;
              const dy = py - ptr.smoothY;
              const distSq = dx * dx + dy * dy;
              if (distSq < 62500) {
                h += Math.exp(-distSq / 18000) * 0.21 * ptr.strength;
              }
            }
            for (let k = 0; k < activeRipples.length; k++) {
              const r = activeRipples[k];
              const age = timeSec - r.start;
              if (age >= 0) {
                const dx = px - r.x;
                const dy = py - r.y;
                const dist = Math.sqrt(dx * dx + dy * dy);
                const radius = age * 260;
                const band = dist - radius;
                if (Math.abs(band) < 170) {
                  const env = (1 - age / 1.9) * Math.exp(-(band * band) / 3400);
                  h += Math.sin(band * 0.085) * env * 0.2;
                }
              }
            }
          }
          field[rowOffset + i] = h;
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const count = Math.max(2, levels);
      const minIso = 0.20;
      const maxIso = 0.80;
      const step = (maxIso - minIso) / (count - 1);

      // Batch all minor contours and all major contours into two Canvas2D stroke() passes.
      for (let pass = 0; pass < 2; pass++) {
        const wantMajor = pass === 1;
        ctx.strokeStyle = lineColor || (wantMajor ? 'rgba(27, 27, 31, 0.66)' : 'rgba(27, 27, 31, 0.28)');
        ctx.lineWidth = wantMajor ? 1.4 : 1;
        ctx.beginPath();

        for (let lvl = 0; lvl < count; lvl++) {
          const isMajor = lvl % 4 === 0;
          if (isMajor !== wantMajor) continue;
          const iso = minIso + lvl * step;

          for (let j = 0; j < rows - 1; j++) {
            const y0 = j * cell;
            const y1 = y0 + cell;
            const r0 = j * cols;
            const r1 = r0 + cols;

            for (let i = 0; i < cols - 1; i++) {
              const tl = field[r0 + i];
              const tr = field[r0 + i + 1];
              const br = field[r1 + i + 1];
              const bl = field[r1 + i];

              const mask =
                (tl >= iso ? 8 : 0) |
                (tr >= iso ? 4 : 0) |
                (br >= iso ? 2 : 0) |
                (bl >= iso ? 1 : 0);

              if (mask === 0 || mask === 15) continue;

              const x0 = i * cell;
              const x1 = x0 + cell;

              const tx = x0 + edgeLerp(tl, tr, iso) * cell;
              const ry = y0 + edgeLerp(tr, br, iso) * cell;
              const bx = x0 + edgeLerp(bl, br, iso) * cell;
              const ly = y0 + edgeLerp(tl, bl, iso) * cell;

              switch (mask) {
                case 1:
                case 14:
                  ctx.moveTo(x0, ly);
                  ctx.lineTo(bx, y1);
                  break;
                case 2:
                case 13:
                  ctx.moveTo(bx, y1);
                  ctx.lineTo(x1, ry);
                  break;
                case 3:
                case 12:
                  ctx.moveTo(x0, ly);
                  ctx.lineTo(x1, ry);
                  break;
                case 4:
                case 11:
                  ctx.moveTo(tx, y0);
                  ctx.lineTo(x1, ry);
                  break;
                case 5: {
                  const center = (tl + tr + br + bl) * 0.25;
                  if (center >= iso) {
                    ctx.moveTo(x0, ly);
                    ctx.lineTo(tx, y0);
                    ctx.moveTo(bx, y1);
                    ctx.lineTo(x1, ry);
                  } else {
                    ctx.moveTo(x0, ly);
                    ctx.lineTo(bx, y1);
                    ctx.moveTo(tx, y0);
                    ctx.lineTo(x1, ry);
                  }
                  break;
                }
                case 6:
                case 9:
                  ctx.moveTo(tx, y0);
                  ctx.lineTo(bx, y1);
                  break;
                case 7:
                case 8:
                  ctx.moveTo(x0, ly);
                  ctx.lineTo(tx, y0);
                  break;
                case 10: {
                  const center = (tl + tr + br + bl) * 0.25;
                  if (center >= iso) {
                    ctx.moveTo(tx, y0);
                    ctx.lineTo(x1, ry);
                    ctx.moveTo(x0, ly);
                    ctx.lineTo(bx, y1);
                  } else {
                    ctx.moveTo(x0, ly);
                    ctx.lineTo(tx, y0);
                    ctx.moveTo(bx, y1);
                    ctx.lineTo(x1, ry);
                  }
                  break;
                }
              }
            }
          }
        }
        ctx.stroke();
      }
    };

    const scheduleNext = () => {
      if (!disposed && !reduce && visible && inViewRef.current && raf === 0) {
        raf = requestAnimationFrame(tick);
      }
    };

    function tick(now: number) {
      raf = 0;
      if (disposed || !visible || !inViewRef.current) return;
      if (lastDraw === 0 || now - lastDraw >= 32) {
        lastDraw = now;
        const dt = Math.min((now - lastNow) / 1000, 0.1);
        lastNow = now;
        timeRef.current += dt;
        const ptr = pointer.current;
        ptr.smoothX += (ptr.x - ptr.smoothX) * Math.min(1, dt * 10);
        ptr.smoothY += (ptr.y - ptr.smoothY) * Math.min(1, dt * 10);
        ptr.strength += (ptr.target - ptr.strength) * Math.min(1, dt * 7);
        drawFrame(timeRef.current);
      }
      scheduleNext();
    }

    syncInViewRef.current = () => {
      if (inViewRef.current && visible && !reduce) {
        lastNow = performance.now();
        scheduleNext();
      } else if (raf !== 0) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    const resizeObserver = new ResizeObserver(() => {
      updateSize();
      drawFrame(timeRef.current);
    });
    resizeObserver.observe(container);

    const onVisibility = () => {
      visible = document.visibilityState === 'visible';
      if (visible) {
        lastNow = performance.now();
        if (reduce) drawFrame(timeRef.current);
        else scheduleNext();
      } else if (raf !== 0) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    updateSize();
    drawFrame(timeRef.current);
    if (!reduce) {
      scheduleNext();
    }

    return () => {
      disposed = true;
      syncInViewRef.current = null;
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [levels, speed, scale, lineColor, interactive, reduce]);

  useEffect(() => {
    syncInViewRef.current?.();
  }, [inView]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={className}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: -10,
        pointerEvents: 'none',
        overflow: 'hidden',
        backgroundColor: '#f5f2ec',
        color: '#1b1b1f',
        ...style
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          pointerEvents: 'none',
          opacity: 0.35
        }}
      />
    </div>
  );
}

export default TopographicLines;

