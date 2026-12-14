import site from './site.config.ts';
import { defineE2E } from './standards/config.ts';

// The pages draw a 3D scene. The tests run Chrome without GPU access, like the runner that deploys the site: the page then shows
// its own "needs WebGPU" screen, which keeps the shared checks (head, cookie bar, 404, accessibility) fast and stable.
export default defineE2E(site, {
  timeout: 60_000,
  retries: 2,
  chromeUse: { launchOptions: { args: ['--disable-gpu'] } },
});
