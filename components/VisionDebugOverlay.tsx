import React from 'react';
import type { VisionSafetyReading } from '../services/edgeDetection';

interface VisionDebugOverlayProps {
  reading: VisionSafetyReading | null;
}

export const VisionDebugOverlay: React.FC<VisionDebugOverlayProps> = ({ reading }) => {
  const zones = reading?.evaluation?.zones ?? [];
  const floor = reading?.floorRef;
  const floorRgb = floor
    ? `rgb(${Math.round(floor.meanR)}, ${Math.round(floor.meanG)}, ${Math.round(floor.meanB)})`
    : 'transparent';

  return (
    <div
      aria-label="Vision safety debug overlay"
      className="fixed top-4 right-4 z-50 w-64 rounded-xl border border-cyan-400/35 bg-slate-950/90 p-2.5 font-mono text-[10px] text-slate-100 shadow-2xl backdrop-blur-md"
    >
      <div className="mb-1.5 flex items-center justify-between">
        <span className="font-semibold uppercase tracking-wider text-cyan-300">
          Vision Debug (6fps)
        </span>
        <span className={reading?.detected ? 'font-bold text-red-400' : 'text-emerald-400'}>
          {!reading?.cameraReady ? 'NO CAM' : reading.detected ? reading.hazardType.toUpperCase() : 'CLEAR'}
        </span>
      </div>

      <div className="mb-2 grid grid-cols-3 gap-1">
        {zones.map((z) => {
          const border = z.isCliff
            ? 'border-red-500 bg-red-500/25'
            : z.isObstacle
              ? 'border-amber-400 bg-amber-500/25'
              : 'border-white/15 bg-white/5';
          return (
            <div key={`${z.row}-${z.column}`} className={`rounded border p-1 ${border}`}>
              <div className="text-[8px] uppercase text-slate-300">
                {z.row[0]}/{z.column[0]}
              </div>
              <div>d:{Math.round(z.colorDist)}</div>
              <div>e:{z.edgeDensity.toFixed(2)}</div>
              <div>l:{Math.round(z.meanLuma)}</div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-1.5 text-[9px] text-slate-300">
        <div className="flex items-center gap-1.5">
          <span
            className="inline-block h-3 w-3 rounded border border-white/30"
            style={{ backgroundColor: floorRgb }}
          />
          <span>{floor ? `ref l:${Math.round(floor.meanLuma)} e:${floor.edgeDensity.toFixed(2)}` : 'no floor ref'}</span>
        </div>
        {reading?.smoother && (
          <span>
            {reading.smoother.hitsInWindow}/5 c:{reading.smoother.cleanStreak}
          </span>
        )}
      </div>
    </div>
  );
};
