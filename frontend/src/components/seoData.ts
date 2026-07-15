export const SITE_URL = 'https://owlpostapp.com';
export const DEFAULT_OG_IMAGE = `${SITE_URL}/og-image.png`;

export const SOFTWARE_APPLICATION_JSONLD = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'Owlpost',
  applicationCategory: 'DeveloperApplication',
  operatingSystem: 'macOS, Windows, Linux',
  description:
    'Desktop app for testing Protobuf/gRPC APIs. Upload .proto files, build requests visually, and test your APIs in minutes—not hours.',
  url: SITE_URL,
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'USD',
  },
};
