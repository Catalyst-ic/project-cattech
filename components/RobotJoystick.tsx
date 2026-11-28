import React, { useCallback, useEffect, useRef, useState } from 'react';

export type JoystickDirection = 'forward' | 'backward' | 'left' | 'right' | 'stop';

interface RobotJoystickProps {
  isHardwareConnected: boolean;
  onVectorChange: (direction: JoystickDirection, vector: { x: number; y: number }) => void;
  onHaptic?: (pattern: number | number[]) => void;
}

const PAD_RADIUS = 64; // px (total pad size 128px)
const MAX_TRAVEL = 40; // px thumb travel radius
const DEADZONE = 0.22;

function resolveDirection(nx: number, ny: number): JoystickDirection {
  const magnitude = Math.hypot(nx, ny);
  if (magnitude < DEADZONE) {
    return 'stop';
  }
  if (Math.abs(ny) >= Math.abs(nx)) {
    return ny > 0 ? 'forward' : 'backward';
  }
  return nx > 0 ? 'right' : 'left';
}

export const RobotJoystick: React.FC<RobotJoystickProps> = ({
  isHardwareConnected,
  onVectorChange,
  onHaptic,
}) => {
  const padRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const lastDirectionRef = useRef<JoystickDirection>('stop');
  const onVectorChangeRef = useRef(onVectorChange);
  onVectorChangeRef.current = onVectorChange;

  const [thumb, setThumb] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [vector, setVector] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [direction, setDirection] = useState<JoystickDirection>('stop');
  const [isDragging, setIsDragging] = useState(false);

  const resetJoystick = useCallback(
    (emitHaptic: boolean) => {
      activePointerIdRef.current = null;
      setIsDragging(false);
      setThumb({ x: 0, y: 0 });
      setVector({ x: 0, y: 0 });

      if (lastDirectionRef.current !== 'stop') {
        lastDirectionRef.current = 'stop';
        setDirection('stop');
        if (emitHaptic) {
          onHaptic?.(12);
        }
        onVectorChangeRef.current('stop', { x: 0, y: 0 });
      } else {
        setDirection('stop');
        onVectorChangeRef.current('stop', { x: 0, y: 0 });
      }
    },
    [onHaptic]
  );

  useEffect(() => {
    return () => {
      if (lastDirectionRef.current !== 'stop') {
        lastDirectionRef.current = 'stop';
        onVectorChangeRef.current('stop', { x: 0, y: 0 });
      }
    };
  }, []);

  const updateFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const pad = padRef.current;
      if (!pad) return;

      const rect = pad.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;

      let dx = clientX - centerX;
      let dy = clientY - centerY;
      const dist = Math.hypot(dx, dy);

      if (dist > MAX_TRAVEL) {
        const scale = MAX_TRAVEL / dist;
        dx *= scale;
        dy *= scale;
      }

      // Normalize: +x is right, +y is forward (up on screen)
      const nx = Number((dx / MAX_TRAVEL).toFixed(2));
      const ny = Number((-dy / MAX_TRAVEL).toFixed(2));
      const nextDir = resolveDirection(nx, ny);

      setThumb({ x: dx, y: dy });
      setVector({ x: nx, y: ny });
      setDirection(nextDir);

      if (nextDir !== lastDirectionRef.current) {
        lastDirectionRef.current = nextDir;
        onHaptic?.(nextDir === 'stop' ? 10 : 22);
      }

      onVectorChangeRef.current(nextDir, { x: nx, y: ny });
    },
    [onHaptic]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    activePointerIdRef.current = e.pointerId;
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || activePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    resetJoystick(true);
  };

  const throttlePct = Math.min(100, Math.round(Math.hypot(vector.x, vector.y) * 100));

  return (
    <div className="mt-4 pt-4 border-t border-white/10">
      <div className="flex items-center justify-between mb-3">
        <span className="text-[10px] font-mono text-purple-400 uppercase tracking-widest font-semibold">
          Body Joystick Control
        </span>
        <span
          className={`text-[9px] font-mono px-2 py-0.5 rounded border ${
            isHardwareConnected
              ? 'text-green-400 bg-green-500/10 border-green-500/30'
              : 'text-cyan-400/80 bg-cyan-500/10 border-cyan-500/20'
          }`}
        >
          {isHardwareConnected ? 'HC-05 LIVE' : 'BODY SYNC'}
        </span>
      </div>

      <div className="flex items-center gap-4 bg-white/[0.03] border border-white/10 rounded-2xl p-3">
        {/* Draggable Joystick Pad */}
        <div
          ref={padRef}
          role="application"
          aria-label="Robot body joystick control"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onClick={(e) => e.stopPropagation()}
          className={`relative shrink-0 rounded-full touch-none select-none cursor-grab active:cursor-grabbing flex items-center justify-center border transition-colors ${
            isDragging && direction !== 'stop'
              ? 'bg-purple-950/40 border-purple-400/60 shadow-[0_0_24px_rgba(168,85,247,0.28)]'
              : 'bg-black/60 border-white/15 hover:border-purple-400/40'
          }`}
          style={{ width: PAD_RADIUS * 2, height: PAD_RADIUS * 2 }}
        >
          {/* Crosshair & Deadzone Ring */}
          <div className="absolute inset-x-4 top-1/2 -translate-y-1/2 h-px bg-white/10 pointer-events-none" />
          <div className="absolute inset-y-4 left-1/2 -translate-x-1/2 w-px bg-white/10 pointer-events-none" />
          <div className="w-8 h-8 rounded-full border border-dashed border-white/15 pointer-events-none" />

          {/* Cardinal Markers */}
          <span className={`absolute top-1.5 text-[9px] font-mono pointer-events-none transition-colors ${direction === 'forward' ? 'text-cyan-300' : 'text-white/25'}`}>
            ▲
          </span>
          <span className={`absolute bottom-1.5 text-[9px] font-mono pointer-events-none transition-colors ${direction === 'backward' ? 'text-cyan-300' : 'text-white/25'}`}>
            ▼
          </span>
          <span className={`absolute left-2 text-[9px] font-mono pointer-events-none transition-colors ${direction === 'left' ? 'text-cyan-300' : 'text-white/25'}`}>
            ◀
          </span>
          <span className={`absolute right-2 text-[9px] font-mono pointer-events-none transition-colors ${direction === 'right' ? 'text-cyan-300' : 'text-white/25'}`}>
            ▶
          </span>

          {/* Draggable Stick Puck */}
          <div
            className={`w-11 h-11 rounded-full border shadow-lg flex items-center justify-center pointer-events-none ${
              isDragging
                ? 'transition-none bg-gradient-to-br from-purple-400 to-cyan-400 border-white/70 shadow-[0_0_18px_rgba(34,211,238,0.55)] scale-105'
                : 'transition-transform duration-200 ease-out bg-gradient-to-br from-purple-500/80 to-cyan-500/70 border-white/40'
            }`}
            style={{
              transform: `translate3d(${thumb.x}px, ${thumb.y}px, 0)`,
            }}
          >
            <div className="w-3 h-3 rounded-full bg-white/80 shadow-inner" />
          </div>
        </div>

        {/* Live Telemetry Readout */}
        <div className="flex-1 min-w-0 font-mono space-y-2">
          <div>
            <div className="text-[9px] text-white/35 uppercase tracking-wider">Direction</div>
            <div
              className={`text-xs font-bold tracking-wider uppercase truncate ${
                direction !== 'stop' ? 'text-cyan-300' : 'text-white/60'
              }`}
            >
              {direction === 'stop' ? 'IDLE / CENTER' : direction}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[10px]">
            <div className="bg-black/40 border border-white/5 rounded-lg px-2 py-1">
              <span className="text-white/35">X </span>
              <span className="text-purple-300">{vector.x.toFixed(2)}</span>
            </div>
            <div className="bg-black/40 border border-white/5 rounded-lg px-2 py-1">
              <span className="text-white/35">Y </span>
              <span className="text-cyan-300">{vector.y.toFixed(2)}</span>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-[9px] text-white/35 mb-1">
              <span>THROTTLE</span>
              <span>{throttlePct}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-purple-500 to-cyan-400 transition-all duration-75"
                style={{ width: `${throttlePct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      <p className="text-[9px] text-white/30 mt-2">
        Drag to steer the robot body and eyes. Release to center and stop.
      </p>
    </div>
  );
};
