import { useEffect, useRef } from 'react';

interface ShieldBackgroundProps {
  status: 'nominal' | 'warning' | 'critical';
}

const HEX_CELLS: Array<{ cx: number; cy: number; opacity: number; tint: 'gold' | 'cyan' | 'purple' }> = (() => {
  const cells: Array<{ cx: number; cy: number; opacity: number; tint: 'gold' | 'cyan' | 'purple' }> = [];
  const R = 315;
  const centerX = 1040;
  const centerY = 560;
  const hexR = 26;
  const dx = hexR * 1.52;
  const dy = hexR * Math.sqrt(3) * 0.96;

  for (let col = -12; col <= 10; col++) {
    for (let row = -10; row <= 10; row++) {
      const x = centerX + col * dx;
      const y = centerY + row * dy + (Math.abs(col) % 2 === 1 ? dy * 0.5 : 0);
      const dist = Math.hypot(x - centerX, y - centerY);
      if (dist > R - 14) continue;

      const nx = (x - centerX) / R;
      const ny = (y - centerY) / R;
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      const lightDot = Math.max(0, -0.62 * nx - 0.58 * ny + 0.52 * nz);
      const falloff = Math.pow(lightDot, 1.35);
      if (falloff < 0.08) continue;

      const tint: 'gold' | 'cyan' | 'purple' =
        (Math.abs(col + row) % 7 === 0)
          ? 'purple'
          : (Math.abs(col * 3 + row) % 5 === 0)
            ? 'cyan'
            : 'gold';

      cells.push({
        cx: Math.round(x * 10) / 10,
        cy: Math.round(y * 10) / 10,
        opacity: Math.min(0.62, Math.round(falloff * 0.65 * 100) / 100),
        tint,
      });
    }
  }
  return cells;
})();

function hexPath(cx: number, cy: number, r = 21): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return `M ${pts.join(' L ')} Z`;
}

