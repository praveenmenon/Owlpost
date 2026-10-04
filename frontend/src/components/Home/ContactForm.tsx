import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import HCaptcha from '@hcaptcha/react-hcaptcha';
import { getWeb3FormsAccessKey } from '../../lib/config';
import { trackContactFormSubmit } from '../../analytics';
import { homeMarketing } from './homeMarketing';
import { useMarketingTheme } from './useMarketingTheme';
import {
  buildContactEmailSubject,
  CONTACT_COUNTRIES,
  type ContactCountry,
} from './contactCountries';

const WEB3FORMS_HCAPTCHA_SITE_KEY = '50b2fe65-b00b-4b9e-ad62-3ba471098be2';

const INQUIRY_TYPES = [
  'General',
  'Enterprise / Sales',
  'Support',
  'Partnership',
  'Other',
] as const;

type InquiryType = (typeof INQUIRY_TYPES)[number];

type FormStatus = 'idle' | 'submitting' | 'success' | 'error';

const inputClass = 'mkt-contact-input';

export const ContactForm: React.FC = () => {
  const { isDark } = useMarketingTheme();
  const captchaRef = useRef<HCaptcha>(null);
  const accessKey = getWeb3FormsAccessKey();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [country, setCountry] = useState<ContactCountry | ''>('');
  const [inquiryType, setInquiryType] = useState<InquiryType>('General');
  const [message, setMessage] = useState('');
  const [botcheck, setBotcheck] = useState('');
  const [captchaToken, setCaptchaToken] = useState('');
  const [status, setStatus] = useState<FormStatus>('idle');
  const [errorMessage, setErrorMessage] = useState('');

  const canSubmit = Boolean(accessKey) && Boolean(captchaToken) && status !== 'submitting';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setStatus('submitting');
    setErrorMessage('');

    try {
      const res = await fetch('https://api.web3forms.com/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          access_key: accessKey,
          name,
          email,
          company: company || undefined,
          country,
          inquiry_type: inquiryType,
          subject: buildContactEmailSubject(inquiryType, name, company),
          message,
          botcheck,
          'h-captcha-response': captchaToken,
          from_name: 'Owlpost Contact Form',
          replyto: email,
        }),
      });

      const data = (await res.json()) as { success?: boolean; message?: string };

      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Something went wrong. Please try again.');
      }

      setStatus('success');
      trackContactFormSubmit('success', inquiryType);
      setName('');
      setEmail('');
      setCompany('');
      setCountry('');
      setInquiryType('General');
      setMessage('');
      setBotcheck('');
      setCaptchaToken('');
      captchaRef.current?.resetCaptcha();
    } catch (err) {
      setStatus('error');
      trackContactFormSubmit('error', inquiryType);
      setErrorMessage(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      captchaRef.current?.resetCaptcha();
      setCaptchaToken('');
    }
  };

  if (!accessKey) {
    return (
      <div
        className="rounded-xl border p-8 text-center"
        style={{ background: homeMarketing.appPanel, borderColor: homeMarketing.border }}
      >
        <p className="text-muted text-[0.9375rem]">
          Contact form is not configured yet. Set <code className="text-fg">VITE_WEB3FORMS_ACCESS_KEY</code> in your
          environment.
        </p>
      </div>
    );
  }

  if (status === 'success') {
    return (
      <div
        className="rounded-xl border p-10 text-center"
        style={{ background: homeMarketing.appPanel, borderColor: homeMarketing.border }}
      >
        <h2 className="text-2xl font-semibold mb-3" style={{ color: homeMarketing.text }}>
          Message sent
        </h2>
        <p className="text-muted text-[0.9375rem] mb-6">
          Thanks for reaching out. We&apos;ll get back to you as soon as we can.
        </p>
        <button
          type="button"
          onClick={() => setStatus('idle')}
          className="rounded-lg px-6 py-2.5 font-semibold text-[0.9375rem] transition-colors hover:opacity-90"
          style={{ background: homeMarketing.accent, color: '#0a0a0b' }}
        >
          Send another message
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mkt-contact-form rounded-xl border p-4 md:p-5"
      style={{ background: homeMarketing.appPanel, borderColor: homeMarketing.border }}
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div>
          <label htmlFor="contact-name" className="mb-1 block text-[0.8125rem] font-medium text-muted">
            Name <span className="text-accent">*</span>
          </label>
          <input
            id="contact-name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
            style={{ borderColor: homeMarketing.border }}
            autoComplete="name"
          />
        </div>

        <div>
          <label htmlFor="contact-email" className="mb-1 block text-[0.8125rem] font-medium text-muted">
            Email <span className="text-accent">*</span>
          </label>
          <input
            id="contact-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputClass}
            style={{ borderColor: homeMarketing.border }}
            autoComplete="email"
          />
        </div>

        <div>
          <label htmlFor="contact-company" className="mb-1 block text-[0.8125rem] font-medium text-muted">
            Company
          </label>
          <input
            id="contact-company"
            type="text"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            className={inputClass}
            style={{ borderColor: homeMarketing.border }}
            autoComplete="organization"
          />
        </div>

        <div>
          <label htmlFor="contact-country" className="mb-1 block text-[0.8125rem] font-medium text-muted">
            Country <span className="text-accent">*</span>
          </label>
          <select
            id="contact-country"
            required
            value={country}
            onChange={(e) => setCountry(e.target.value as ContactCountry)}
            className={inputClass}
            style={{ borderColor: homeMarketing.border }}
            autoComplete="country-name"
          >
            <option value="" disabled>
              Select country
            </option>
            {CONTACT_COUNTRIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="contact-inquiry" className="mb-1 block text-[0.8125rem] font-medium text-muted">
            Inquiry type <span className="text-accent">*</span>
          </label>
          <select
            id="contact-inquiry"
            required
            value={inquiryType}
            onChange={(e) => setInquiryType(e.target.value as InquiryType)}
            className={inputClass}
            style={{ borderColor: homeMarketing.border }}
          >
            {INQUIRY_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-3">
        <label htmlFor="contact-message" className="mb-1 block text-[0.8125rem] font-medium text-muted">
          Message <span className="text-accent">*</span>
        </label>
        <textarea
          id="contact-message"
          required
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className={`${inputClass} resize-y min-h-[72px]`}
          style={{ borderColor: homeMarketing.border }}
        />
      </div>

      {/* Honeypot — must stay empty; hidden from real users */}
      <input
        type="text"
        name="botcheck"
        value={botcheck}
        onChange={(e) => setBotcheck(e.target.value)}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden
        className="absolute left-[-9999px] h-0 w-0 opacity-0"
      />

      <div className="mt-3">
        <label className="mb-1 block text-[0.8125rem] font-medium text-muted">Verification</label>
        <div className="mkt-contact-captcha">
          <HCaptcha
            ref={captchaRef}
            sitekey={WEB3FORMS_HCAPTCHA_SITE_KEY}
            reCaptchaCompat={false}
            theme={isDark ? 'dark' : 'light'}
            onVerify={(token) => setCaptchaToken(token)}
            onExpire={() => setCaptchaToken('')}
          />
        </div>
      </div>

      {status === 'error' && (
        <p className="mt-4 text-[0.875rem] text-red-400" role="alert">
          {errorMessage}
        </p>
      )}

      <p className="mt-2 text-[0.75rem] leading-snug md:hidden" style={{ color: homeMarketing.faint }}>
        By clicking <strong className="font-medium" style={{ color: homeMarketing.muted }}>Send message</strong>, you
        agree to our{' '}
        <Link to="/privacy#contact-form" className="text-accent hover:underline">
          Privacy Policy
        </Link>{' '}
        and{' '}
        <Link to="/terms#contact-form" className="text-accent hover:underline">
          Terms &amp; Conditions
        </Link>{' '}
        regarding how we collect and use your personal data, including to respond to your inquiry.
      </p>

      <div className="mt-2 flex flex-col gap-2 md:flex-row md:items-center md:gap-4">
        <button
          type="submit"
          disabled={!canSubmit}
          className="w-full shrink-0 rounded-lg px-5 py-2.5 font-semibold text-[0.875rem] transition-all disabled:cursor-not-allowed disabled:opacity-50 hover:enabled:opacity-90 md:w-auto"
          style={{ background: homeMarketing.accent, color: '#0a0a0b' }}
        >
          {status === 'submitting' ? 'Sending…' : 'Send message'}
        </button>
        <p className="hidden text-[0.75rem] leading-snug md:block" style={{ color: homeMarketing.faint }}>
          By sending, you agree to our{' '}
          <Link to="/privacy#contact-form" className="text-accent hover:underline">
            Privacy Policy
          </Link>{' '}
          and{' '}
          <Link to="/terms#contact-form" className="text-accent hover:underline">
            Terms
          </Link>
          .
        </p>
      </div>
    </form>
  );
};
