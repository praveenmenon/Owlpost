import React from 'react';

const useCases = [
  {
    icon: '🔧',
    title: 'Backend Developers',
    description: 'Test gRPC services without writing client code',
  },
  {
    icon: '🏗️',
    title: 'Microservices Teams',
    description: 'Debug service-to-service communication',
  },
  {
    icon: '🧪',
    title: 'QA Engineers',
    description: 'Validate API contracts and responses',
  },
  {
    icon: '📱',
    title: 'Mobile Developers',
    description: 'Test protobuf APIs before integration',
  },
];

export const UseCases: React.FC = () => {
  return (
    <section className="py-24 px-8">
      <div className="mx-auto max-w-[1200px]">
        <div className="text-center mb-16">
          <div
            className="text-[0.85rem] font-semibold mb-4 uppercase tracking-[1.5px]"
            style={{ color: '#22A7F2' }}
          >
            Perfect For
          </div>
          <h2
            className="text-[2.75rem] font-extrabold tracking-[-0.02em]"
            style={{ fontSize: 'clamp(2rem, 5vw, 2.75rem)' }}
          >
            Who Uses DataHopper?
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 mt-16">
          {useCases.map((useCase, index) => (
            <div
              key={index}
              className="text-center p-7 rounded-2xl transition-all hover:border-[#3f3f46]"
              style={{
                background: '#161618',
                border: '1px solid #27272a',
              }}
            >
              <div className="text-[2rem] mb-4">{useCase.icon}</div>
              <h4 className="text-base font-semibold mb-2">{useCase.title}</h4>
              <p className="text-[#71717a] text-[0.85rem]">{useCase.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