export default function ShieldBackground({ status }: ShieldBackgroundProps) {
  const glowRef = useRef<HTMLDivElement | null>(null);
  const cursorGlowRef = useRef<HTMLDivElement | null>(null);
  const honeycombLayerRef = useRef<SVGGElement | null>(null);
  const domeLayerRef = useRef<SVGGElement | null>(null);
  const streamLayerRef = useRef<SVGGElement | null>(null);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const initW = typeof window !== 'undefined' ? window.innerWidth || 1440 : 1440;
    const initH = typeof window !== 'undefined' ? window.innerHeight || 900 : 900;

    let targetX = 0;
    let targetY = 0;
    let currentX = 0;
    let currentY = 0;
    let targetPxX = initW * 0.5;
    let targetPxY = initH * 0.45;
    let currentPxX = targetPxX;
    let currentPxY = targetPxY;
    let rafId = 0;

    const updateFromClient = (clientX: number, clientY: number) => {
      const w = window.innerWidth || 1440;
      const h = window.innerHeight || 900;
      targetX = (clientX / w - 0.5) * 2;
      targetY = (clientY / h - 0.5) * 2;
      targetPxX = clientX;
      targetPxY = clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      updateFromClient(e.clientX, e.clientY);
    };
    const onMouseMove = (e: MouseEvent) => {
      updateFromClient(e.clientX, e.clientY);
    };
    const onPointerLeave = () => {
      targetX = 0;
      targetY = 0;
    };

    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    window.addEventListener('mousemove', onMouseMove, { capture: true, passive: true });
    document.addEventListener('mouseleave', onPointerLeave);

    const animate = () => {
      currentX += (targetX - currentX) * 0.09;
      currentY += (targetY - currentY) * 0.09;
      currentPxX += (targetPxX - currentPxX) * 0.11;
      currentPxY += (targetPxY - currentPxY) * 0.11;

      if (glowRef.current) {
        glowRef.current.style.transform = `translate3d(${(currentX * 42).toFixed(2)}px, ${(currentY * 32).toFixed(2)}px, 0) scale(1.08)`;
      }
      if (honeycombLayerRef.current) {
        honeycombLayerRef.current.style.transform = `translate3d(${(currentX * -38).toFixed(2)}px, ${(currentY * -28).toFixed(2)}px, 0)`;
      }
      if (domeLayerRef.current) {
        domeLayerRef.current.style.transform = `translate3d(${(currentX * -62).toFixed(2)}px, ${(currentY * -44).toFixed(2)}px, 0)`;
      }
      if (streamLayerRef.current) {
        streamLayerRef.current.style.transform = `translate3d(${(currentX * -88).toFixed(2)}px, ${(currentY * -62).toFixed(2)}px, 0)`;
      }
      if (cursorGlowRef.current) {
        cursorGlowRef.current.style.transform = `translate3d(${(currentPxX - 310).toFixed(1)}px, ${(currentPxY - 310).toFixed(1)}px, 0)`;
      }

      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove, { capture: true });
      window.removeEventListener('mousemove', onMouseMove, { capture: true });
      document.removeEventListener('mouseleave', onPointerLeave);
    };
  }, []);

  const primaryStroke =
    status === 'critical' ? '#FDE68A' : status === 'warning' ? '#FBBF24' : '#E5B961';
  const secondaryStroke = status === 'critical' ? '#FEF3C7' : '#FDE68A';
  const tertiaryStroke = '#B58D3D';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#050507]"
    >
      {/* Deep Obsidian Ambient Light Field (Unified Soft Light-Gold Depth) */}
      <div
        ref={glowRef}
        className="absolute -inset-20 will-change-transform bg-[radial-gradient(circle_at_16%_14%,rgba(251,191,36,0.1)_0%,transparent_44%),radial-gradient(circle_at_84%_22%,rgba(253,230,138,0.08)_0%,transparent_42%),radial-gradient(circle_at_68%_82%,rgba(214,166,79,0.09)_0%,transparent_46%),linear-gradient(180deg,#050507_0%,#080706_50%,#040405_100%)]"
      />

      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        className="relative w-full h-full opacity-90"
      >
        <defs>
          <pattern
            id="obsidian-honeycomb-grid"
            width="48.5"
            height="84"
            patternUnits="userSpaceOnUse"
          >
            <polygon
              points="24.25,14 48.5,28 48.5,56 24.25,70 0,56 0,28"
              fill="#0f0e0c"
              fillOpacity="0.62"
            />
            <polygon
              points="0,-28 24.25,-14 24.25,14 0,28 -24.25,14 -24.25,-14"
              fill="#0a0908"
              fillOpacity="0.72"
            />
            <polygon
              points="48.5,-28 72.75,-14 72.75,14 48.5,28 24.25,14 24.25,-14"
              fill="#0a0908"
              fillOpacity="0.72"
            />
            <polygon
              points="0,56 24.25,70 24.25,98 0,112 -24.25,98 -24.25,70"
              fill="#0c0b09"
              fillOpacity="0.68"
            />
            <polygon
              points="48.5,56 72.75,70 72.75,98 48.5,112 24.25,98 24.25,70"
              fill="#0c0b09"
              fillOpacity="0.68"
            />
            <path
              d="M 24.25 0 L 24.25 14 M 0 28 L 24.25 14 L 48.5 28 M 0 28 L 0 56 L 24.25 70 L 48.5 56 L 48.5 28 M 24.25 70 L 24.25 84"
              fill="none"
              stroke={primaryStroke}
              strokeOpacity="0.16"
              strokeWidth="0.95"
            />
          </pattern>

          <radialGradient id="obsidian-vignette" cx="50%" cy="46%" r="74%">
            <stop offset="0%" stopColor="#0c0b09" stopOpacity="0.06" />
            <stop offset="68%" stopColor="#050507" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#020203" stopOpacity="0.78" />
          </radialGradient>

          <radialGradient id="impact-flare" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FEFCE8" stopOpacity="0.88" />
            <stop offset="22%" stopColor={secondaryStroke} stopOpacity="0.52" />
            <stop offset="56%" stopColor={tertiaryStroke} stopOpacity="0.18" />
            <stop offset="100%" stopColor={primaryStroke} stopOpacity="0" />
          </radialGradient>

          <radialGradient id="dome-rim" cx="35%" cy="32%" r="65%">
            <stop offset="0%" stopColor={secondaryStroke} stopOpacity="0.16" />
            <stop offset="48%" stopColor={tertiaryStroke} stopOpacity="0.09" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.0" />
          </radialGradient>

          <linearGradient id="base-ellipse" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={tertiaryStroke} stopOpacity="0.05" />
            <stop offset="50%" stopColor={secondaryStroke} stopOpacity="0.24" />
            <stop offset="100%" stopColor={primaryStroke} stopOpacity="0.08" />
          </linearGradient>
        </defs>

        {/* Parallax Layer 0: Obsidian Hexagonal Lattice */}
        <g ref={honeycombLayerRef} className="will-change-transform">
          <rect
            x="-240"
            y="-180"
            width="1920"
            height="1260"
            fill="url(#obsidian-honeycomb-grid)"
          />
        </g>
        <rect x="0" y="0" width="1440" height="900" fill="url(#obsidian-vignette)" />

        {/* Parallax Layer 1: Unified Light-Gold Energy Shield Dome */}
        <g ref={domeLayerRef} className="will-change-transform">
          <circle cx="1040" cy="560" r="325" fill="url(#dome-rim)" />

          <path
            d="M 800 790 A 340 340 0 1 1 1315 360"
            fill="none"
            stroke={secondaryStroke}
            strokeOpacity="0.34"
            strokeWidth="2"
          />
          <circle
            cx="1040"
            cy="560"
            r="316"
            fill="none"
            stroke={primaryStroke}
            strokeOpacity="0.22"
            strokeWidth="1.2"
          />

          <g>
            {HEX_CELLS.map((cell, i) => {
              const fill =
                cell.tint === 'cyan'
                  ? secondaryStroke
                  : cell.tint === 'purple'
                    ? tertiaryStroke
                    : primaryStroke;
              return (
                <path
                  key={i}
                  d={hexPath(cell.cx, cell.cy)}
                  fill={fill}
                  fillOpacity={cell.opacity * 0.28}
                  stroke={fill}
                  strokeOpacity={cell.opacity * 0.42}
                  strokeWidth="0.85"
                />
              );
            })}
          </g>

          <ellipse
            cx="1040"
            cy="832"
            rx="235"
            ry="34"
            fill="url(#base-ellipse)"
            stroke={secondaryStroke}
            strokeOpacity="0.28"
            strokeWidth="1.1"
          />
        </g>

        {/* Parallax Layer 2: Orbital Filaments & Impact Flare */}
        <g ref={streamLayerRef} className="will-change-transform">
          <g fill="none" strokeLinecap="round">
            <path
              d="M 410 115 C 570 165, 695 250, 818 352"
              stroke={secondaryStroke}
              strokeOpacity="0.38"
              strokeWidth="1.2"
            />
            <path
              d="M 455 155 C 590 210, 705 275, 818 352"
              stroke={primaryStroke}
              strokeOpacity="0.36"
              strokeWidth="1.0"
            />
            <path
              d="M 818 352 C 705 430, 575 505, 435 595"
              stroke={tertiaryStroke}
              strokeOpacity="0.34"
              strokeWidth="1.2"
            />
            <path
              d="M 818 352 C 715 460, 610 535, 485 620"
              stroke={secondaryStroke}
              strokeOpacity="0.28"
              strokeWidth="0.95"
            />
          </g>

          {[
            [560, 180, 3.2],
            [635, 222, 4.0],
            [685, 250, 2.8],
            [730, 286, 3.5],
            [762, 310, 3.0],
            [660, 465, 3.0],
            [595, 512, 3.6],
            [520, 558, 3.2],
            [460, 596, 4.0],
            [495, 614, 2.8],
          ].map(([x, y, r], idx) => (
            <circle
              key={idx}
              cx={x}
              cy={y}
              r={r}
              fill={idx % 3 === 0 ? '#fef3c7' : idx % 3 === 1 ? '#fde68a' : '#d6a64f'}
              fillOpacity={0.68}
            />
          ))}

          <circle cx="818" cy="352" r="95" fill="url(#impact-flare)" />
        </g>
      </svg>

      {/* Smooth Cursor-Tracking Unified Light-Gold Ambient Illumination */}
      <div
        ref={cursorGlowRef}
        className="pointer-events-none fixed top-0 left-0 w-[620px] h-[620px] rounded-full will-change-transform bg-[radial-gradient(circle,rgba(253,230,138,0.09)_0%,rgba(251,191,36,0.05)_36%,rgba(214,166,79,0.03)_58%,transparent_74%)]"
      />
    </div>
  );
}
