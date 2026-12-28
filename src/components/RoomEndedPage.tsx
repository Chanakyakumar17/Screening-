import { BrandLogo } from './BrandLogo';

interface RoomEndedPageProps {
  title?: string;
  reason?: string;
  onReturnHome: () => void;
  onHostNew: () => void;
}

const ENDED_IMG = '/src/assets/images/room_ended_backdrop_1798480726020.jpg';

export function RoomEndedPage({ title, reason, onReturnHome, onHostNew }: RoomEndedPageProps) {
  return (
    <div className="min-h-screen bg-[#080808] text-white relative flex items-center justify-center overflow-hidden px-6 py-16">
      <img
        src={ENDED_IMG}
        alt="Empty dark cinema auditorium after screening"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover scale-[1.18] opacity-40"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#080808] via-[#080808]/75 to-[#080808]/70" />

      <div className="relative z-10 max-w-lg text-center space-y-6">
        <div className="flex justify-center">
          <BrandLogo compact />
        </div>
        <div className="space-y-2.5">
          <p className="text-xs tracking-[0.18em] text-[#D4AF37] uppercase">Credits Rolled</p>
          <h1 className="font-display text-4xl sm:text-5xl font-semibold text-white">
            {title ? `${title} has ended` : 'This Screening Has Ended'}
          </h1>
          <p className="text-sm text-[#A0A0A0] leading-relaxed">
            {reason ||
              'The screening room has been closed and all active sessions were disconnected. Thank you for watching together.'}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={onHostNew}
            className="px-6 py-3 text-sm font-semibold bg-[#E50914] hover:bg-[#f40612] text-white rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            Host Another Screening
          </button>
          <button
            type="button"
            onClick={onReturnHome}
            className="px-6 py-3 text-sm font-semibold bg-white/[0.08] hover:bg-white/[0.14] text-white rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            Return Home
          </button>
        </div>
      </div>
    </div>
  );
}
