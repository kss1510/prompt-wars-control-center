import React from 'react';
import { Stage } from '../components/Stage';

export function Projector({
  ctx,
  previewMode = false,
  previewViewOverride = null,
  previewRedAlert = null,
  previewMissionPassed = null
}) {
  const stage = (
    <Stage
      ctx={ctx}
      previewMode={previewMode}
      previewViewOverride={previewViewOverride}
      previewRedAlert={previewRedAlert}
      previewMissionPassed={previewMissionPassed}
    />
  );
  if (previewMode) return stage;
  return <div className="projector-shell">{stage}</div>;
}

export default Projector;
