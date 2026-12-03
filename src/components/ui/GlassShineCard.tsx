import React, { useRef, useState } from 'react';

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
 */
export function GlassShineCard({
  children,
  title,
  subtitle,
  headerRight,
  className = ''
}: GlassShineCardProps) {
  const cardRef = useRef<HTMLElement>(null);
  const [spot, setSpot] = useState({ x: 0, y: 0, active: false });

  const handleMouseMove = (e: React.MouseEvent<HTMLElement>) => {
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    setSpot({ x: e.clientX - rect.left, y: e.clientY - rect.top, active: true });
  };

  return (
    <section
      ref={cardRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setSpot((s) => ({ ...s, active: false }))}
      className={`glass-shine-card ${className}`}
      style={
        {
          '--spot-x': `${spot.x}px`,
          '--spot-y': `${spot.y}px`,
          '--spot-opacity': spot.active ? 1 : 0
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
