import React, { useId } from 'react';
import { motion } from 'framer-motion';

export interface LimelightNavItem {
  id: string;
  label: string;
  Icon: React.ComponentType<{ size?: number; weight?: string; className?: string }>;
}

interface LimelightNavProps {
  items: LimelightNavItem[];
  activeId: string;
  onChange: (id: string) => void;
  ariaLabel?: string;
  className?: string;
}

export function LimelightNav({
  items,
  activeId,
  onChange,
  ariaLabel = 'View navigation',
  className = ''
}: LimelightNavProps) {
  const scopeId = useId();
  return (
    <div
      className={`limelight-nav ${className}`.trim()}
      role="tablist"
      aria-label={ariaLabel}
    >
      {items.map((item) => {
        const isActive = item.id === activeId;
        const Icon = item.Icon;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(item.id)}
            className={`limelight-item ${isActive ? 'is-active' : ''}`}
          >
            {isActive && (
              <motion.span
                layoutId={`limelight-spotlight-${scopeId}`}
                className="limelight-beam-wrap"
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                aria-hidden="true"
              >
                <span className="limelight-top-bar" />
                <span className="limelight-cone" />
              </motion.span>
            )}
            <span className="limelight-item-content">
              <Icon size={16} weight="duotone" />
              <span>{item.label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export default LimelightNav;

