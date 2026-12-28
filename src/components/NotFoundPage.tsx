import { BrandLogo } from './BrandLogo';

interface NotFoundPageProps {
  onReturnHome: () => void;
}

export function NotFoundPage({ onReturnHome }: NotFoundPageProps) {
  return (
    <div className="min-h-screen bg-[#080808] text-white flex flex-col items-center justify-center px-6 text-center">
      <BrandLogo compact onClick={onReturnHome} />
      <p className="font-mono-tabular text-xs text-[#E50914] mt-10 mb-2">404</p>
      <h1 className="font-display text-4xl sm:text-5xl font-semibold mb-3">
        Screening Room Not Found
      </h1>
      <p className="text-sm text-[#A0A0A0] max-w-md mb-8 leading-relaxed">
        The page or private invitation link you followed does not exist or has expired.
      </p>
      <button
        type="button"
        onClick={onReturnHome}
        className="px-6 py-3 text-sm font-semibold bg-[#E50914] hover:bg-[#f40612] text-white rounded-md transition-colors cursor-pointer whitespace-nowrap"
      >
        Back to Home
      </button>
    </div>
  );
}
