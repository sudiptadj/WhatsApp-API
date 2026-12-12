import type { Metadata, Viewport } from 'next';
import { Toaster } from 'sonner';
import { ThemeProvider } from '@/lib/theme';
import './globals.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
};

export const metadata: Metadata = {
  title: 'MeadowKart CRM — WhatsApp Business Platform | app.meadowkart.com',
  description:
    'Enterprise WhatsApp Business CRM for MeadowKart — Inbox, Round-Robin Agent Routing, Session Governance, Automations, Flows, Broadcasts & AI Assistant.',
};

const THEME_BOOT_SCRIPT = `
(function(){
  try {
    var uid = localStorage.getItem('mk.last_user');
    var hasToken = !!sessionStorage.getItem('mk.access_token');
    var mode = (hasToken && uid && localStorage.getItem('mk.mode.' + uid)) || 'dark';
    var theme = (hasToken && uid && localStorage.getItem('mk.theme.' + uid)) || 'meadow';
    var el = document.documentElement;
    el.dataset.mode = mode;
    el.dataset.theme = theme;
    if (mode === 'dark') el.classList.add('dark');
    else el.classList.remove('dark');
  } catch(e){}
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-mode="dark" data-theme="meadow" className="dark" suppressHydrationWarning>
      <head>
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap"
        />
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="overflow-x-hidden font-sans antialiased">
        <ThemeProvider>
          {children}
          <Toaster position="top-right" richColors closeButton />
        </ThemeProvider>
      </body>
    </html>
  );
}
