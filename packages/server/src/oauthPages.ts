import { randomBytes } from 'node:crypto';

export interface Page {
  status: number;
  html: string;
  headers: Record<string, string>;
}

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

const STYLE = `
:root { color-scheme: light dark; --fg: #1d1d1f; --muted: #5f6368; --bg: #f6f7f9; --card: #fff; --line: #dadce0; --accent: #1a73e8; }
@media (prefers-color-scheme: dark) { :root { --fg: #e8eaed; --muted: #9aa0a6; --bg: #202124; --card: #292a2d; --line: #3c4043; --accent: #8ab4f8; } }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--fg); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { width: min(32rem, calc(100% - 2rem)); background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 2rem; }
h1 { font-size: 1.35rem; margin: 0 0 0.75rem; }
p { margin: 0.5rem 0; }
.muted { color: var(--muted); font-size: 0.95rem; }
.code { font: 600 2rem/1.2 ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: 0.12em; text-align: center; padding: 1rem; margin: 1.25rem 0; border: 1px dashed var(--line); border-radius: 8px; }
a { color: var(--accent); }
`;

function page(status: number, title: string, body: string, refreshSeconds?: number): Page {
  const nonce = randomBytes(16).toString('base64');
  const refresh = refreshSeconds === undefined ? '' : `<meta http-equiv="refresh" content="${refreshSeconds}">`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${refresh}<title>${escape(title)}</title><style nonce="${nonce}">${STYLE}</style></head><body><main>${body}</main></body></html>`;
  return {
    status,
    html,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      'x-frame-options': 'DENY',
    },
  };
}

export interface WaitingPageInput {
  clientName: string;
  pairingCode: string;
  relayHost: string;
}

export const waitingPage = ({ clientName, pairingCode, relayHost }: WaitingPageInput) =>
  page(
    200,
    'Approve in your browser',
    `<h1>Approve the sign-in in your browser</h1>
<p><strong>${escape(clientName)}</strong> wants to use your browser through the relay at ${escape(relayHost)}.</p>
<p>Your browser with Agent Browser Bridge has opened a page asking you to allow it. Check that it shows this code:</p>
<div class="code" aria-label="Pairing code">${escape(pairingCode)}</div>
<p class="muted">This page moves on by itself once you answer. If no page opened, check that the browser is running and connected to this relay.</p>`,
    2,
  );

export const noticePage = (status: number, title: string, message: string, retryUrl?: string) =>
  page(
    status,
    title,
    `<h1>${escape(title)}</h1><p>${escape(message)}</p>${retryUrl ? `<p><a href="${escape(retryUrl)}">Try again</a></p>` : ''}`,
  );
