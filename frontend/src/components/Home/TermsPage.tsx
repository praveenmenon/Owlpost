import React, { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { scrollToPageTop } from '../../lib/scrollRestoration';
import { SEO } from '../SEO';
import { CannyPageLayout } from './CannyPageLayout';

export const TermsPage: React.FC = () => {
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    scrollToPageTop();
  }, []);

  return (
    <CannyPageLayout mainRef={mainRef} headerDataAttr={{ 'data-terms-header': '1' }}>
      <SEO
        title="Terms & Conditions - Owlpost"
        description="Terms and conditions for using Owlpost, the desktop Protobuf/gRPC API client."
        path="/terms"
      />
      <h1 className="mkt-page-title mb-3">📜 Terms & Conditions (a.k.a. "The Rules of the Road")</h1>
      <p className="text-base md:text-lg text-muted mb-8">Welcome to Owlpost. By using our app, you agree to these terms. Nothing scary—just the basics to keep things smooth.</p>

      <div className="text-xs text-muted mb-10">Last updated: {new Date().toLocaleDateString()}</div>

      <section className="mb-8">
        <h2 className="text-2xl font-semibold mb-3">🚀 Use of Service</h2>
        <div className="space-y-2 text-base">
          <p>Owlpost is a tool for managing proto files, requests, and collections.</p>
          <p>Don't misuse it. That means no hacking, no spamming, no pretending you're someone else.</p>
          <p>Play nice. If you abuse the service, we may have to suspend or terminate your account (but we'd rather not).</p>
        </div>
      </section>

      <section className="mb-8">
        <h2 className="text-2xl font-semibold mb-3">👤 Your Account</h2>
        <div className="space-y-2 text-base">
          <p>You're responsible for your account credentials. Don't share your password.</p>
          <p>We use Auth0 for login, so your security is backed by industry standards.</p>
          <p>Everything you create—collections, protos, environments—is tied to your account.</p>
        </div>
      </section>

      <section className="mb-8">
        <h2 className="text-2xl font-semibold mb-3">📦 Your Content</h2>
        <div className="space-y-2 text-base">
          <p>You own your data. Period.</p>
          <p>We don't claim rights to your proto files, requests, or collections.</p>
          <p>By using the app, you give us permission to store/process your data only to make the app function (syncing, collaboration in the future, etc.).</p>
        </div>
      </section>

      <section className="mb-8">
        <h2 className="text-2xl font-semibold mb-3">🛡️ Data & Privacy</h2>
        <div className="space-y-2 text-base">
          <p>We respect your privacy. Check out our <Link className="text-accent hover:underline" to="/privacy">Privacy Policy</Link> (spoiler: we don't sell your data).</p>
          <p>Some third‑party services (like Auth0) help us run things, but they don't get your data for ads.</p>
        </div>
      </section>

      <section className="mb-8" id="contact-form">
        <h2 className="text-2xl font-semibold mb-3">📨 Contact Form & Communications</h2>
        <div className="space-y-2 text-base">
          <p>
            If you submit our{' '}
            <Link to="/contact" className="text-accent hover:underline">Contact</Link> form, you agree that we may use
            the information you provide (such as your name, email, company, country, and message) to respond to your
            inquiry and follow up with you about your request.
          </p>
          <p>
            Submitting the form also means you agree to our{' '}
            <Link to="/privacy#contact-form" className="text-accent hover:underline">Privacy Policy</Link>, including how
            we process and retain contact form data and share it with service providers that help us deliver messages
            (such as Web3Forms).
          </p>
          <p>
            Please do not submit sensitive personal information through the contact form unless necessary. Do not include
            passwords, payment card numbers, or confidential API secrets in your message.
          </p>
          <p>
            You can exercise privacy rights related to contact form data as described in our Privacy Policy, including
            requesting access or deletion where applicable.
          </p>
        </div>
      </section>

      <section className="mb-8">
        <h2 className="text-2xl font-semibold mb-3">⚖️ Liability (a.k.a. "Don't blame us if…") </h2>
        <div className="space-y-2 text-base">
          <p>Owlpost is provided "as is."</p>
          <p>We do our best to keep it reliable and secure, but we can't guarantee 100% uptime (servers get cranky sometimes).</p>
          <p>We're not liable for data loss, downtime, or damages that might come from using the app. Always back up your important stuff.</p>
        </div>
      </section>

      <section className="mb-8">
        <h2 className="text-2xl font-semibold mb-3">🛑 Termination</h2>
        <div className="space-y-2 text-base">
          <p>You can delete your account data at any time.</p>
          <p>We can suspend or terminate accounts that violate these terms or abuse the service.</p>
        </div>
      </section>

      <section className="mb-8">
        <h2 className="text-2xl font-semibold mb-3">🔄 Changes</h2>
        <div className="space-y-2 text-base">
          <p>We may update these Terms occasionally. If we do, we'll post the new version here and update the "Last updated" date.</p>
          <p>Keep an eye on it—continued use means you accept the updated terms.</p>
        </div>
      </section>

      <section className="mb-8">
        <h2 className="text-2xl font-semibold mb-3">📬 Contact</h2>
        <p className="text-base">
          Questions or general inquiries? Visit our{' '}
          <Link to="/contact" className="text-accent hover:underline">Contact</Link> page.
          To report bugs or request features, use{' '}
          <Link to="/support" className="text-accent hover:underline">Support</Link>.
        </p>
      </section>
    </CannyPageLayout>
  );
};
