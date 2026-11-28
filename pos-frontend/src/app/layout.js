import './globals.css';
import Providers from './providers';

export const metadata = { title: 'Superstore POS', description: 'Counter, stock and ledger management' };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
