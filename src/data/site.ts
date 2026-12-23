/** Business details used across the site (header, footer, schema, forms). */
export const SITE = {
  name: 'Sweet Delight Cakery',
  legalName: 'Sweet Delight Cakery, LLC',
  url: 'https://sweetdelightcakery.com',
  tagline: 'A Fine Collection of High Quality Tasty Cakes',
  phone: '757-567-0284',
  phoneHref: 'tel:+17575670284',
  email: 'info@sweetdelightcakery.com',
  city: 'Virginia Beach',
  region: 'VA',
  facebook: 'https://www.facebook.com/sweetdelightcakery/',
  instagram: 'https://www.instagram.com/cheflu22/',
  instagramHandle: '@cheflu22',
  // Home-based bakery: no street address is published.
  areaServed: ['Virginia Beach', 'Norfolk', 'Chesapeake', 'Portsmouth', 'Suffolk', 'Hampton', 'Newport News'],
};

export type NavItem = { label: string; href?: string; children?: { label: string; href: string }[] };

/** Main menu. On wide screens the logo sits after the third item. */
export const NAV: NavItem[] = [
  { label: 'Home', href: '/' },
  { label: 'Classic Cake Flavors', href: '/#classic-cake-flavors' },
  { label: 'Signature Cake Flavors', href: '/#signature-cake-flavors' },
  {
    label: 'Gallery',
    children: [
      { label: 'Custom Cupcakes', href: '/custom-cupcakes/' },
      { label: 'Wedding Cakes', href: '/wedding-cakes/' },
      { label: 'Celebration Cakes', href: '/celebration-cakes/' },
      { label: 'Drip Cakes', href: '/drip-cakes/' },
      { label: 'Novelty Cakes', href: '/novelty-cakes/' },
    ],
  },
  { label: 'Order Inquiry', href: '/order-inquiry/' },
  { label: 'About Us', href: '/#about-sweet-delight-cakery' },
  {
    label: 'Information',
    children: [
      { label: 'Pricing', href: '/pricing/' },
      { label: 'Terms & Conditions', href: '/terms-conditions/' },
      { label: 'Order Policy', href: '/order-policy/' },
    ],
  },
];

export const LIGHTGALLERY_LICENSE_KEY = '';
/** Cloudflare Turnstile site key (public). Empty turns Turnstile off. */
export const TURNSTILE_SITEKEY = '0x4AAAAAAG-Q8l0wAVHxaKkn';
