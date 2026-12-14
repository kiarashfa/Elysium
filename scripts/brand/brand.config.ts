import type { BrandConfig } from './brand.ts';

export default {
  name: 'Elysium',
  wordmark: `<span style="font-family:Display;font-weight:600">Elysi</span><span style="font-family:Display;font-weight:600;color:#ffb066">um</span>`,
  wordmarkSize: 110,
  line: 'A glass dome, a frozen sun, nobody else.',
  background: '#0d0605',
  primary: '#ffb066',
  secondary: '#9a3a22',
  icon: 'public/icon-512.png',
  bodyFont: 'Body',
  fonts: [
    { family: 'Display', file: 'scripts/brand/fonts/oswald-600-normal.woff', weight: 600 },
    { family: 'Body', file: 'scripts/brand/fonts/inter-500-normal.woff', weight: 500 },
  ],
  output: 'public/og-image.jpg',
} satisfies BrandConfig;
