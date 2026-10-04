import React from 'react';
import { trackMarketingCTAClick } from '../../analytics';
import { homeMarketing } from './homeMarketing';
import { homeSectionClass } from './homeSection';
import { scrollToMarketingSection } from './marketingNav';

const osBadges: { label: string; mask: string; color: string }[] = [
  { label: 'macOS', mask: '/assets/owlpost_logo/mac/mac_brand.svg', color: homeMarketing.osMac },
  { label: 'Windows', mask: '/assets/owlpost_logo/win/windows_brand.svg', color: homeMarketing.osWin },
  { label: 'Linux', mask: '/assets/owlpost_logo/linux/linux_brand.svg', color: homeMarketing.osLinux },
];

export const Hero: React.FC = () => {
  return (
    <section
      className={`px-8 pb-20 ${homeSectionClass('hero', { noRule: true })}`}
      style={{ paddingTop: '150px' }}
    >
      <div className="mx-auto grid max-w-[1200px] grid-cols-1 items-center gap-14 md:grid-cols-[1fr_1.15fr]">
        <div>
          <h1 className="mkt-hero-title">
            <span className="mkt-hero-title-line">Desktop API client for</span>
            <span className="mkt-hero-title-line mkt-hero-title-accent">protobuf &amp; gRPC</span>
          </h1>

          <p
            className="mt-6 leading-relaxed"
            style={{ color: homeMarketing.muted, fontSize: 'clamp(1.05rem, 2vw, 1.2rem)', maxWidth: '42ch' }}
          >
            Decode and test locally from the first launch. Everything stays on your machine. Sign in
            when you want cloud sync.
          </p>

          <div className="mt-9 flex flex-wrap items-center gap-3">
            <button
              onClick={() => {
                trackMarketingCTAClick('scroll_to_download', 'hero');
                scrollToMarketingSection('download');
              }}
              className="mkt-btn-primary inline-flex items-center justify-center rounded-[10px] px-7 py-3.5 text-[0.95rem] font-semibold transition-colors"
            >
              Download free
            </button>
            <button
              onClick={() => {
                trackMarketingCTAClick('how_it_works', 'hero');
                scrollToMarketingSection('local-vs-cloud');
              }}
              className="mkt-btn-ghost inline-flex items-center justify-center rounded-[10px] px-7 py-3.5 text-[0.95rem] font-semibold transition-colors"
            >
              How it works
            </button>
          </div>

          <ul className="mt-8 flex flex-wrap items-center gap-x-8 gap-y-3">
            {osBadges.map((badge) => (
              <li key={badge.label} className="flex items-center gap-2.5 text-[0.9rem] font-medium" style={{ color: homeMarketing.muted }}>
                <span
                  aria-hidden
                  className="inline-block h-5 w-5 flex-none"
                  style={{
                    backgroundColor: badge.color,
                    WebkitMask: `url("${badge.mask}") center/contain no-repeat`,
                    mask: `url("${badge.mask}") center/contain no-repeat`,
                  }}
                />
                {badge.label}
              </li>
            ))}
          </ul>
        </div>

        <figure className="op-hero-shot m-0">
          <div className="op-hero-deck">
            <div className="op-hero-frame op-hero-frame--a">
              <img
                src="/assets/app-hero-light.png"
                alt="Owlpost desktop app in light theme: collections sidebar, a protobuf-configured request, the schema-aware body editor, and a variables preview panel."
                loading="eager"
              />
            </div>
            <div className="op-hero-frame op-hero-frame--b">
              <img
                src="/assets/app-hero-dark.png"
                alt="Owlpost desktop app in dark theme: collections sidebar, a protobuf-configured request, the schema-aware body editor, and a variables preview panel."
                loading="eager"
              />
            </div>
          </div>
        </figure>
      </div>
    </section>
  );
};
