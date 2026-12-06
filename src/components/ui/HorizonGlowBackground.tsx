import React, { useEffect, useRef } from 'react';

const GRAIN_SVG =
  `url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/></filter><rect width='100%' height='100%' filter='url(%23n)' opacity='0.150'/></svg>")`;

function buildHorizonBackground(t: number): string {
  const ph = t * 0.72;
  const amt = 0.62;
  const dir = 1;
  const spin = ph * dir;
  const domeScale = 1 + Math.sin(spin * 0.8) * amt * 0.07;
  const glowScale = 1 + Math.sin(spin * 0.8) * amt * 0.35;

  const mainDome = `radial-gradient(${101 * domeScale}% ${49 * domeScale}% at 50% 100%, #fc8279 0.0%, #FB6A60 23.8%, #FDA096 51.4%, #F52929 79.0%, rgba(245, 41, 41, 0) 91.0%)`;
  const innerBacklight = `radial-gradient(${42.42 * glowScale}% ${18.62 * glowScale}% at 50% 100%, rgba(252, 158, 152, 0.3672) 0%, rgba(251, 106, 96, 0.1428) 38%, rgba(251, 106, 96, 0) 72%)`;
  const softReflection = `radial-gradient(${53.53 * glowScale}% ${28.42 * glowScale}% at 50% 100%, rgba(253, 160, 150, 0.1326) 0%, rgba(253, 160, 150, 0) 80%)`;

  return `${GRAIN_SVG}, ${mainDome}, ${innerBacklight}, ${softReflection}`;
}

export function HorizonGlowBackground({ className = '' }: { className?: string }) {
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

    el.style.backgroundImage = buildHorizonBackground(0);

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
          layerRef.current.style.backgroundImage = buildHorizonBackground(elapsed);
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
        backgroundColor: '#F7F4EC',
        backgroundSize: '120px 120px, auto, auto, auto',
        backgroundBlendMode: 'overlay, normal, normal, normal'
      }}
    />
  );
}

export default HorizonGlowBackground;

