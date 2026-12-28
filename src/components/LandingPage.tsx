import { useState, type FormEvent } from 'react';
import { ArrowRight, Check, Film, HardDrive, Lock, Shield, Users, X } from 'lucide-react';
import { BrandLogo } from './BrandLogo';

interface LandingPageProps {
  onHostClick: () => void;
  onJoinClick: () => void;
  hostSignedInName?: string | null;
}

const HERO_IMG = '/src/assets/images/hero_private_cinema_1798480720981.jpg';
const YOUTUBE_IMG = '/src/assets/images/feature_youtube_sync_1798480722034.jpg';
const LOCAL_IMG = '/src/assets/images/feature_local_media_1798480721729.jpg';
const FOYER_IMG = '/src/assets/images/feature_waiting_room_1798480722918.jpg';

export function LandingPage({ onHostClick, onJoinClick, hostSignedInName }: LandingPageProps) {
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactMessage, setContactMessage] = useState('');
  const [contactSubmitted, setContactSubmitted] = useState(false);
  const [contactError, setContactError] = useState('');
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | null>(null);

  const handleContactSubmit = (e: FormEvent) => {
    e.preventDefault();
    setContactError('');
    const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.trim());
    if (!contactName.trim() || !emailValid || contactMessage.trim().length < 10) {
      setContactError('Please provide your name, a valid email address, and a brief note.');
      return;
    }
    setContactSubmitted(true);
  };

  return (
    <div className="min-h-screen bg-[#080808] text-white">
      {/* Top Bar Contract: [Brand] — [4 nav links] — [1 primary action] */}
      <header className="sticky top-0 z-40 bg-[#080808]/90 backdrop-blur-md border-b border-white/[0.07]">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <BrandLogo
            onClick={() => {
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#A0A0A0]">
            <a href="#home" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Home
            </a>
            <a href="#about" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              About
            </a>
            <a href="#features" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Features
            </a>
            <a href="#contact" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Contact
            </a>
          </nav>

          <button
            type="button"
            onClick={onHostClick}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#E50914] hover:bg-[#f40612] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {hostSignedInName ? 'Host Dashboard' : 'Host a Screening'}
          </button>
        </div>
      </header>

      {/* Hero Section */}
      <section id="home" className="relative min-h-[calc(100vh-4rem)] flex items-end lg:items-center overflow-hidden">
        <div className="absolute inset-0 bg-[#080808]">
          <img
            src={HERO_IMG}
            alt="Private dark cinema auditorium with warm gold floor lighting"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover object-center opacity-70"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#080808] via-[#080808]/60 to-[#080808]/45" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#080808]/95 via-[#080808]/55 to-transparent" />
        </div>

        <div className="relative z-10 max-w-7xl mx-auto w-full px-6 py-20 lg:py-28">
          <div className="max-w-2xl">
            <p className="text-xs sm:text-sm tracking-[0.18em] text-[#D4AF37] uppercase mb-5 font-medium">
              Your Film · Your People · One Screening
            </p>
            <h1
              className="font-display font-semibold text-white leading-[1.04] tracking-tight mb-6"
              style={{ fontSize: 'clamp(2.75rem, 5.2vw, 4.75rem)', textWrap: 'balance' }}
            >
              Every Film Deserves an Audience.
            </h1>
            <p className="text-base sm:text-lg text-[#D0D0D0] leading-relaxed max-w-xl mb-10">
              Create your private screening room, invite your people, and experience cinema together.
              Synchronized playback for YouTube and direct WebRTC streaming for large local films —
              strictly capped at 30 approved guests.
            </p>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5">
              <button
                type="button"
                onClick={onHostClick}
                className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 text-sm font-semibold tracking-wide bg-[#E50914] hover:bg-[#f40612] text-white rounded-md transition-colors cursor-pointer whitespace-nowrap cinema-glow"
              >
                Host a Screening
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onJoinClick}
                className="inline-flex items-center justify-center gap-2 px-7 py-3.5 text-sm font-semibold tracking-wide bg-white/[0.06] hover:bg-white/[0.12] border border-white/20 text-white rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                Join a Screening
              </button>
            </div>

            <div className="mt-10 pt-6 border-t border-white/10 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#A0A0A0]">
              <span>Max 30 guests per room</span>
              <span aria-hidden="true">·</span>
              <span>Host-approved waiting room</span>
              <span aria-hidden="true">·</span>
              <span>No server upload for 20 GB+ files</span>
            </div>
          </div>
        </div>
      </section>

      {/* About / Manifesto */}
      <section id="about" className="py-24 lg:py-28 border-t border-white/[0.06] bg-[#0B0B0B]">
        <div className="max-w-7xl mx-auto px-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
            <div className="lg:col-span-5">
              <p className="text-xs tracking-[0.16em] text-[#D4AF37] uppercase mb-3">About</p>
              <h2
                className="font-display text-3xl sm:text-5xl font-semibold text-white leading-[1.08]"
                style={{ textWrap: 'balance' }}
              >
                Built like a screening room, not a conference call.
              </h2>
            </div>
            <div className="lg:col-span-7 space-y-6 text-[#A0A0A0] text-base leading-relaxed max-w-2xl">
              <p>
                Ordinary video calls flatten cinema into tiny tiles and drifting timestamps.
                Craft Screening restores the ritual of a private premiere: one theater, one
                projectionist, and an intimate audience admitted by name.
              </p>
              <p>
                Whether you are sharing a festival screener straight from your workstation or
                re-watching a film classic on YouTube with collaborators across time zones, every
                frame stays synchronized to your playback control.
              </p>
              <div className="grid grid-cols-3 gap-6 pt-6 border-t border-white/[0.08]">
                <div>
                  <p className="font-display text-3xl font-semibold text-white tabular-nums">30</p>
                  <p className="text-xs text-[#A0A0A0] mt-1">Approved seats per room</p>
                </div>
                <div>
                  <p className="font-display text-3xl font-semibold text-white tabular-nums">20 GB+</p>
                  <p className="text-xs text-[#A0A0A0] mt-1">Direct local file streaming</p>
                </div>
                <div>
                  <p className="font-display text-3xl font-semibold text-white tabular-nums">1:1</p>
                  <p className="text-xs text-[#A0A0A0] mt-1">Host-locked playback sync</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Asymmetric Bento Features Section */}
      <section id="features" className="py-24 lg:py-32 border-t border-white/[0.06] bg-[#080808]">
        <div className="max-w-7xl mx-auto px-6">
          <div className="max-w-xl mb-14">
            <p className="text-xs tracking-[0.16em] text-[#D4AF37] uppercase mb-3">Capabilities</p>
            <h2
              className="font-display text-3xl sm:text-5xl font-semibold text-white leading-[1.08]"
              style={{ textWrap: 'balance' }}
            >
              Two projection modes. Complete host control.
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Large card: YouTube Sync */}
            <article className="lg:col-span-7 bg-[#121212] border border-white/[0.08] rounded-lg overflow-hidden flex flex-col">
              <div className="relative h-64 sm:h-72 bg-[#191919] overflow-hidden">
                <img
                  src={YOUTUBE_IMG}
                  alt="Film projector lens casting warm light inside a dark booth"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#121212] via-[#121212]/25 to-transparent" />
              </div>
              <div className="p-7 flex-1 flex flex-col justify-between">
                <div>
                  <p className="text-xs text-[#A0A0A0] mb-2 flex items-center gap-2">
                    <Film className="w-3.5 h-3.5 text-[#E50914]" />
                    Synchronized YouTube IFrame API
                  </p>
                  <h3 className="font-display text-2xl sm:text-3xl font-semibold text-white mb-3">
                    Frame-Aligned YouTube Screenings
                  </h3>
                  <p className="text-sm text-[#A0A0A0] leading-relaxed">
                    Paste any embeddable YouTube URL. When you play, pause, or scrub to a scene,
                    the server broadcasts authoritative timestamps and runs continuous drift
                    correction across every connected viewer.
                  </p>
                </div>
              </div>
            </article>

            {/* Right card: Waiting Room */}
            <article className="lg:col-span-5 bg-[#121212] border border-white/[0.08] rounded-lg overflow-hidden flex flex-col">
              <div className="relative h-64 sm:h-72 bg-[#191919] overflow-hidden">
                <img
                  src={FOYER_IMG}
                  alt="Private cinema lobby with crimson velvet curtain and warm brass sconce"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#121212] via-[#121212]/25 to-transparent" />
              </div>
              <div className="p-7 flex-1">
                <p className="text-xs text-[#A0A0A0] mb-2 flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 text-[#D4AF37]" />
                  Waiting Room &amp; Seat Enforcement
                </p>
                <h3 className="font-display text-2xl sm:text-3xl font-semibold text-white mb-3">
                  Approve Every Guest
                </h3>
                <p className="text-sm text-[#A0A0A0] leading-relaxed">
                  Nobody enters automatically. Guests request entry with their name and optional
                  room password, wait in the foyer, and gain access only when you approve them.
                </p>
              </div>
            </article>

            {/* Bottom full-width split card: Local Media Screening */}
            <article className="lg:col-span-12 bg-[#121212] border border-white/[0.08] rounded-lg overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
              <div className="lg:col-span-6 p-7 sm:p-9 flex flex-col justify-center">
                <p className="text-xs text-[#A0A0A0] mb-2 flex items-center gap-2">
                  <HardDrive className="w-3.5 h-3.5 text-[#E50914]" />
                  Browser File API · WebRTC Signaling · No 20 GB Limit
                </p>
                <h3 className="font-display text-2xl sm:text-4xl font-semibold text-white mb-4">
                  Local Media Screening
                </h3>
                <p className="text-sm text-[#A0A0A0] leading-relaxed mb-6">
                  Select MP4, WebM, MOV, or browser-compatible MKV masters directly from your
                  computer — including feature exports larger than 20 GB. Craft Screening reads
                  files progressively without loading them into RAM or uploading them to cloud
                  storage, then delivers live video over WebRTC with bandwidth monitoring and
                  SFU/TURN readiness.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-[#D0D0D0]">
                  <div className="flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
                    <span>Zero server file upload</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
                    <span>Live upload bitrate telemetry</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
                    <span>Codec compatibility pre-check</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
                    <span>Optional TURN &amp; SFU support</span>
                  </div>
                </div>
              </div>
              <div className="lg:col-span-6 relative min-h-[260px] bg-[#191919]">
                <img
                  src={LOCAL_IMG}
                  alt="Film director reviewing local cut at a dark editing workstation"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-r from-[#121212] via-transparent to-transparent hidden lg:block" />
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section className="py-24 border-t border-white/[0.06] bg-[#0B0B0B]">
        <div className="max-w-7xl mx-auto px-6">
          <div className="max-w-xl mb-14">
            <p className="text-xs tracking-[0.16em] text-[#D4AF37] uppercase mb-3">How It Works</p>
            <h2 className="font-display text-3xl sm:text-5xl font-semibold text-white">
              From cut to curtain in three steps.
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-10">
            <div className="pt-6 border-t border-white/[0.12]">
              <p className="font-mono-tabular text-xs text-[#E50914] mb-3">01.</p>
              <h3 className="font-display text-2xl font-semibold text-white mb-2">
                Set Up the Room
              </h3>
              <p className="text-sm text-[#A0A0A0] leading-relaxed">
                Choose a YouTube video link or select a local video file from your computer. Add a
                title, optional password, and visibility setting.
              </p>
            </div>
            <div className="pt-6 border-t border-white/[0.12]">
              <p className="font-mono-tabular text-xs text-[#E50914] mb-3">02.</p>
              <h3 className="font-display text-2xl font-semibold text-white mb-2">
                Share &amp; Admit Guests
              </h3>
              <p className="text-sm text-[#A0A0A0] leading-relaxed">
                Send your unguessable invitation link. Participants enter their display name and
                wait for your individual approval up to the 30-guest limit.
              </p>
            </div>
            <div className="pt-6 border-t border-white/[0.12]">
              <p className="font-mono-tabular text-xs text-[#E50914] mb-3">03.</p>
              <h3 className="font-display text-2xl font-semibold text-white mb-2">
                Press Play Together
              </h3>
              <p className="text-sm text-[#A0A0A0] leading-relaxed">
                Control playback, pause for discussion, post host announcements, moderate live chat,
                and lock or close the screening room at any time.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Security & Privacy */}
      <section className="py-24 border-t border-white/[0.06] bg-[#080808]">
        <div className="max-w-7xl mx-auto px-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
            <div className="lg:col-span-5">
              <p className="text-xs tracking-[0.16em] text-[#D4AF37] uppercase mb-3">
                Security &amp; Privacy
              </p>
              <h2 className="font-display text-3xl sm:text-5xl font-semibold text-white mb-4">
                Protected from lobby to closing credits.
              </h2>
              <p className="text-sm text-[#A0A0A0] leading-relaxed">
                Every administrative action, participant approval, playback event, and room chat
                channel is authorized server-side using cryptographically signed session tokens.
              </p>
            </div>
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-8">
              <div>
                <Shield className="w-5 h-5 text-[#D4AF37] mb-3" />
                <h3 className="text-base font-semibold text-white mb-1.5">
                  Role-Based Authorization
                </h3>
                <p className="text-sm text-[#A0A0A0] leading-relaxed">
                  Unapproved guests are isolated in individual waiting channels and cannot access
                  stream signaling, video URLs, or chat logs.
                </p>
              </div>
              <div>
                <Lock className="w-5 h-5 text-[#D4AF37] mb-3" />
                <h3 className="text-base font-semibold text-white mb-1.5">
                  Hashed Room Passwords
                </h3>
                <p className="text-sm text-[#A0A0A0] leading-relaxed">
                  Optional room passwords are hashed with salted scrypt and checked with constant-time
                  comparison exclusively on the server.
                </p>
              </div>
              <div>
                <Users className="w-5 h-5 text-[#D4AF37] mb-3" />
                <h3 className="text-base font-semibold text-white mb-1.5">
                  Atomic 30-Seat Enforcement
                </h3>
                <p className="text-sm text-[#A0A0A0] leading-relaxed">
                  Simultaneous approvals cannot exceed the 30-participant ceiling because capacity
                  checks run atomically in the server room coordinator.
                </p>
              </div>
              <div>
                <Film className="w-5 h-5 text-[#D4AF37] mb-3" />
                <h3 className="text-base font-semibold text-white mb-1.5">
                  Unlisted Private Rooms
                </h3>
                <p className="text-sm text-[#A0A0A0] leading-relaxed">
                  Screening rooms use high-entropy random IDs, stay out of public directories, and
                  disconnect all sessions immediately when ended by the host.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Contact Section */}
      <section id="contact" className="py-24 border-t border-white/[0.06] bg-[#0B0B0B]">
        <div className="max-w-7xl mx-auto px-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
            <div className="lg:col-span-5">
              <p className="text-xs tracking-[0.16em] text-[#D4AF37] uppercase mb-3">Contact</p>
              <h2 className="font-display text-3xl sm:text-5xl font-semibold text-white mb-4">
                Hosting a festival slate or private premiere?
              </h2>
              <p className="text-sm text-[#A0A0A0] leading-relaxed">
                Reach out for TURN/SFU deployment guidance, dedicated screening setups, or press
                inquiries.
              </p>
            </div>
            <div className="lg:col-span-7">
              {contactSubmitted ? (
                <div className="bg-[#121212] border border-white/[0.08] rounded-lg p-8">
                  <div className="inline-flex items-center gap-2 text-[#D4AF37] text-sm font-medium mb-2">
                    <Check className="w-4 h-4" />
                    Inquiry received
                  </div>
                  <p className="text-white text-lg font-display font-semibold mb-2">
                    Thank you, {contactName}.
                  </p>
                  <p className="text-sm text-[#A0A0A0] mb-6">
                    Your message has been logged. Our screening support team will respond to{' '}
                    {contactEmail}.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setContactSubmitted(false);
                      setContactName('');
                      setContactEmail('');
                      setContactMessage('');
                    }}
                    className="text-xs font-medium text-white underline underline-offset-4 hover:text-[#D4AF37] cursor-pointer"
                  >
                    Send another message
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={handleContactSubmit}
                  className="bg-[#121212] border border-white/[0.08] rounded-lg p-7 space-y-5"
                  noValidate
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="contact-name" className="block text-xs text-[#A0A0A0] mb-1.5">
                        Name
                      </label>
                      <input
                        id="contact-name"
                        type="text"
                        value={contactName}
                        onChange={(e) => setContactName(e.target.value)}
                        placeholder="Your name"
                        className="w-full px-3.5 py-2.5 text-sm bg-[#191919] border border-white/10 rounded-md text-white placeholder-[#666] focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="contact-email" className="block text-xs text-[#A0A0A0] mb-1.5">
                        Email
                      </label>
                      <input
                        id="contact-email"
                        type="email"
                        value={contactEmail}
                        onChange={(e) => setContactEmail(e.target.value)}
                        placeholder="you@studio.com"
                        className="w-full px-3.5 py-2.5 text-sm bg-[#191919] border border-white/10 rounded-md text-white placeholder-[#666] focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="contact-message" className="block text-xs text-[#A0A0A0] mb-1.5">
                      Message
                    </label>
                    <textarea
                      id="contact-message"
                      rows={4}
                      value={contactMessage}
                      onChange={(e) => setContactMessage(e.target.value)}
                      placeholder="Tell us about your upcoming screening..."
                      className="w-full px-3.5 py-2.5 text-sm bg-[#191919] border border-white/10 rounded-md text-white placeholder-[#666] focus:border-[#D4AF37] focus:outline-none resize-none"
                    />
                  </div>
                  {contactError && <p className="text-xs text-[#E50914]">{contactError}</p>}
                  <button
                    type="submit"
                    className="px-6 py-2.5 text-sm font-semibold bg-[#E50914] hover:bg-[#f40612] text-white rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Send Message
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-white/[0.07] bg-[#080808] py-12">
        <div className="max-w-7xl mx-auto px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div>
            <BrandLogo compact />
            <p className="text-xs text-[#A0A0A0] mt-2">
              © {new Date().getFullYear()} Craft Screening. All rights reserved.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs text-[#A0A0A0]">
            <button
              type="button"
              onClick={() => setLegalModal('privacy')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => setLegalModal('terms')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Terms of Service
            </button>
            <button
              type="button"
              onClick={onHostClick}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Host a Screening
            </button>
            <button
              type="button"
              onClick={onJoinClick}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Join a Room
            </button>
          </div>
        </div>
      </footer>

      {/* Privacy / Terms Modal */}
      {legalModal && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-6"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#121212] border border-white/10 rounded-lg max-w-lg w-full p-7 relative">
            <button
              type="button"
              onClick={() => setLegalModal(null)}
              aria-label="Close modal"
              className="absolute top-5 right-5 text-[#A0A0A0] hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="font-display text-2xl font-semibold text-white mb-4">
              {legalModal === 'privacy' ? 'Privacy Policy' : 'Terms of Service'}
            </h3>
            {legalModal === 'privacy' ? (
              <div className="space-y-3 text-sm text-[#A0A0A0] leading-relaxed">
                <p>
                  Craft Screening collects only the information required to operate private screening
                  rooms: host account identity when signed in, guest display names submitted for
                  waiting room approval, and room chat messages.
                </p>
                <p>
                  Local video files selected for Local Media Screening remain exclusively on the
                  host&apos;s computer and are never uploaded to Craft Screening servers. Private
                  rooms are unlisted and use randomly generated identifiers.
                </p>
                <p>
                  Hosts may terminate a room at any time, immediately disconnecting active sessions
                  and closing further entry.
                </p>
              </div>
            ) : (
              <div className="space-y-3 text-sm text-[#A0A0A0] leading-relaxed">
                <p>
                  You are responsible for ensuring you hold appropriate rights or permission to
                  screen any YouTube video or local media file shared in your screening room.
                </p>
                <p>
                  Craft Screening respects YouTube&apos;s embedded player policies and does not
                  bypass advertisements, region restrictions, or playback controls.
                </p>
                <p>
                  Each room supports a maximum of 30 approved participants excluding the host.
                  Abuse, spam, or unauthorized access attempts may result in session removal.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
