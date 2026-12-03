import React, {
  Children,
  cloneElement,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useSpring,
  useTransform,
  type MotionValue,
  type SpringOptions
} from 'framer-motion';

const DEFAULT_MAGNIFICATION = 64;
const DEFAULT_DISTANCE = 130;
const DEFAULT_PANEL_HEIGHT = 64;

type DockContextValue = {
  mouseX: MotionValue<number>;
  spring: SpringOptions;
  magnification: number;
  distance: number;
};

const DockContext = createContext<DockContextValue | undefined>(undefined);

function useDock() {
  const ctx = useContext(DockContext);
  if (!ctx) throw new Error('Dock components must be used inside <Dock>.');
  return ctx;
}

export type DockProps = {
  children: React.ReactNode;
  className?: string;
  distance?: number;
  panelHeight?: number;
  magnification?: number;
  spring?: SpringOptions;
};

export function Dock({
  children,
  className = '',
  spring = { mass: 0.12, stiffness: 200, damping: 14 },
  magnification = DEFAULT_MAGNIFICATION,
  distance = DEFAULT_DISTANCE,
  panelHeight = DEFAULT_PANEL_HEIGHT
}: DockProps) {
  const mouseX = useMotionValue(Infinity);
  const isHovered = useMotionValue(0);

  const maxHeight = useMemo(
    () => Math.max(panelHeight, magnification + 18),
    [magnification, panelHeight]
  );
  const heightRow = useTransform(isHovered, [0, 1], [panelHeight, maxHeight]);
  const height = useSpring(heightRow, spring);

  return (
    <motion.div
      style={{ height, scrollbarWidth: 'none' }}
      className={`stage-dock-outer ${className}`}
    >
      <motion.div
        onMouseMove={({ pageX }) => {
          isHovered.set(1);
          mouseX.set(pageX);
        }}
        onMouseLeave={() => {
          isHovered.set(0);
          mouseX.set(Infinity);
        }}
        className="stage-dock"
        style={{ minHeight: panelHeight }}
        role="toolbar"
        aria-label="View override dock"
      >
        <DockContext.Provider value={{ mouseX, spring, distance, magnification }}>
          {children}
        </DockContext.Provider>
      </motion.div>
    </motion.div>
  );
}

export type DockItemVariant = 'default' | 'emerald' | 'crimson';

export type DockItemProps = {
  className?: string;
  children: React.ReactNode;
  onClick?: () => void;
  active?: boolean;
  variant?: DockItemVariant;
  ariaLabel?: string;
  activeLayoutId?: string;
};

export function DockItem({
  children,
  className = '',
  onClick,
  active = false,
  variant = 'default',
  ariaLabel,
  activeLayoutId
}: DockItemProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { distance, magnification, mouseX, spring } = useDock();
  const isHovered = useMotionValue(0);

  const mouseDistance = useTransform(mouseX, (val) => {
    const domRect = ref.current?.getBoundingClientRect() ?? { x: 0, width: 0 };
    return val - domRect.x - domRect.width / 2;
  });

  const widthTransform = useTransform(
    mouseDistance,
    [-distance, 0, distance],
    [44, magnification, 44]
  );
  const width = useSpring(widthTransform, spring);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onClick?.();
    }
  };

  return (
    <motion.div
      ref={ref}
      style={{ width, height: width }}
      onHoverStart={() => isHovered.set(1)}
      onHoverEnd={() => isHovered.set(0)}
      onFocus={() => isHovered.set(1)}
      onBlur={() => isHovered.set(0)}
      onClick={onClick}
      onKeyDown={handleKeyDown}
      whileTap={{ scale: 0.94 }}
      className={`stage-dock-item variant-${variant} ${active ? 'is-active' : ''} ${className}`}
      tabIndex={0}
      role="button"
      aria-label={ariaLabel}
      aria-pressed={active}
    >
      {active && activeLayoutId && (
        <motion.span
          layoutId={activeLayoutId}
          className="stage-dock-active-ring"
          transition={{ type: 'spring', stiffness: 360, damping: 28 }}
          aria-hidden="true"
        />
      )}
      {Children.map(children, (child) =>
        React.isValidElement(child)
          ? cloneElement(child as React.ReactElement<{ width?: MotionValue<number>; isHovered?: MotionValue<number> }>, {
              width,
              isHovered
            })
          : child
      )}
    </motion.div>
  );
}

export type DockLabelProps = {
  className?: string;
  children: React.ReactNode;
  isHovered?: MotionValue<number>;
};

export function DockLabel({ children, className = '', isHovered }: DockLabelProps) {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (!isHovered) return;
    const unsubscribe = isHovered.on('change', (latest) => {
      setIsVisible(latest === 1);
    });
    return () => unsubscribe();
  }, [isHovered]);

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          initial={{ opacity: 0, y: 4, x: '-50%' }}
          animate={{ opacity: 1, y: -8, x: '-50%' }}
          exit={{ opacity: 0, y: 4, x: '-50%' }}
          transition={{ duration: 0.16 }}
          className={`stage-dock-label ${className}`}
          role="tooltip"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export type DockIconProps = {
  className?: string;
  children: React.ReactNode;
  width?: MotionValue<number>;
};

export function DockIcon({ children, className = '', width }: DockIconProps) {
  const fallbackWidth = useMotionValue(44);
  const iconSize = useTransform(width || fallbackWidth, (val) => Math.round(val * 0.48));

  return (
    <motion.div
      style={{ width: iconSize, height: iconSize }}
      className={`stage-dock-icon ${className}`}
    >
      {children}
    </motion.div>
  );
}
