import type { ImageMetadata } from 'astro';

/** Every photo in src/assets/images/gallery/<folder>/, in file-name order. Add a file and it appears on the page. */
const files = import.meta.glob<{ default: ImageMetadata }>('../assets/images/gallery/*/*.{webp,jpg,jpeg,png}', { eager: true });

export function galleryItems(folder: string, alt: string) {
  return Object.entries(files)
    .filter(([path]) => path.includes(`/gallery/${folder}/`))
    .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
    .map(([, mod]) => ({ src: mod.default, alt }));
}

export type GalleryPage = { slug: string; title: string; folder: string; alt: string; description: string };
export const GALLERIES: GalleryPage[] = [
  { slug: 'custom-cupcakes', title: 'Custom Cupcakes', folder: 'custom-cupcake', alt: 'Custom Cupcakes', description: 'Photos of custom cupcakes made by Sweet Delight Cakery in Virginia Beach, VA for birthdays, showers, weddings and other events across Hampton Roads.' },
  { slug: 'wedding-cakes', title: 'Wedding Cakes', folder: 'wedding-cake', alt: 'Custom Wedding Cakes by Sweet Delight Cakery', description: 'Browse custom wedding cakes by Sweet Delight Cakery, a licensed home-based cake shop in Virginia Beach, VA serving all of Hampton Roads.' },
  { slug: 'celebration-cakes', title: 'Celebration Cakes', folder: 'celebration-cake', alt: 'Custom Celebration Cake by Sweet Delight Cakery, LLC', description: 'Custom celebration cakes for birthdays, anniversaries, graduations and more, made by Sweet Delight Cakery in Virginia Beach, VA.' },
  { slug: 'drip-cakes', title: 'Drip Cakes', folder: 'drip-cake', alt: 'Custom Drip Cakes by Sweet Delight Cakery, LLC', description: 'See custom drip cakes made by Sweet Delight Cakery in Virginia Beach, VA, then send an order inquiry for your own event.' },
  { slug: 'novelty-cakes', title: 'Novelty Cakes', folder: 'novelty-cake', alt: 'Custom Novelty Cakes by Sweet Delight Cakery', description: 'Custom novelty and theme cakes by Sweet Delight Cakery in Virginia Beach, VA, serving Virginia Beach, Norfolk, Chesapeake and all of Hampton Roads.' },
];
