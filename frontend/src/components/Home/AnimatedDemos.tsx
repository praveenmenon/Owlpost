import React, { useEffect, useRef } from 'react';
import './animations/homeAnimations.css';
import './homeAtmosphere.css';
import { homeAnimationsMarkup } from './animations/homeAnimationsMarkup';
import { initHomeAnimations } from './animations/homeAnimationsRuntime';

/**
 * The three remaining animated product demos from the redesign mockup (schema-aware
 * body editor, gRPC modes, and the MCP agent bridge). The collections/proto discovery
 * animation lives in GrpcSidebarSection via CollectionsProtoAnimation.
 */
export const AnimatedDemos: React.FC = () => {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const cleanup = initHomeAnimations();
    return cleanup;
  }, []);

  return (
    <div
      ref={containerRef}
      className="op-anim-scope"
      dangerouslySetInnerHTML={{ __html: homeAnimationsMarkup }}
    />
  );
};
