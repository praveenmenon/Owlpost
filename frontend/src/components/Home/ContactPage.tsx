import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { SEO } from '../SEO';
import { Header } from './Header';
import { Footer } from './Footer';
import { ContactForm } from './ContactForm';
import { homeMarketing } from './homeMarketing';
import './homeMarketingTheme.css';

export const ContactPage: React.FC = () => {
  useEffect(() => {
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      window.scrollTo(0, 0);
    }
  }, []);

  return (
    <div className="home-page flex min-h-dvh flex-col">
      <SEO
        title="Contact Us - Owlpost"
        description="Get in touch with the Owlpost team for enterprise inquiries, partnerships, support, or general questions."
        path="/contact"
      />
      <Header />
      <main className="flex flex-1 flex-col pt-[80px] pb-3">
        <div className="mx-auto w-full max-w-[1200px] px-8 py-2">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(200px,260px)_minmax(0,1fr)] md:items-start md:gap-5">
            <div className="max-w-md md:max-w-none">
              <h1 className="mkt-page-title mkt-contact-page-title mb-0">Get in touch</h1>
              <p className="mt-2 text-[0.9375rem] leading-snug" style={{ color: homeMarketing.muted }}>
                Questions about enterprise adoption, partnerships, or anything else? Send us a message and we&apos;ll
                respond as soon as we can. For bugs or feature requests, visit{' '}
                <Link to="/support" className="text-accent hover:underline">
                  Support
                </Link>
                .
              </p>
            </div>

            <ContactForm />
          </div>
        </div>
      </main>
      <Footer compact />
    </div>
  );
};
