import React from 'react';
import { Stage } from '../components/Stage';

export function Projector({ ctx, previewMode = false, previewViewOverride = null, previewRedAlert = null }) {
  return (
    <Stage
      ctx={ctx}
      previewMode={previewMode}
      previewViewOverride={previewViewOverride}
      previewRedAlert={previewRedAlert}
    />
  );
}

export default Projector;
