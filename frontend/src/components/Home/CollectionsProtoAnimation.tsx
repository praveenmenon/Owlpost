import React, { useEffect } from 'react';
import './animations/homeAnimations.css';
import './homeAtmosphere.css';
import { collectionsProtoAnimationMarkup } from './animations/collectionsProtoAnimationMarkup';
import { initCollectionsProtoAnimation } from './animations/initCollectionsProtoAnimation';

/** Animated collections → proto → gRPC discovery demo (right column of grpc-sidebar section). */
export const CollectionsProtoAnimation: React.FC = () => {
  useEffect(() => {
    const cleanup = initCollectionsProtoAnimation();
    return cleanup;
  }, []);

  return (
    <div
      className="op-anim-scope"
      dangerouslySetInnerHTML={{ __html: collectionsProtoAnimationMarkup }}
    />
  );
};
