import type { ConsentDetails } from '../background/consent.ts';
import { t } from '../i18n/messages.ts';
import { localizePage } from '../i18n/page.ts';
import { consentIdFrom, consentView } from './view.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

localizePage();

const consentId = consentIdFrom(location.search);
const request = $('request');
const done = $('done');
const allow = $<HTMLButtonElement>('allow');
const deny = $<HTMLButtonElement>('deny');

const finish = (text: string) => {
  request.hidden = true;
  done.hidden = false;
  $('done-text').textContent = text;
};

const show = (details: ConsentDetails | null) => {
  if (!details) return finish(t('consentGone'));
  const view = consentView(details);
  $('lede').textContent = view.lede;
  $('identity').textContent = view.identity;
  $('redirect').textContent = view.redirect;
  $('relay').textContent = view.relay;
  $('code').textContent = view.code;
  $('local-warning').hidden = !view.localWarning;
  request.hidden = false;
  deny.focus();
};

const answer = async (allowed: boolean) => {
  allow.disabled = true;
  deny.disabled = true;
  const reply = (await chrome.runtime.sendMessage({ type: 'ANSWER_CONSENT', consentId, allow: allowed }).catch(() => null)) as { ok?: boolean } | null;
  if (!reply?.ok) return finish(t('consentGone'));
  finish(t(allowed ? 'consentAllowed' : 'consentDenied'));
};

allow.addEventListener('click', () => void answer(true));
deny.addEventListener('click', () => void answer(false));

if (consentId) {
  void chrome.runtime.sendMessage({ type: 'GET_CONSENT', consentId }).then(
    (details: ConsentDetails | null) => show(details),
    () => show(null),
  );
} else {
  show(null);
}
