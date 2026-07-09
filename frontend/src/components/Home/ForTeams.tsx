import React from 'react';
import { Link } from 'react-router-dom';
import { trackMarketingCTAClick } from '../../analytics';
import { homeMarketing } from './homeMarketing';
import { homeSectionClass } from './homeSection';

const trustBullets: string[] = [
  'Local-first guest mode with no company account required',
  'Secrets kept in a local encrypted vault',
  'Signed desktop builds for macOS and Windows',
  'GDPR/CCPA-oriented privacy posture',
  'Analytics opt-out',
  'Cloud sync is optional, not the default',
];

export const ForTeams: React.FC = () => {
  return (
    <section
      id="for-teams"
      className={`px-8 py-24 ${homeSectionClass('center', { noRule: true })}`}
    >
      <div className="mx-auto max-w-[1200px]">
        <h2 className="mb-0" style={{ maxWidth: '24ch' }}>
          Engineers can adopt today. Organizations, let's talk.
        </h2>

        <div className="mkt-teams-card mt-6 grid grid-cols-1 gap-10 rounded-xl border p-8 md:grid-cols-[1.1fr_1fr] md:p-12">
          <ul className="list-none space-y-3 p-0">
            {trustBullets.map((bullet) => (
              <li key={bullet} className="relative pl-6 text-[0.9375rem] leading-relaxed" style={{ color: homeMarketing.muted }}>
                <span
                  aria-hidden
                  className="absolute left-0 top-[9px] h-1.5 w-1.5 rounded-full"
                  style={{ background: homeMarketing.accent }}
                />
                {bullet}
              </li>
            ))}
          </ul>

          <div>
            <p className="text-[1.0625rem] leading-relaxed" style={{ color: homeMarketing.muted }}>
              Owlpost works for individual engineers and small teams out of the box. No API traffic
              and no .proto files leave your machine. There's no enterprise plan, shared workspace,
              or org admin console yet.
            </p>
            <p className="mt-4 text-[1.0625rem] leading-relaxed" style={{ color: homeMarketing.muted }}>
              If your company is exploring Owlpost for security review, procurement, or an enterprise
              workflow, reach out and we'll figure out what makes sense together.
            </p>
            <p className="mt-6">
              <Link
                to="/contact"
                onClick={() => trackMarketingCTAClick('enterprise_inquiry', 'for_teams', '/contact')}
                className="mkt-band-ghost inline-flex items-center justify-center rounded-[10px] border px-6 py-3 text-[0.95rem] font-semibold no-underline transition-colors hover:no-underline"
              >
                Enterprise inquiry →
              </Link>
            </p>
            <p className="mt-3 text-[0.8125rem]" style={{ color: homeMarketing.faint }}>
              We read every message. No sales deck, no auto-reply.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};
