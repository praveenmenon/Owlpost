import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';

export const TermsPage: React.FC = () => {
  useEffect(() => {
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch { window.scrollTo(0, 0); }
  }, []);

  return (
    <div className="min-h-screen bg-bg text-fg">
      <header className="border-b border-border bg-bg">
        <div className="mx-auto max-w-7xl px-6 py-4 flex items-center justify-between">
          <Link to="/home" aria-label="Owlpost" className="flex items-center">
            <img
              src="/assets/datahopper_logo/owlpost_logo_256x256.png"
              srcSet={[
                '/assets/datahopper_logo/owlpost_logo_128x128.png 128w',
                '/assets/datahopper_logo/owlpost_logo_256x256.png 256w',
                '/assets/datahopper_logo/owlpost_logo_512x512.png 512w',
                '/assets/datahopper_logo/owlpost_logo_1024x1024.png 1024w',
              ].join(', ')}
              sizes="40px"
              alt=""
              className="h-10 w-10"
            />
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-12">
        <h1 className="text-3xl md:text-5xl font-bold mb-3">📜 Terms & Conditions (a.k.a. "The Rules of the Road")</h1>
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
            <p>You can delete your account anytime.</p>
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
          <p className="text-base">Questions? Concerns? Want to say hi? Email us at: <a href="mailto:support@owlpost.dev" className="text-accent hover:underline">support@owlpost.dev</a></p>
        </section>
      </main>

      <footer className="border-t border-border bg-bg">
        <div className="mx-auto max-w-7xl px-6 py-6 text-xs text-muted">Terms • Owlpost</div>
      </footer>
    </div>
  );
};