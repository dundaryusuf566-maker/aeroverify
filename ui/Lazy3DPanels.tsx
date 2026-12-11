/**
 * Code-split wrappers for the WebGL (three.js) replay panels.
 *
 * three.js + the three replay engines are ~700 kB of the bundle; loading them only
 * when an operator opens a 3D view keeps the first paint of the console fast.
 */
import React, { Suspense, lazy } from 'react';
import { Loader2 } from 'lucide-react';

const FlightReplay3DPanelImpl = lazy(() =>
  import('./FlightReplay3DPanel').then((m) => ({ default: m.FlightReplay3DPanel }))
);
const SwarmReplay3DPanelImpl = lazy(() =>
  import('./SwarmReplay3DPanel').then((m) => ({ default: m.SwarmReplay3DPanel }))
);
const TerrainReplay3DPanelImpl = lazy(() =>
  import('./TerrainReplay3DPanel').then((m) => ({ default: m.TerrainReplay3DPanel }))
);

function Loading3D() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="h-[420px] w-full flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-500 dark:text-slate-400"
    >
      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
      3D motoru yükleniyor…
    </div>
  );
}

export const FlightReplay3DPanel: React.FC<React.ComponentProps<typeof FlightReplay3DPanelImpl>> = (props) => (
  <Suspense fallback={<Loading3D />}>
    <FlightReplay3DPanelImpl {...props} />
  </Suspense>
);

export const SwarmReplay3DPanel: React.FC<React.ComponentProps<typeof SwarmReplay3DPanelImpl>> = (props) => (
  <Suspense fallback={<Loading3D />}>
    <SwarmReplay3DPanelImpl {...props} />
  </Suspense>
);

export const TerrainReplay3DPanel: React.FC<React.ComponentProps<typeof TerrainReplay3DPanelImpl>> = (props) => (
  <Suspense fallback={<Loading3D />}>
    <TerrainReplay3DPanelImpl {...props} />
  </Suspense>
);
