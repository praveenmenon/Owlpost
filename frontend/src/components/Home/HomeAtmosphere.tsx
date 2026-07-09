import React from 'react';
import './homeAtmosphere.css';

/** Fixed ambient layer: multi-color mesh + soft orbs on all marketing pages. */
export const HomeAtmosphere: React.FC = () => (
  <div className="home-atmosphere" aria-hidden>
    <div className="home-atmosphere__mesh" />
    <div className="home-atmosphere__grid" />
    <div className="home-atmosphere__orb home-atmosphere__orb--hero" />
    <div className="home-atmosphere__orb home-atmosphere__orb--mid" />
    <div className="home-atmosphere__orb home-atmosphere__orb--low" />
    <div className="home-atmosphere__orb home-atmosphere__orb--accent" />
  </div>
);
