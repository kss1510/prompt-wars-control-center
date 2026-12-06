import React, { useMemo } from 'react';
import { useReducedMotion } from 'framer-motion';
import { GrainGradient } from '@paper-design/shaders-react';

const GRAIN_COLORS = ['#93C5FD', '#C4B5FD', '#FDBA74'];

/** Light Mode Studio animated GrainGradient corners backdrop over warm alabaster #FAF9F6. */
export function PaperGrainBackground() {
  const colors = useMemo(() => GRAIN_COLORS, []);
  const reduceMotion = useReducedMotion();

  return (
    <div
      aria-hidden="true"
      className="paper-grain-backdrop"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: -10,
        pointerEvents: 'none',
        overflow: 'hidden',
        backgroundColor: '#FAF9F6'
      }}
    >
      <GrainGradient
        colorBack="#FAF9F6"
        colors={colors}
        softness={0.85}
        intensity={0.35}
        noise={0.08}
        shape="corners"
        speed={reduceMotion ? 0 : 0.45}
        scale={1.05}
        rotation={0}
        offsetX={0}
        offsetY={0}
        minPixelRatio={1}
        maxPixelCount={1500000}
        style={{ width: '100%', height: '100%' }}
      />
      {/* Soft center readability veil */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          backgroundColor: 'rgba(255, 255, 255, 0.25)',
          pointerEvents: 'none'
        }}
      />
    </div>
  );
}

export default PaperGrainBackground;

