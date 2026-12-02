import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'AgentBill — Local-First AI Billing Forensics, Auto-Fix & Agency PDF Invoicing (MIT)',
  description:
    'Audit OpenAI, Anthropic, Gemini & AWS Bedrock CSV/JSON/PDF bills locally with zero server upload. Detect runaway agent loops, export vector dispute PDFs, generate drop-in budget circuit-breakers, and split agency client PDF invoices.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600;700&display=swap"
        />
      </head>
      <body className="min-h-screen flex flex-col bg-[var(--bg-page)] text-[var(--ink-primary)]">
        {children}
      </body>
    </html>
  );
}
