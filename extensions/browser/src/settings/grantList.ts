import type { RemoteGrant } from '@agent-browser-bridge/protocol';
import { relativeTime, t } from '../i18n/messages.ts';
import { clientIdentityText } from '../consent/view.ts';

export interface GrantView {
  id: string;
  name: string;
  identity: string;
  verified: boolean;
  details: string[];
}

export function grantViews(grants: RemoteGrant[], now: number): GrantView[] {
  return [...grants]
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    .map((grant) => ({
      id: grant.id,
      name: grant.client.name,
      identity: clientIdentityText(grant.client.verifiedHost),
      verified: grant.client.verifiedHost !== undefined,
      details: [
        grant.redirect.kind === 'web' ? t('grantRedirectWeb', grant.redirect.host) : t('grantRedirectLocal'),
        t('grantApproved', relativeTime(grant.createdAt, now)),
        t('grantLastUsed', relativeTime(grant.lastUsedAt, now)),
      ],
    }));
}

function renderGrant(view: GrantView, signOut: (grantId: string) => void): HTMLLIElement {
  const item = document.createElement('li');
  item.className = 'session grant';

  const head = document.createElement('div');
  head.className = 'session-head';
  const name = document.createElement('strong');
  name.textContent = view.name;
  const identity = document.createElement('span');
  identity.className = view.verified ? 'grant-identity' : 'grant-identity unverified';
  identity.textContent = view.identity;
  head.append(name, identity);

  const details = document.createElement('div');
  details.className = 'session-details';
  details.textContent = view.details.join(' · ');

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary grant-sign-out';
  button.textContent = t('grantSignOut');
  button.addEventListener('click', () => {
    button.disabled = true;
    signOut(view.id);
  });

  const text = document.createElement('div');
  text.className = 'grant-text';
  text.append(head, details);
  item.append(text, button);
  return item;
}

export function renderGrantList(box: HTMLElement, list: HTMLElement, grants: RemoteGrant[], signOut: (grantId: string) => void, now = Date.now()) {
  list.replaceChildren(...grantViews(grants, now).map((view) => renderGrant(view, signOut)));
  box.hidden = grants.length === 0;
}
