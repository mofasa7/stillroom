/** Vector interpretation of the approved Atelier mirrored-E identity. */
export function BrandMark({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 100 64" fill="currentColor" aria-hidden="true">
      <path d="M3 5h43l3 14C42 9 37 8 21 8v22h17v-6h2v16h-2v-7H21v23c17 0 23-3 28-13l-3 16H3v-1c8-2 9-4 9-10V16C12 10 11 8 3 6Z" />
      <path
        transform="translate(100 0) scale(-1 1)"
        d="M3 5h43l3 14C42 9 37 8 21 8v22h17v-6h2v16h-2v-7H21v23c17 0 23-3 28-13l-3 16H3v-1c8-2 9-4 9-10V16C12 10 11 8 3 6Z"
      />
    </svg>
  );
}

export function Brand() {
  return (
    <div className="brand" aria-label="Esthete Atelier">
      <span className="brand-seal">
        <BrandMark />
      </span>
      <span className="brand-lockup">
        <span className="wordmark">ESTHETE</span>
        <span className="brand-caption">COLOR, WITH INTENTION.</span>
      </span>
    </div>
  );
}
