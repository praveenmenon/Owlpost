import React from 'react';
import { homeMarketing } from './homeMarketing';
import { homeSectionClass } from './homeSection';

const guestFeatures: React.ReactNode[] = [
  'Register and organize .proto files. Imports auto-resolve, no protoc.',
  <>
    Send HTTP requests and all four gRPC modes:{' '}
    <span style={{ color: homeMarketing.modeUnary, fontWeight: 600 }}>unary</span>,{' '}
    <span style={{ color: homeMarketing.modeServer, fontWeight: 600 }}>server</span>,{' '}
    <span style={{ color: homeMarketing.modeClient, fontWeight: 600 }}>client</span>,{' '}
    <span style={{ color: homeMarketing.modeBidi, fontWeight: 600 }}>bidirectional</span>
  </>,
  'Collections, requests, and environments saved to local disk',
  'Light, dark, and warm themes with Sky Sand and Sky Ember built in',
  'MCP, so AI agents can run your saved requests',
];

const cloudFeatures: string[] = [
  'Cloud sync',
  'Secret environment values in a local encrypted vault',
  'Last-response cache',
];

const Bullet: React.FC<{ children: React.ReactNode; first?: boolean }> = ({ children, first }) => (
  <li
    className="relative py-2.5 pl-6 text-[0.9375rem] leading-relaxed"
    style={{
      color: homeMarketing.muted,
      borderTop: first ? 'none' : `1px solid ${homeMarketing.border}`,
    }}
  >
    <span
      aria-hidden
      className="absolute left-0 top-[18px] h-1.5 w-1.5 rounded-full"
      style={{ background: homeMarketing.accent }}
    />
    {children}
  </li>
);

export const LocalVsCloud: React.FC = () => {
  return (
    <section
      id="local-vs-cloud"
      className={`px-8 py-24 ${homeSectionClass('right')}`}
    >
      <div className="mx-auto max-w-[1200px]">
        <h2 className="mb-0" style={{ maxWidth: '20ch' }}>
          Manage protos and send requests, all on your machine.
        </h2>
        <p className="mt-5 text-[1.0625rem] leading-relaxed" style={{ color: homeMarketing.muted, maxWidth: '52ch' }}>
          Guest mode is the whole client, not a trial. Everything runs locally from the first launch.
          Signing in only adds the cloud pieces.
        </p>

        <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2">
          {/* Guest card — featured */}
          <div
            className="rounded-xl border p-8"
            style={{
              background: homeMarketing.appPanel,
              borderColor: homeMarketing.accent,
              boxShadow: `0 0 0 1px ${homeMarketing.accent}, 0 24px 60px -30px rgba(0,0,0,.7)`,
            }}
          >
            <span
              className="inline-flex items-center rounded-full px-3 py-1 text-[0.75rem] font-semibold"
              style={{ background: homeMarketing.accentSoft, color: homeMarketing.accent }}
            >
              Guest mode · default
            </span>
            <h3 className="mt-4 text-[1.25rem] font-semibold">The full client, right on your disk</h3>
            <ul className="mt-5 list-none p-0">
              {guestFeatures.map((feature, i) => (
                <Bullet key={i} first={i === 0}>
                  {feature}
                </Bullet>
              ))}
            </ul>
          </div>

          {/* Signed-in card — de-emphasized */}
          <div
            className="rounded-xl border p-8"
            style={{ background: homeMarketing.appPanel, borderColor: homeMarketing.border }}
          >
            <span
              className="inline-flex items-center rounded-full border px-3 py-1 text-[0.75rem] font-semibold"
              style={{ color: homeMarketing.muted, borderColor: homeMarketing.border }}
            >
              Signed in · optional
            </span>
            <h3 className="mt-4 text-[1.25rem] font-semibold">Signing in adds</h3>
            <ul className="mt-5 list-none p-0">
              {cloudFeatures.map((feature, i) => (
                <Bullet key={i} first={i === 0}>
                  {feature}
                </Bullet>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
};
