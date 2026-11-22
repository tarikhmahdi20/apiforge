import type { Metadata } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import Sidebar from '@/components/Sidebar';
import Header from '@/components/Header';
import { ToastProvider } from '@/components/ToastProvider';
import CommandPalette from '@/components/CommandPalette';
import ImportCollectionModal from '@/components/ImportCollectionModal';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'APIForge | Enterprise API Testing, Parity & Automation Studio',
  description: 'Test, compare, edit cURLs, import collections, mock, and audit APIs with production safety.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body>
        <ToastProvider>
          <div className="app-layout">
            <Sidebar />
            <div className="main-content">
              <Header />
              <main className="page-container">{children}</main>
            </div>
          </div>
          <CommandPalette />
          <ImportCollectionModal />
        </ToastProvider>
      </body>
    </html>
  );
}
