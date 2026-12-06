import React, { useEffect, useRef } from 'react';

export type GlassShineCardProps = {
  children: React.ReactNode;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  headerRight?: React.ReactNode;
  className?: string;
};

/**
 * Obsidian Glass card with interactive radial #51f0a8 mouse spotlight,
 * subtle Mint Signal ambient glow, diagonal glass shine sweep, and gradient headline.
 * Updates CSS variables directly via rAF so mouse movement never re-renders children.
 */
export function GlassShineCard({
  children,
  title,
  subtitle,
  headerRight,
  className = ''
}: GlassShineCardProps) {
  const cardRef = useRef<HTMLElement>(null);
  const spotRef = useRef({ x: 0, y: 0, active: false });
  const rafRef = useRef(0);

  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, []);

  const scheduleApply = () => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const el = cardRef.current;
      if (!el) return;
      const { x, y, active } = spotRef.current;
      el.style.setProperty('--spot-x', `${x}px`);
      el.style.setProperty('--spot-y', `${y}px`);
      el.style.setProperty('--spot-opacity', active ? '1' : '0');
    });
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLElement>) => {
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    spotRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top, active: true };
    scheduleApply();
  };

  const handleMouseLeave = () => {
    spotRef.current.active = false;
    scheduleApply();
  };

  return (
    <section
      ref={cardRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={`glass-shine-card ${className}`}
      style={
        {
          '--spot-x': '0px',
          '--spot-y': '0px',
          '--spot-opacity': 0
        } as React.CSSProperties
      }
    >
      <div className="glass-shine-spotlight" aria-hidden="true" />
      <div className="glass-shine-border-glow" aria-hidden="true" />
      <div className="glass-shine-orb glass-shine-orb-mint" aria-hidden="true" />
      <div className="glass-shine-orb glass-shine-orb-teal" aria-hidden="true" />
      <div className="glass-shine-sweep" aria-hidden="true" />
      <div className="glass-shine-sweep-hover" aria-hidden="true" />

      <div className="glass-shine-content">
        {(title || subtitle || headerRight) && (
          <div className="panel-title">
            <div>
              {title && <h2 className="mint-gradient-headline">{title}</h2>}
              {subtitle && <p className="glass-muted">{subtitle}</p>}
            </div>
            {headerRight}
          </div>
        )}
        {children}
      </div>
    </section>
  );
}
