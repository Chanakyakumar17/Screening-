interface BrandLogoProps {
  onClick?: () => void;
  compact?: boolean;
}

export function BrandLogo({ onClick, compact = false }: BrandLogoProps) {
  const content = (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <svg
        width={compact ? 22 : 26}
        height={compact ? 22 : 26}
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect x="2" y="4" width="24" height="20" rx="2" stroke="#E50914" strokeWidth="1.75" />
        <line x1="7" y1="4" x2="7" y2="24" stroke="#E50914" strokeWidth="1.2" strokeOpacity="0.65" />
        <line x1="21" y1="4" x2="21" y2="24" stroke="#E50914" strokeWidth="1.2" strokeOpacity="0.65" />
        <path d="M12 10.25L18.25 14L12 17.75V10.25Z" fill="#D4AF37" />
      </svg>
      <span
        className={`font-display font-semibold tracking-[0.14em] text-white uppercase leading-none ${
          compact ? 'text-base sm:text-lg' : 'text-lg sm:text-[21px]'
        }`}
      >
        Craft Screening
      </span>
    </span>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center focus-visible:outline-[#D4AF37] cursor-pointer whitespace-nowrap shrink-0"
        aria-label="Craft Screening home"
      >
        {content}
      </button>
    );
  }

  return content;
}
