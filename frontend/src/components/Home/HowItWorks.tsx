import React from 'react';

const steps = [
  {
    number: 1,
    title: 'Register Your Protos',
    description: 'Upload your .proto files to the registry. DataHopper compiles and validates them automatically.',
  },
  {
    number: 2,
    title: 'Build Your Request',
    description: 'Select a message type and fill in fields visually. The editor knows your schema and guides you.',
  },
  {
    number: 3,
    title: 'Send & Inspect',
    description: 'Hit send and see your decoded response instantly. Search, copy, and analyze with ease.',
  },
];

export const HowItWorks: React.FC = () => {
  return (
    <section
      id="how-it-works"
      className="py-24 px-8"
      style={{
        background: '#111113',
        borderTop: '1px solid #27272a',
      }}
    >
      <div className="mx-auto max-w-[1000px]">
        <div className="text-center mb-16">
          <div
            className="text-[0.85rem] font-semibold mb-4 uppercase tracking-[1.5px]"
            style={{ color: '#22A7F2' }}
          >
            How It Works
          </div>
          <h2
            className="text-[2.75rem] font-extrabold mb-4 tracking-[-0.02em]"
            style={{ fontSize: 'clamp(2rem, 5vw, 2.75rem)' }}
          >
            From Zero to Testing in 3 Steps
          </h2>
          <p className="text-[1.15rem] text-[#a1a1aa] max-w-[600px] mx-auto">
            No complex setup. No plugins. Just download and start testing.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-12 mt-16">
          {steps.map((step, index) => (
            <div key={index} className="text-center relative">
              {index < steps.length - 1 && (
                <div
                  className="hidden md:block absolute right-[-48px] top-[40px] text-[1.5rem]"
                  style={{ color: '#71717a' }}
                >
                  →
                </div>
              )}
              <div
                className="w-14 h-14 mx-auto mb-5 rounded-full flex items-center justify-center text-[1.25rem] font-bold text-white"
                style={{ background: '#22A7F2' }}
              >
                {step.number}
              </div>
              <h3 className="text-[1.15rem] font-bold mb-2.5">{step.title}</h3>
              <p className="text-[#a1a1aa] text-[0.95rem]">{step.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
