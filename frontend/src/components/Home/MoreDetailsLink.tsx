import React from 'react';
import { Link } from 'react-router-dom';
import { trackMarketingCTAClick } from '../../analytics';
import { homeMarketing } from './homeMarketing';

export const MoreDetailsLink: React.FC = () => (
  <Link
    to="/features"
    onClick={() => trackMarketingCTAClick('more_details', 'home_features_section', '/features')}
    className="mt-5 inline-flex items-center gap-1 text-[0.95rem] font-medium no-underline transition-opacity hover:opacity-80"
    style={{ color: homeMarketing.accent }}
  >
    More details →
  </Link>
);
