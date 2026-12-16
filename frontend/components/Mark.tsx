"use client";
import { useId } from "react";

/** The deepcrew-ai logo: a lead node linked to two teammates, with signals travelling the links. */
export function Mark({ size = 24, animate = true }: { size?: number; spin?: boolean; animate?: boolean }) {
  const id = useId().replace(/:/g, "");
  const g = `g${id}`;
  const gs = `gs${id}`;
  const nL = `nL${id}`;
  const nS = `nS${id}`;
  const pl = `pl${id}`;
  const pr = `pr${id}`;
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" fill="none" aria-hidden className="shrink-0">
      <defs>
        <filter id={g}>
          <feGaussianBlur stdDeviation="1.8" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id={gs}>
          <feGaussianBlur stdDeviation="1.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <radialGradient id={nL} cx="40%" cy="30%" r="65%">
          <stop offset="0%" stopColor="#fff" />
          <stop offset="100%" stopColor="#aaa" />
        </radialGradient>
        <radialGradient id={nS} cx="40%" cy="30%" r="65%">
          <stop offset="0%" stopColor="#ccc" />
          <stop offset="100%" stopColor="#666" />
        </radialGradient>
      </defs>
      <rect x="0" y="0" width="44" height="44" rx="10" fill="#0a0a0a" />
      <line x1="22" y1="10" x2="9" y2="34" stroke="rgba(255,255,255,0.22)" strokeWidth="1.1" strokeLinecap="round" />
      <line x1="22" y1="10" x2="35" y2="34" stroke="rgba(255,255,255,0.22)" strokeWidth="1.1" strokeLinecap="round" />
      <line x1="9" y1="34" x2="35" y2="34" stroke="rgba(255,255,255,0.10)" strokeWidth="0.8" strokeDasharray="2.5 2.5" strokeLinecap="round" />
      <circle cx="22" cy="10" r="7.5" stroke="rgba(255,255,255,0.09)" strokeWidth="0.8" />
      <path id={pl} d="M22,10 L9,34" />
      <path id={pr} d="M22,10 L35,34" />
      {animate && (
        <>
          <circle r="1.4" fill="white" opacity="0.8">
            <animateMotion dur="2s" repeatCount="indefinite">
              <mpath href={`#${pl}`} />
            </animateMotion>
          </circle>
          <circle r="1.4" fill="white" opacity="0.8">
            <animateMotion dur="2s" begin="1s" repeatCount="indefinite">
              <mpath href={`#${pr}`} />
            </animateMotion>
          </circle>
        </>
      )}
      <circle cx="22" cy="10" r="4.5" fill={`url(#${nL})`} filter={`url(#${g})`} />
      <circle cx="22" cy="9" r="1.6" fill="rgba(255,255,255,0.45)" />
      <circle cx="9" cy="34" r="3.2" fill={`url(#${nS})`} filter={`url(#${gs})`} />
      <circle cx="9" cy="33.4" r="1.1" fill="rgba(255,255,255,0.38)" />
      <circle cx="35" cy="34" r="3.2" fill={`url(#${nS})`} filter={`url(#${gs})`} />
      <circle cx="35" cy="33.4" r="1.1" fill="rgba(255,255,255,0.38)" />
    </svg>
  );
}
