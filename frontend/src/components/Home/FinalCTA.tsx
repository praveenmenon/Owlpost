import React from 'react';
import { trackHomeCTAClick } from '../../analytics';

const handleScrollTo = (id: string) => {
  const element = document.getElementById(id);
  if (element) {
    element.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
};

export const FinalCTA: React.FC = () => {
  return (
    <section className="py-32 px-8 text-center relative">
      <div
        className="absolute top-0 left-1/2 transform -translate-x-1/2 w-full max-w-[800px] h-[400px] pointer-events-none"
        style={{
          background: 'radial-gradient(ellipse at center, rgba(34, 167, 242, 0.12), transparent 70%)',
        }}
      />
      <div className="mx-auto max-w-[700px] relative">
        <h2 className="text-[3rem] font-extrabold mb-5 tracking-[-0.02em]" style={{ fontSize: 'clamp(2rem, 5vw, 3rem)' }}>
          Ready to Simplify Protobuf Testing?
        </h2>
        <p className="text-[#a1a1aa] text-[1.2rem] mb-10">
          Download DataHopper and start testing your APIs in under 2 minutes. Free forever for individuals.
        </p>
        <button
          onClick={(e) => {
            e.preventDefault();
            trackHomeCTAClick('scroll_to_download', 'final_cta');
            handleScrollTo('download');
          }}
          className="bg-[#22A7F2] text-white px-12 py-5 rounded-xl font-semibold text-[1.15rem] inline-flex items-center gap-2.5 transition-all hover:bg-[#1a8ed4] hover:-translate-y-0.5"
          style={{
            boxShadow: '0 0 40px rgba(34, 167, 242, 0.3)',
          }}
        >
          <span>↓</span>
          Download for Free
        </button>
        <p className="mt-6 text-[#71717a] text-[0.9rem]">
          No account required. No credit card. Just download and go.
        </p>
      </div>
    </section>
  );
};
