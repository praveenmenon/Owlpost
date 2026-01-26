import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';

export const PrivacyPage: React.FC = () => {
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
        <h1 className="text-3xl md:text-5xl font-bold mb-3">Privacy</h1>
        <p className="text-base md:text-lg text-muted mb-8">Owlpost only collects what's needed to make the app work. We don't sell your data. Ever. We're too busy writing code. Auth0 handles login; we handle keeping your collections and protos safe and synced.</p>

        <div className="text-xs text-muted mb-8">Last updated: {new Date().toLocaleDateString()}</div>

        {/* Summary intentionally concise; details below */}

        <section className="mb-8">
          <h3 className="text-lg font-semibold mb-2">🗂 What we collect</h3>
          <ul className="list-disc pl-5 space-y-2 text-sm">
            <li>Auth0 basics: your name, email, and profile pic (if you're feeling photogenic).</li>
            <li>Your creations: collections, requests, protobuf files, environments, and variables (a.k.a. the stuff you actually care about).</li>
            <li>Basic logs: errors and performance metrics so we know when the app breaks. We don't log your secrets or request bodies.</li>
          </ul>
        </section>

        <section className="mb-8">
          <h3 className="text-lg font-semibold mb-2">🤔 Why we collect it</h3>
          <ul className="list-disc pl-5 space-y-2 text-sm">
            <li>To sign you in and keep you signed in without making you type your password every 5 minutes.</li>
            <li>To save your work across sessions, devices, and those late‑night coding binges.</li>
            <li>To make Owlpost reliable, fast, and secure (and fix it when it's not).</li>
          </ul>
        </section>

        <section className="mb-8">
          <h3 className="text-lg font-semibold mb-2">⚡ How we use it</h3>
          <ul className="list-disc pl-5 space-y-2 text-sm">
            <li>Strictly for making the app function.</li>
            <li>We don't share or sell your data. No creepy ads, no spammy partners.</li>
            <li>We use trusted third‑party helpers (like Auth0) only for login.</li>
          </ul>
        </section>

        <section className="mb-8">
          <h3 className="text-lg font-semibold mb-2">🔐 Storage & Security</h3>
          <ul className="list-disc pl-5 space-y-2 text-sm">
            <li>Login is powered by Auth0. Your session lives in a secure cookie.</li>
            <li>Your app data lives in our database, guarded with encryption and access controls.</li>
            <li>We follow least‑privilege practices (translation: only what's necessary, nothing more).</li>
          </ul>
        </section>

        <section className="mb-8">
          <h3 className="text-lg font-semibold mb-2">🎛 Your choices</h3>
          <ul className="list-disc pl-5 space-y-2 text-sm">
            <li><strong>Logout</strong>: hit the Profile menu any time.</li>
            <li><strong>Delete stuff</strong>: remove collections, protos, or environments from the app—poof, gone.</li>
            <li><strong>Delete account</strong>: email us at <a className="text-accent hover:underline" href="mailto:privacy@owlpost.dev">privacy@owlpost.dev</a> and we'll wipe your account + data.</li>
          </ul>
        </section>

        <section className="mb-8">
          <h3 className="text-lg font-semibold mb-2">🍪 Cookies (the boring kind)</h3>
          <p className="text-sm">We only use essential cookies to keep you logged in. No tracking cookies. No targeted ads. Just cookies that keep the lights on.</p>
        </section>

        <section className="mb-8">
          <h3 className="text-lg font-semibold mb-2">🗓 Data retention</h3>
          <p className="text-sm">We keep your data while your account is active. Delete your account and we'll clear it from active systems. (Backups stick around briefly until they expire—like leftovers in the fridge.)</p>
        </section>

        <section className="mb-8">
          <h3 className="text-lg font-semibold mb-2">🔄 Changes</h3>
          <p className="text-sm">If we ever update this policy, we'll update this page and change the "Last updated" date. No sneaky surprises.</p>
        </section>
      </main>

      <footer className="border-t border-border bg-bg">
        <div className="mx-auto max-w-7xl px-6 py-6 text-xs text-muted">Privacy • Owlpost</div>
      </footer>
    </div>
  );
};