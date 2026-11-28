import type { ConsentDetails } from '../background/consent.ts';
import { t } from '../i18n/messages.ts';

export interface ConsentView {
  lede: string;
  identity: string;
  redirect: string;
  localWarning: boolean;
  relay: string;
  code: string;
}

export const clientIdentityText = (verifiedHost: string | undefined) => (verifiedHost ? t('clientVerified', verifiedHost) : t('clientUnverified'));

export function consentView(details: ConsentDetails): ConsentView {
  const web = details.redirect.kind === 'web';
  return {
    lede: t('consentLede', details.client.name),
    identity: clientIdentityText(details.client.verifiedHost),
    redirect: web ? t('consentRedirectWeb', details.redirect.host) : t('consentRedirectLocal'),
    localWarning: !web,
    relay: details.relayHost,
    code: details.pairingCode,
  };
}

export const consentIdFrom = (search: string) => new URLSearchParams(search).get('id');
