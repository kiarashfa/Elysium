import { GA_MEASUREMENT_ID } from '../config/measurement-id';
import { initConsent } from '../lib/consent';
import './ConsentBar.css';

// Cookie bar for Google Analytics. Nothing from Google loads until the visitor accepts.
const html =
  '<div class="consent consent--pill consent--bd-outlineAccent" data-consent role="region" aria-label="Cookie consent" hidden><div class="consent-in"><p class="consent-text"><strong class="consent-lead">This website uses Google Analytics to measure traffic.</strong> The cookie is set only with your consent, and you can change your choice at any time. <a class="consent-link" href="__PRIVACY__">Privacy</a></p><div class="consent-btns"><button type="button" class="consent-b" data-consent-choice="denied">Reject</button><button type="button" class="consent-b" data-consent-choice="granted">Accept</button></div></div></div>';

export function mountConsentBar(): void {
  const holder = document.createElement('div');
  holder.innerHTML = html.replace('__PRIVACY__', `${import.meta.env.BASE_URL}#privacy`);
  const bar = holder.firstElementChild as HTMLElement | null;
  if (!bar) return;
  document.body.appendChild(bar);
  initConsent(GA_MEASUREMENT_ID, bar);
}
