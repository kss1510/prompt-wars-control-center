import React, { useEffect, useRef } from 'react';

const GRAIN_SVG =
  `url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/></filter><rect width='100%' height='100%' filter='url(%23n)' opacity='0.475'/></svg>")`;

interface BloomBlob {
  rgb: string;
  baseX: number;
  baseY: number;
  stops: [number, number, number, number, number];
  p: number;
  p2: number;
}

const BLOBS: BloomBlob[] = [
  { rgb: '255, 255, 255', baseX: 63.62, baseY: 44.62, stops: [0, 8.53, 17.05, 25.58, 34.1], p: 0.84, p2: 2.13 },
  { rgb: '255, 255, 255', baseX: 30.27, baseY: 72.47, stops: [0, 17.27, 34.55, 51.82, 69.1], p: 2.41, p2: 4.07 },
  { rgb: '255, 255, 255', baseX: 52.09, baseY: 23.77, stops: [0, 12.9, 25.8, 38.7, 51.6], p: 4.18, p2: 1.29 },
  { rgb: '187, 187, 187', baseX: 77.54, baseY: 80.86, stops: [0, 10.71, 21.43, 32.14, 42.85], p: 5.32, p2: 3.65 },
  { rgb: '125, 125, 125', baseX: 13.31, baseY: 36.67, stops: [0, 15.09, 30.18, 45.26, 60.35], p: 1.67, p2: 5.44 }
];

function buildCorporateBloomBackground(t: number): string {
  const ph = t * 1.0;
  const amt = 0.7;

  const gradients = BLOBS.map((b) => {
    const x = b.baseX + (Math.sin(ph * 0.55 + b.p) - Math.sin(b.p)) * 14 * amt;
    const y = b.baseY + (Math.sin(ph * 0.43 + b.p2) - Math.sin(b.p2)) * 14 * amt;
    const [s0, s1, s2, s3, s4] = b.stops;
    return `radial-gradient(circle at ${x}% ${y}%, rgba(${b.rgb}, 1) ${s0}%, rgba(${b.rgb}, 0.844) ${s1}%, rgba(${b.rgb}, 0.5) ${s2}%, rgba(${b.rgb}, 0.156) ${s3}%, rgba(${b.rgb}, 0) ${s4}%)`;
  });

  return `${GRAIN_SVG}, ${gradients.join(', ')}`;
}

export function CorporateBloomBackground({ className = '' }: { className?: string }) {
  const layerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = layerRef.current;
    if (!el) return;

    let raf = 0;
    let disposed = false;
    let visible = document.visibilityState === 'visible';
    let inView = true;
    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let reducedMotion = Boolean(motionQuery?.matches);
    let lastNow = performance.now();
    let lastDraw = 0;
    let elapsed = 0;

    el.style.backgroundImage = buildCorporateBloomBackground(0);

    const requestRender = () => {
      if (!disposed && !reducedMotion && visible && inView && raf === 0) {
        raf = requestAnimationFrame(tick);
      }
    };

    function tick(now: number) {
      raf = 0;
      if (disposed || reducedMotion || !visible || !inView) return;
      if (lastDraw === 0 || now - lastDraw >= 33) {
        lastDraw = now;
        elapsed += Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
        lastNow = now;
        if (layerRef.current) {
          layerRef.current.style.backgroundImage = buildCorporateBloomBackground(elapsed);
        }
      }
      requestRender();
    }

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
    intersectionObserver.observe(el);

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

    document.addEventListener('visibilitychange', onVisibilityChange);
    motionQuery?.addEventListener?.('change', onMotionChange);
    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      intersectionObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      motionQuery?.removeEventListener?.('change', onMotionChange);
    };
  }, []);

  return (
    <div
      ref={layerRef}
      aria-hidden="true"
      className={className}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: -10,
        pointerEvents: 'none',
        backgroundColor: '#FFFFFF',
        backgroundSize: '120px 120px, auto, auto, auto, auto, auto',
        backgroundBlendMode: 'overlay, normal, normal, normal, normal, normal'
      }}
    />
  );
}

export default CorporateBloomBackground;

