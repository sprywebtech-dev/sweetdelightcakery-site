import type { Field } from '../components/ui/Form.astro';

/** Field names must match FIELD_LABELS in worker/index.js. `span` = columns out of 12 on wide screens. */
export const ORDER_FORM_NAME = 'Order Inquiry Form';
export const orderFields: Field[] = [
  { name: 'first_name', label: 'First Name', required: true, span: 4, autocomplete: 'given-name' },
  { name: 'last_name', label: 'Last Name', required: true, span: 4, autocomplete: 'family-name' },
  { name: 'home_phone', label: 'Home Phone', type: 'tel', required: true, span: 4, autocomplete: 'home tel' },
  { name: 'cell_phone', label: 'Cell Phone', type: 'tel', required: true, span: 4, autocomplete: 'mobile tel' },
  { name: 'email', label: 'Email', type: 'email', required: true, span: 4, autocomplete: 'email' },
  { name: 'pickup_date', label: 'Desired Pickup Date (Allow 3-4 Weeks)', type: 'date', required: true, span: 4 },
  {
    name: 'event_type', label: 'Event Type', type: 'select', required: true, span: 3,
    options: ['Baby Shower', 'Bridal Shower', 'Birthday', 'Graduation', 'Wedding', 'Gender Reveal', 'Other'],
  },
  { name: 'guests', label: 'Number of Expected Guests', span: 3 },
  { name: 'dessert_type', label: 'Type of Dessert', type: 'select', span: 3, options: ['Cake', 'Cupcakes', 'Cupcake Cake'] },
  // The minimum is also checked in worker/index.js (MIN_BUDGET).
  { name: 'budget', label: 'Budget ($100.00 minimum)', type: 'money', min: 100, required: true, span: 3 },
  {
    name: 'event_details', label: 'Event Details', type: 'textarea',
    placeholder: 'Please take a moment to tell us about your event including theme and colors.',
  },
  {
    name: 'photos', label: 'Upload up to two example photos of the type of cake you are interested in. (25mb max file size)',
    type: 'file', accept: '.jpg,.jpeg,.png,.gif,.pdf,.heic,image/jpeg,image/png,image/gif,application/pdf,image/heic', maxFiles: 2, maxMb: 25,
    note: 'Accepted file types: JPG, JPEG, PNG, GIF, PDF and HEIC.',
  },
  {
    name: 'terms', label: 'Accept our', type: 'consent', required: true,
    link: { label: 'Terms & Conditions', href: '/terms-conditions/' },
    options: ['Yes, I agree to the terms and conditions.'],
  },
];
