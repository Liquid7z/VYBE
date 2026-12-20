"use client";

import { useEffect, useMemo } from "react";
import type { OccasionId, XmasKindId } from "@/lib/domain/types";

interface ParticleSpec {
  left: number;
  size: number;
  color: string;
  dur: number;
  delay: number;
  drift: number;
  kind: string;
}

function makeParticles(count: number, colors: string[], kinds: string[]): ParticleSpec[] {
  const rand = (min: number, max: number) => min + Math.random() * (max - min);
  return Array.from({ length: count }, (_, idx) => ({
    left: rand(-2, 98),
    size: rand(8, 18),
    color: colors[idx % colors.length],
    dur: rand(9, 17),
    delay: -rand(0, 16),
    drift: rand(-75, 75),
    kind: kinds[idx % kinds.length],
  }));
}

export function ShaadiFX({
  on,
  occasion,
  calm,
}: {
  on: boolean;
  occasion: OccasionId | null;
  calm?: boolean;
}) {
  useEffect(() => {
    const html = document.documentElement;
    if (on) html.dataset.shaadi = occasion ?? "";
    else delete html.dataset.shaadi;
    return () => {
      delete html.dataset.shaadi;
    };
  }, [on, occasion]);

  const particles = useMemo(() => {
    const palette =
      occasion === "mehendi"
        ? ["#2f6b3a", "#ffc93c", "#ff7eb6"]
        : occasion === "sangeet"
          ? ["#ff5cc8", "#ffd166", "#c77dff"]
          : occasion === "afterparty"
            ? ["#ff2fd0", "#00f0ff", "#8b5cf6"]
            : ["#ffb703", "#fb8500", "#e63946", "#ffd166"];
    return makeParticles(calm ? 10 : 18, palette, ["petal", "spark"]);
  }, [occasion, calm]);

  if (!on) return null;

  return (
    <div aria-hidden="true" style={{ zIndex: 1 }} className="pointer-events-none fixed inset-0 overflow-hidden">
      {/* Top Toran Garland */}
      <svg className="h-14 w-full opacity-80" viewBox="0 0 1440 56" preserveAspectRatio="none">
        {Array.from({ length: 14 }, (_, i) => {
          const x = i * 110;
          const color =
            occasion === "sangeet" ? "#ff5cc8" : occasion === "mehendi" ? "#3f8a4b" : "#ffb703";
          return (
            <g key={i} transform={`translate(${x} 0)`}>
              <path d="M0 4 Q55 38 110 4" fill="none" stroke={color} strokeOpacity="0.65" strokeWidth="1.5" />
              <circle cx="55" cy="24" r="4" fill={color} />
              <circle cx="55" cy="36" r="3" fill="#ff4d6d" />
            </g>
          );
        })}
      </svg>

      {particles.map((p, i) => (
        <span
          key={i}
          className="lc-fall rounded-full"
          style={
            {
              left: `${p.left}%`,
              width: p.size,
              height: p.kind === "petal" ? p.size * 0.65 : p.size,
              background: p.color,
              opacity: 0.72,
              animationDuration: `${p.dur}s`,
              animationDelay: `${p.delay}s`,
              "--drift": `${p.drift}px`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

export function ChristmasFX({
  on,
  kind,
  calm,
}: {
  on: boolean;
  kind: XmasKindId | null;
  calm?: boolean;
}) {
  useEffect(() => {
    const html = document.documentElement;
    if (on) html.dataset.xmas = kind ?? "";
    else delete html.dataset.xmas;
    return () => {
      delete html.dataset.xmas;
    };
  }, [on, kind]);

  const flakes = useMemo(
    () =>
      makeParticles(
        calm ? 16 : 28,
        kind === "party" ? ["#ffffff", "#ffd25e", "#ff4d5e"] : ["#ffffff", "#c4ecff"],
        ["flake"],
      ),
    [kind, calm],
  );

  if (!on) return null;

  return (
    <div aria-hidden="true" style={{ zIndex: 1 }} className="pointer-events-none fixed inset-0 overflow-hidden">
      <svg className="h-16 w-full opacity-90" viewBox="0 0 1440 64" preserveAspectRatio="none">
        {Array.from({ length: 12 }, (_, i) => {
          const x = i * 120;
          const colors = ["#ff3b4e", "#ffd25e", "#37d67a", "#8fd3ff"];
          return (
            <g key={i} transform={`translate(${x} 0)`}>
              <path d="M0 6 Q60 44 120 6" fill="none" stroke="#184e35" strokeWidth="2" />
              {[0.25, 0.5, 0.75].map((t, j) => {
                const bx = 120 * t;
                const by = (1 - t) * (1 - t) * 6 + 2 * (1 - t) * t * 44 + t * t * 6;
                const c = colors[(i + j) % colors.length];
                return <circle key={j} cx={bx} cy={by + 7} r="5" fill={c} />;
              })}
            </g>
          );
        })}
      </svg>

      {flakes.map((f, i) => (
        <span
          key={i}
          className="lc-fall rounded-full"
          style={
            {
              left: `${f.left}%`,
              width: f.size * 0.55,
              height: f.size * 0.55,
              background: f.color,
              opacity: 0.75,
              animationDuration: `${f.dur}s`,
              animationDelay: `${f.delay}s`,
              "--drift": `${f.drift}px`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}
