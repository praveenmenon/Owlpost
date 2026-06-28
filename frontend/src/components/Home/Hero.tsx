import React from 'react';
import { trackHomeCTAClick } from '../../analytics';

const handleScrollTo = (id: string) => {
  const element = document.getElementById(id);
  if (element) {
    element.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
};

export const Hero: React.FC = () => {
  return (
    <section className="pt-32 pb-24 px-8 text-center" style={{ paddingTop: '160px' }}>
      <div className="mx-auto max-w-[1200px]">
        <div
          className="inline-flex items-center gap-2 bg-[rgba(34,167,242,0.1)] border border-[rgba(34,167,242,0.2)] px-panel py-row rounded-full text-[0.85rem] mb-8"
          style={{ color: '#22A7F2' }}
        >
          <span className="w-2 h-2 bg-[#22c55e] rounded-full animate-pulse" />
          v0.1.54 — Runs locally. Your workspace data stays on your device.
        </div>

        <h1
          className="text-[4rem] font-extrabold leading-[1.1] mb-6 tracking-[-0.03em] max-w-[900px] mx-auto"
          style={{ fontSize: 'clamp(2.25rem, 5vw, 4rem)' }}
        >
          The{' '}
          <span
            className="bg-gradient-to-r from-[#22A7F2] to-[#0d7377] bg-clip-text text-transparent"
            style={{
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            Protobuf API Client
          </span>
          <br />
          That Just Works
        </h1>

        <p className="text-[1.35rem] text-[#a1a1aa] mb-5 max-w-[700px] mx-auto leading-relaxed" style={{ fontSize: 'clamp(1.1rem, 2vw, 1.35rem)' }}>
          Download the desktop app, load a .proto, and call your gRPC services locally — no sign-in required to get started.
        </p>

        <p className="text-base text-[#71717a] mb-12">
          Built for developers who want <strong style={{ color: '#22A7F2' }}>simplicity over complexity</strong>
        </p>

        <div className="flex justify-center gap-4 mb-16 flex-wrap">
          <button
            onClick={(e) => {
              e.preventDefault();
              trackHomeCTAClick('scroll_to_download', 'hero');
              handleScrollTo('download');
            }}
            className="bg-[#22A7F2] text-white px-7 py-3.5 rounded-[10px] font-semibold text-[0.95rem] inline-flex items-center justify-center gap-2 transition-all hover:bg-[#1a8ed4]"
            style={{
              boxShadow: '0 0 40px rgba(34, 167, 242, 0.3)',
            }}
          >
            Download for Free
            <span>↓</span>
          </button>
          <button
            onClick={(e) => {
              e.preventDefault();
              trackHomeCTAClick('scroll_to_download', 'hero_features');
              handleScrollTo('features');
            }}
            className="bg-[#161618] text-fg px-7 py-3.5 rounded-[10px] font-semibold text-[0.95rem] inline-flex items-center justify-center gap-2 border border-[#27272a] transition-all hover:bg-[#1c1c1f] hover:border-[#3f3f46]"
          >
            See Features
            <span>→</span>
          </button>
        </div>

        <div className="flex justify-center gap-6 mb-20 flex-wrap">
          <div className="flex items-center gap-2 text-[#71717a] text-[0.9rem]">
            <img
              src="/assets/owlpost_logo/mac/mac_brand.svg"
              alt="macOS"
              className="h-5 w-5"
            />
            macOS
          </div>
          <div className="flex items-center gap-2 text-[#71717a] text-[0.9rem]">
            <img
              src="/assets/owlpost_logo/win/windows_brand.svg"
              alt="Windows"
              className="h-5 w-5"
            />
            Windows
          </div>
          <div className="flex items-center gap-2 text-[#71717a] text-[0.9rem]">
            <img
              src="/assets/owlpost_logo/linux/linux_brand.svg"
              alt="Linux"
              className="h-5 w-5"
            />
            Linux
          </div>
        </div>

        <div className="relative">
          {/* Background glow effect */}
          <div
            className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 pointer-events-none"
            style={{
              width: '120%',
              height: '120%',
              background: 'radial-gradient(ellipse at center, rgba(34, 167, 242, 0.15) 0%, rgba(13, 115, 119, 0.08) 40%, transparent 70%)',
              zIndex: -1,
            }}
          />
          
          {/* Screenshot container */}
          <div
            className="max-w-[1200px] mx-auto rounded-2xl overflow-hidden transition-all duration-300 hover:scale-[1.02]"
            style={{
              border: '1px solid rgba(255, 255, 255, 0.1)',
              boxShadow: `
                0 0 0 1px rgba(255, 255, 255, 0.1),
                0 25px 50px -12px rgba(0, 0, 0, 0.5),
                0 0 80px rgba(34, 167, 242, 0.15),
                0 0 40px rgba(34, 167, 242, 0.1)
              `,
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.boxShadow = `
                0 0 0 1px rgba(255, 255, 255, 0.15),
                0 30px 60px -15px rgba(0, 0, 0, 0.6),
                0 0 100px rgba(34, 167, 242, 0.2),
                0 0 50px rgba(34, 167, 242, 0.15)
              `;
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.boxShadow = `
                0 0 0 1px rgba(255, 255, 255, 0.1),
                0 25px 50px -12px rgba(0, 0, 0, 0.5),
                0 0 80px rgba(34, 167, 242, 0.15),
                0 0 40px rgba(34, 167, 242, 0.1)
              `;
            }}
          >
            <img
              src="/assets/app-hero-dark.png"
              alt="Owlpost - Visual Protobuf Editor"
              className="w-full block"
            />
          </div>
        </div>
      </div>
    </section>
  );
};
