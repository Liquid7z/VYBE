"use client";

export function BrandMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="lc-pearl" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#faf7f2" />
          <stop offset="52%" stopColor="#d4d0c8" />
          <stop offset="100%" stopColor="#c4b5fd" />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16" r="14" fill="#131317" stroke="url(#lc-pearl)" strokeWidth="1.5" />
      <circle cx="16" cy="16" r="6" fill="url(#lc-pearl)" />
      <circle cx="13.5" cy="13.5" r="2" fill="#0a0a0c" fillOpacity="0.45" />
    </svg>
  );
}
