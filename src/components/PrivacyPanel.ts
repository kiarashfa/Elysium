// The Privacy block the cookie bar links to (/#privacy). It stays hidden until the address ends in
// #privacy, so the walk itself keeps no extra interface.
const html = `
<section id="privacy" aria-labelledby="privacy-title" hidden>
<div class="privacy-in">
  <h2 id="privacy-title" tabindex="-1">Privacy</h2>
  <p>Elysium has no server and no accounts. It stores nothing in this browser except your answer in the cookie bar.</p>
  <p><strong>Analytics.</strong> If you accept analytics in the cookie bar, Google Analytics counts visits to this site: the page, which part of the world you visit from and your browser type. It never receives anything you type or upload here, and if you decline it is not loaded at all. One answer covers every project on kiarashfa.github.io. You can change it at any time: <button type="button" class="privacy-btn" data-consent-open>Cookie settings</button>.</p>
  <p>Questions about privacy? Open an issue on <a href="https://github.com/kiarashfa/Elysium/issues">GitHub</a> or write to <a href="mailto:kiarashfa@gmail.com">kiarashfa@gmail.com</a>.</p>
  <p><a class="privacy-back" href="#">Back to the park</a></p>
</div>
</section>`;

const css = `
#privacy {
  position: fixed;
  inset: 0;
  z-index: 1500;
  overflow: auto;
  box-sizing: border-box;
  padding: 2rem 1.25rem 6rem;
  background: #070506;
  color: #e8dfcd;
  font: 400 1.0625rem / 1.55 'Avenir Next Condensed', 'Arial Narrow', 'Helvetica Neue', Helvetica, Arial, sans-serif;
}
#privacy[hidden] { display: none; }
#privacy .privacy-in { max-width: 38rem; margin: 0 auto; }
#privacy h2 { margin: 0 0 1rem; font-size: 2rem; font-weight: 600; outline: none; }
#privacy a, #privacy .privacy-btn { color: #ffb066; }
#privacy .privacy-btn { padding: 0; border: 0; background: none; font: inherit; text-decoration: underline; cursor: pointer; }
`;

export function mountPrivacyPanel(): void {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);
  const holder = document.createElement('div');
  holder.innerHTML = html;
  const section = holder.firstElementChild as HTMLElement;
  document.body.appendChild(section);

  const sync = () => {
    const open = location.hash === '#privacy';
    section.hidden = !open;
    if (open) section.querySelector<HTMLElement>('h2')?.focus();
  };
  window.addEventListener('hashchange', sync);
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !section.hidden) location.hash = '';
  });
  sync();
}
