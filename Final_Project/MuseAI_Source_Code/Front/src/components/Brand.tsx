export function Eye({ className = "" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 110 70"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M10 26Q50 0 96 27M10 33Q52 16 94 34Q61 58 27 37M16 22L7 23M76 42L76 58M60 48Q37 78 27 58Q25 52 32 51Q40 51 34 59M83 30L99 37"
        stroke="currentColor"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        d="M65 33a12 12 0 1 1-24 0a12 12 0 1 1 24 0"
        stroke="currentColor"
        strokeWidth="3"
      />
    </svg>
  );
}
export function Brand() {
  return (
    <div className="brand">
      <Eye />
      <span>
        Musi <span>Ai</span>
      </span>
    </div>
  );
}
