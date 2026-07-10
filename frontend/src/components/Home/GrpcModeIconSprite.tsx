import React from 'react';
import { grpcModeIconSpriteMarkup } from './animations/grpcModeIconSprite';

/** Single SVG sprite for gRPC mode icons used by home page animations. */
export const GrpcModeIconSprite: React.FC = () => (
  <div
    className="home-grpc-icon-sprite"
    aria-hidden
    dangerouslySetInnerHTML={{ __html: grpcModeIconSpriteMarkup }}
  />
);
