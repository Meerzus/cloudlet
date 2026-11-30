import { NotificationCenterDemo } from './notification-center-demo';

export const metadata = { title: 'Cloudlet registry notification center', robots: { index: false, follow: false } };

// A page of its own: one Toaster per controller, and the home page's Toaster stays alone there.
export default function Page() {
  return <main><h1>Installed notification center</h1><NotificationCenterDemo /></main>;
}
