import React, { useEffect, useRef } from 'react';
import { scrollToPageTop } from '../../lib/scrollRestoration';
import { SEO } from '../SEO';
import { CannyPageLayout } from './CannyPageLayout';

export const PrivacyPage: React.FC = () => {
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    scrollToPageTop();
  }, []);

  return (
    <CannyPageLayout mainRef={mainRef} headerDataAttr={{ 'data-privacy-header': '1' }}>
        <SEO
          title="Privacy Policy - Owlpost"
          description="Owlpost's privacy policy: how we collect, use, and protect your personal information under GDPR and CCPA/CPRA."
          path="/privacy"
        />
        <div className="text-center mb-12 pb-8 border-b border-border">
          <h1 className="mkt-page-title mb-2">Privacy Policy</h1>
          <p className="text-base md:text-lg text-muted italic">How we protect and handle your personal information</p>
          <div className="mt-6 inline-block px-5 py-3 text-sm font-mono text-accent bg-accent/10 border border-accent/20 rounded-sm">
            Effective Date: February 2, 2026
          </div>
        </div>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">1. Introduction</h2>
        <p className="text-base mb-4">
          Owlpost ("we," "our," or "us") is committed to protecting your privacy and personal information. This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you use our Protobuf and JSON API testing application.
        </p>
        <p className="text-base mb-2 font-medium">Service Information:</p>
        <ul className="list-disc pl-6 space-y-2 mb-6">
          <li>Application Name: Owlpost</li>
          <li>Available Platforms: Web Application, macOS Desktop Application, Windows Desktop Application</li>
          <li>Website: <a href="https://www.owlpostapp.com/" className="text-accent hover:underline">https://www.owlpostapp.com/</a></li>
          <li>Contact Email: <a href="mailto:owlpostapp@gmail.com" className="text-accent hover:underline">owlpostapp@gmail.com</a></li>
        </ul>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">2. Scope of This Policy</h2>
        <p className="text-base mb-4">This Privacy Policy applies to all users of Owlpost services, including:</p>
        <ul className="list-disc pl-6 space-y-2 mb-6">
          <li>Users in the European Economic Area (EEA), United Kingdom, and Switzerland (governed by GDPR)</li>
          <li>California residents (governed by CCPA/CPRA)</li>
          <li>All other users worldwide</li>
        </ul>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">3. Information We Collect</h2>

        <h3 className="text-xl font-semibold mt-8 mb-3">3.1 Personal Information You Provide</h3>
        <p className="text-base mb-4">We collect personal information that you provide directly to us, including:</p>
        <ul className="list-disc pl-6 space-y-2 mb-6">
          <li><strong>Account Information:</strong> Name, email address, username, and password (via Auth0)</li>
          <li><strong>Profile Information:</strong> Optional profile details you choose to provide</li>
          <li><strong>Communication Data:</strong> Information you provide when contacting support, submitting our contact form, or providing feedback (such as your name, email address, company, country, inquiry type, and message content)</li>
        </ul>

        <h3 className="text-xl font-semibold mt-8 mb-3">3.2 Automatically Collected Information</h3>
        <p className="text-base mb-4">When you use Owlpost, we automatically collect:</p>
        <ul className="list-disc pl-6 space-y-2 mb-6">
          <li><strong>Device Information:</strong> Operating system, browser type, device type, and screen resolution</li>
          <li><strong>Usage Data:</strong> Features used, pages visited, time spent, and interaction patterns</li>
          <li><strong>Log Data:</strong> IP address, access times, error logs, and crash reports</li>
          <li><strong>Location Data:</strong> Approximate location derived from IP address</li>
        </ul>

        <h3 className="text-xl font-semibold mt-8 mb-3">3.3 API Testing Data</h3>
        <p className="text-base mb-6">Owlpost stores your API testing data in our database to sync across devices. We do not access, sell, or share your actual API requests, responses, or Protobuf definitions with third parties. We use them solely to provide and improve our service.</p>

        <h3 className="text-xl font-semibold mt-8 mb-3">3.4 Cookies and Tracking Technologies</h3>
        <p className="text-base mb-4">We use cookies and similar technologies for:</p>
        <ul className="list-disc pl-6 space-y-2 mb-6">
          <li><strong>Essential Cookies:</strong> Required for authentication and basic functionality</li>
          <li><strong>Analytics Cookies:</strong> Help us understand how users interact with Owlpost</li>
          <li><strong>Preference Cookies:</strong> Remember your settings and preferences</li>
        </ul>

        <h3 className="text-xl font-semibold mt-8 mb-3" id="contact-form">3.5 Contact Form Data</h3>
        <p className="text-base mb-4">
          When you submit our website contact form, we collect the information you provide (such as your name, email address, company, country, inquiry type, and message). We use this information to:
        </p>
        <ul className="list-disc pl-6 space-y-2 mb-4">
          <li>Read and respond to your inquiry</li>
          <li>Follow up with you by email or other contact methods you provide</li>
          <li>Evaluate enterprise, partnership, or support requests</li>
          <li>Maintain records of our communications where reasonably necessary</li>
        </ul>
        <p className="text-base mb-4">
          By submitting the contact form, you acknowledge that we may use your information for these purposes. Our legal bases for processing contact form data include <strong>legitimate interests</strong> (responding to inquiries and operating our business) and, where applicable, <strong>consent</strong> or <strong>pre-contractual steps</strong> at your request (for example, evaluating a commercial discussion).
        </p>
        <p className="text-base mb-6">
          Contact form submissions are processed through <strong>Web3Forms</strong>, a third-party form delivery service that forwards your message to us by email. Web3Forms processes your submission on our behalf and is contractually required to handle data only for form delivery and related spam prevention. We do not use contact form data for unrelated marketing unless you separately opt in, and we do not sell contact form data.
        </p>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">4. Legal Basis for Processing (GDPR)</h2>
        <p className="text-base mb-4">For users in the EEA, UK, and Switzerland, we process your personal data under the following legal bases:</p>
        <div className="overflow-x-auto mb-6 rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-accent/10">
                <th className="px-5 py-3 text-left font-semibold">Legal Basis</th>
                <th className="px-5 py-3 text-left font-semibold">Purpose</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-border">
                <td className="px-5 py-3">Contract Performance</td>
                <td className="px-5 py-3">Providing Owlpost services and features you have requested</td>
              </tr>
              <tr className="border-t border-border">
                <td className="px-5 py-3">Legitimate Interests</td>
                <td className="px-5 py-3">Improving our services, analytics, security, and fraud prevention</td>
              </tr>
              <tr className="border-t border-border">
                <td className="px-5 py-3">Legal Obligation</td>
                <td className="px-5 py-3">Complying with legal requirements and responding to lawful requests</td>
              </tr>
              <tr className="border-t border-border">
                <td className="px-5 py-3">Consent</td>
                <td className="px-5 py-3">Marketing communications and optional features (you may withdraw consent at any time)</td>
              </tr>
              <tr className="border-t border-border">
                <td className="px-5 py-3">Legitimate Interests / Pre-contractual Steps</td>
                <td className="px-5 py-3">Responding to contact form submissions and following up on inquiries you initiate</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">5. How We Use Your Information</h2>
        <p className="text-base mb-4">We use your information for the following purposes:</p>
        <ul className="list-disc pl-6 space-y-2 mb-6">
          <li><strong>Service Delivery:</strong> Provide, maintain, and improve Owlpost functionality</li>
          <li><strong>Account Management:</strong> Create and manage your account, authenticate access</li>
          <li><strong>Communication:</strong> Send service updates, respond to inquiries (including contact form submissions), provide support, and follow up on requests you initiate</li>
          <li><strong>Analytics:</strong> Analyze usage patterns to improve features and user experience</li>
          <li><strong>Security:</strong> Detect and prevent fraud, abuse, and security incidents</li>
          <li><strong>Legal Compliance:</strong> Comply with applicable laws and regulations</li>
        </ul>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">6. How We Share Your Information</h2>
        <div className="border-l-4 border-accent bg-accent/5 pl-5 py-4 my-6 rounded-r">
          <p className="text-base"><strong className="text-accent">We do not sell your personal information.</strong> We may share your information in the following circumstances:</p>
        </div>

        <h3 className="text-xl font-semibold mt-8 mb-3">6.1 Service Providers</h3>
        <p className="text-base mb-4">We share information with trusted third-party service providers who assist us in:</p>
        <ul className="list-disc pl-6 space-y-2 mb-4">
          <li>Cloud hosting and infrastructure</li>
          <li>Analytics and performance monitoring</li>
          <li>Customer support tools</li>
          <li>Contact form delivery (Web3Forms)</li>
          <li>Authentication (Auth0)</li>
        </ul>
        <p className="text-base mb-6">These providers are contractually bound to protect your data and use it only for specified purposes.</p>

        <h3 className="text-xl font-semibold mt-8 mb-3">6.2 Legal Requirements</h3>
        <p className="text-base mb-4">We may disclose your information when required by law or to:</p>
        <ul className="list-disc pl-6 space-y-2 mb-6">
          <li>Comply with legal obligations, court orders, or government requests</li>
          <li>Protect our rights, property, or safety, or that of our users</li>
          <li>Enforce our terms of service</li>
          <li>Detect and prevent fraud or security issues</li>
        </ul>

        <h3 className="text-xl font-semibold mt-8 mb-3">6.3 Business Transfers</h3>
        <p className="text-base mb-6">In the event of a merger, acquisition, reorganization, or sale of assets, your information may be transferred to the acquiring entity. We will notify you before your information becomes subject to a different privacy policy.</p>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">7. Your Privacy Rights</h2>

        <h3 className="text-xl font-semibold mt-8 mb-3">7.1 Rights Under GDPR (EEA, UK, Switzerland)</h3>
        <p className="text-base mb-4">If you are located in the EEA, UK, or Switzerland, you have the following rights:</p>
        <ul className="list-disc pl-6 space-y-2 mb-6">
          <li><strong>Right to Access:</strong> Request a copy of your personal data</li>
          <li><strong>Right to Rectification:</strong> Request correction of inaccurate or incomplete data</li>
          <li><strong>Right to Erasure:</strong> Request deletion of your personal data ("right to be forgotten")</li>
          <li><strong>Right to Restrict Processing:</strong> Request limitation of how we process your data</li>
          <li><strong>Right to Data Portability:</strong> Receive your data in a structured, machine-readable format</li>
          <li><strong>Right to Object:</strong> Object to processing based on legitimate interests</li>
          <li><strong>Right to Withdraw Consent:</strong> Withdraw consent where processing is based on consent</li>
          <li><strong>Right to Lodge a Complaint:</strong> File a complaint with your local data protection authority</li>
        </ul>

        <h3 className="text-xl font-semibold mt-8 mb-3">7.2 Rights Under CCPA/CPRA (California Residents)</h3>
        <p className="text-base mb-4">If you are a California resident, you have the following rights under CCPA/CPRA:</p>
        <ul className="list-disc pl-6 space-y-2 mb-6">
          <li><strong>Right to Know:</strong> Request disclosure of the categories and specific pieces of personal information we collect, use, disclose, and sell</li>
          <li><strong>Right to Delete:</strong> Request deletion of your personal information</li>
          <li><strong>Right to Correct:</strong> Request correction of inaccurate personal information</li>
          <li><strong>Right to Opt-Out of Sale/Sharing:</strong> We do not sell or share your personal information</li>
          <li><strong>Right to Limit Use of Sensitive Personal Information:</strong> We do not use or disclose sensitive personal information beyond what is necessary to provide our services</li>
          <li><strong>Right to Non-Discrimination:</strong> Exercise your privacy rights without discriminatory treatment</li>
        </ul>

        <h3 className="text-xl font-semibold mt-8 mb-3">7.3 How to Exercise Your Rights</h3>
        <p className="text-base mb-4">To exercise any of your privacy rights, please:</p>
        <ul className="list-disc pl-6 space-y-2 mb-4">
          <li>Email us at: <a href="mailto:owlpostapp@gmail.com" className="text-accent hover:underline">owlpostapp@gmail.com</a></li>
          <li>Submit a request through our website: <a href="https://www.owlpostapp.com/" className="text-accent hover:underline">https://www.owlpostapp.com/</a></li>
        </ul>
        <p className="text-base mb-6">We will respond to your request within 30 days (GDPR) or 45 days (CCPA/CPRA). We may need to verify your identity before processing your request.</p>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">8. Categories of Personal Information Collected (CCPA/CPRA)</h2>
        <p className="text-base mb-4">For California residents, we collect the following categories of personal information:</p>
        <div className="overflow-x-auto mb-6 rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-accent/10">
                <th className="px-5 py-3 text-left font-semibold">Category</th>
                <th className="px-5 py-3 text-left font-semibold">Examples</th>
                <th className="px-5 py-3 text-left font-semibold">Business Purpose</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-border">
                <td className="px-5 py-3">Identifiers</td>
                <td className="px-5 py-3">Name, email, IP address</td>
                <td className="px-5 py-3">Account creation, service delivery</td>
              </tr>
              <tr className="border-t border-border">
                <td className="px-5 py-3">Commercial Information</td>
                <td className="px-5 py-3">Purchase history, payment info (if applicable)</td>
                <td className="px-5 py-3">Processing transactions</td>
              </tr>
              <tr className="border-t border-border">
                <td className="px-5 py-3">Internet Activity</td>
                <td className="px-5 py-3">Usage data, browsing history</td>
                <td className="px-5 py-3">Analytics, improving services</td>
              </tr>
              <tr className="border-t border-border">
                <td className="px-5 py-3">Geolocation Data</td>
                <td className="px-5 py-3">Approximate location from IP</td>
                <td className="px-5 py-3">Service optimization</td>
              </tr>
              <tr className="border-t border-border">
                <td className="px-5 py-3">Device Information</td>
                <td className="px-5 py-3">Device type, OS, browser</td>
                <td className="px-5 py-3">Technical support, compatibility</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="border-l-4 border-accent bg-accent/5 pl-5 py-4 my-6 rounded-r">
          <p className="text-base"><strong className="text-accent">We do not sell your personal information.</strong> We do not share your personal information for cross-context behavioral advertising.</p>
        </div>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">9. Data Retention</h2>
        <p className="text-base mb-4">We retain your personal information for as long as necessary to:</p>
        <ul className="list-disc pl-6 space-y-2 mb-4">
          <li>Provide our services to you</li>
          <li>Comply with legal obligations</li>
          <li>Resolve disputes and enforce agreements</li>
        </ul>
        <p className="text-base mb-6">Generally, we retain account information for 2 years after account closure. Contact form submissions and related correspondence are typically retained for up to 2 years after our last communication with you, unless a longer period is required for legal, security, or business record-keeping purposes. After these periods, we securely delete or anonymize your data where practicable. Usage analytics may be retained in anonymized form indefinitely for statistical purposes.</p>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">10. International Data Transfers</h2>
        <p className="text-base mb-4">Owlpost may transfer your personal information to servers located outside your country of residence. When we transfer data from the EEA, UK, or Switzerland to other countries, we ensure appropriate safeguards are in place:</p>
        <ul className="list-disc pl-6 space-y-2 mb-6">
          <li>Standard Contractual Clauses (SCCs) approved by the European Commission</li>
          <li>Adequacy decisions by relevant supervisory authorities</li>
          <li>Appropriate technical and organizational security measures</li>
        </ul>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">11. Data Security</h2>
        <p className="text-base mb-4">We implement industry-standard security measures to protect your personal information, including:</p>
        <ul className="list-disc pl-6 space-y-2 mb-4">
          <li>Encryption of data in transit (TLS/SSL) and at rest</li>
          <li>Regular security assessments and vulnerability testing</li>
          <li>Access controls and authentication mechanisms</li>
          <li>Employee training on data protection</li>
          <li>Incident response procedures</li>
        </ul>
        <p className="text-base mb-6">However, no method of transmission over the internet is 100% secure. While we strive to protect your information, we cannot guarantee absolute security.</p>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">12. Children's Privacy</h2>
        <p className="text-base mb-4">Owlpost is not intended for use by children under 16 years of age. We do not knowingly collect personal information from children under 16. If we become aware that we have collected personal information from a child under 16, we will take steps to delete such information promptly.</p>
        <p className="text-base mb-6">If you believe we have collected information from a child under 16, please contact us at <a href="mailto:owlpostapp@gmail.com" className="text-accent hover:underline">owlpostapp@gmail.com</a>.</p>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">13. Changes to This Privacy Policy</h2>
        <p className="text-base mb-4">We may update this Privacy Policy from time to time to reflect changes in our practices or legal requirements. We will notify you of material changes by:</p>
        <ul className="list-disc pl-6 space-y-2 mb-4">
          <li>Posting the updated policy on our website</li>
          <li>Updating the "Effective Date" at the top of this policy</li>
          <li>Sending an email notification for significant changes</li>
        </ul>
        <p className="text-base mb-6">Your continued use of Owlpost after changes become effective constitutes acceptance of the updated Privacy Policy.</p>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">14. Contact Us</h2>
        <p className="text-base mb-4">If you have questions, concerns, or requests regarding this Privacy Policy or our data practices, please contact us:</p>
        <ul className="list-disc pl-6 space-y-2 mb-6">
          <li><strong>Email:</strong> <a href="mailto:owlpostapp@gmail.com" className="text-accent hover:underline">owlpostapp@gmail.com</a></li>
          <li><strong>Website:</strong> <a href="https://www.owlpostapp.com/" className="text-accent hover:underline">https://www.owlpostapp.com/</a></li>
        </ul>

        <h2 className="text-2xl font-semibold mt-12 mb-4 pt-4">15. Supervisory Authorities</h2>
        <p className="text-base mb-4"><strong>For EEA, UK, and Switzerland users:</strong> You have the right to lodge a complaint with your local data protection authority if you believe we have not complied with applicable data protection laws.</p>
        <p className="text-base mb-6"><strong>For California residents:</strong> You may contact the California Attorney General's Office with questions or complaints regarding our privacy practices.</p>

        <div className="border-t border-border mt-12 pt-8 text-center text-sm text-muted italic">
          <p>Last Updated: February 2, 2026</p>
          <p className="mt-2">This policy complies with GDPR (EU Regulation 2016/679) and CCPA/CPRA (California Civil Code Sections 1798.100-1798.199).</p>
        </div>
    </CannyPageLayout>
  );
};