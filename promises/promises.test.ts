import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoDir = join(import.meta.dirname, '..');

type Kind = 'I' | 'P' | 'A';

interface Entry {
  id: string;
  kind: Kind;
  title: string;
  fields: Map<string, string>;
  lists: Map<string, string[]>;
}

const parseLedger = (text: string): Entry[] => {
  const entries: Entry[] = [];
  let current: Entry | undefined;
  let list: string[] | undefined;
  for (const line of text.split('\n')) {
    const heading = /^### ([IPA])(\d+)\. (.+)$/.exec(line);
    if (heading) {
      current = { id: `${heading[1]}${heading[2]}`, kind: heading[1] as Kind, title: heading[3], fields: new Map(), lists: new Map() };
      entries.push(current);
      list = undefined;
      continue;
    }
    if (line.startsWith('## ')) {
      current = undefined;
      continue;
    }
    if (!current) continue;
    const field = /^- ([A-Z][a-z]+):\s*(.*)$/.exec(line);
    if (field) {
      if (field[2] === '') {
        list = [];
        current.lists.set(field[1], list);
      } else {
        current.fields.set(field[1], field[2]);
        list = undefined;
      }
      continue;
    }
    const item = /^ {2}- `([^`]+)`$/.exec(line);
    if (item && list) list.push(item[1]);
  }
  return entries;
};

const entries = parseLedger(readFileSync(join(repoDir, 'docs/promises.md'), 'utf8'));
const ofKind = (kind: Kind) => entries.filter((entry) => entry.kind === kind);
const ids = (kind: Kind) => new Set(ofKind(kind).map((entry) => entry.id));
const idList = (value: string | undefined) => (value ? value.split(',').map((id) => id.trim()) : []);
const specConfigs = readdirSync(join(repoDir, 'spec'))
  .filter((name) => name.endsWith('.cfg'))
  .map((name) => readFileSync(join(repoDir, 'spec', name), 'utf8'))
  .join('\n');
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const problemWith = (ref: string): string | undefined => {
  const hash = ref.indexOf('#');
  if (hash <= 0) return `${ref} is not written as path#text`;
  const path = ref.slice(0, hash);
  const text = ref.slice(hash + 1);
  const file = join(repoDir, path);
  if (!existsSync(file)) return `${path} does not exist`;
  const content = readFileSync(file, 'utf8');
  if (path.endsWith('.tla')) {
    if (!new RegExp(`^${escapeRegExp(text)} ==`, 'm').test(content)) return `${path} defines no property ${text}`;
    if (!new RegExp(`^\\s+${escapeRegExp(text)}$`, 'm').test(specConfigs)) return `no spec/*.cfg checks ${text}`;
    return undefined;
  }
  return content.includes(text) ? undefined : `${path} does not contain "${text}"`;
};

const statuses = ['checked', 'partly checked', 'unchecked', 'known gap'];

describe('the promise ledger', () => {
  it('lists intents, promises and assumptions under unique ids', () => {
    expect(ofKind('I').length).toBeGreaterThan(0);
    expect(ofKind('P').length).toBeGreaterThan(0);
    expect(ofKind('A').length).toBeGreaterThan(0);
    const all = entries.map((entry) => entry.id);
    expect(all.filter((id, index) => all.indexOf(id) !== index)).toEqual([]);
  });

  it.each(ofKind('P').map((entry) => [entry.id, entry] as const))('%s serves listed intents and relies only on listed assumptions', (_, promise) => {
    const serves = idList(promise.fields.get('Serves'));
    expect(serves.length, 'A promise must serve at least one intent.').toBeGreaterThan(0);
    expect(serves.filter((id) => !ids('I').has(id))).toEqual([]);
    expect(idList(promise.fields.get('Assumes')).filter((id) => !ids('A').has(id))).toEqual([]);
  });

  it.each([...ofKind('P'), ...ofKind('A')].map((entry) => [entry.id, entry] as const))('%s has the evidence and notes its status needs', (_, entry) => {
    const status = entry.fields.get('Status') ?? '';
    expect(statuses).toContain(status);
    const evidence = entry.lists.get('Evidence') ?? [];
    if (status === 'checked' || status === 'partly checked') expect(evidence.length, `${entry.id} is ${status} but lists no evidence.`).toBeGreaterThan(0);
    if (status === 'partly checked') expect(entry.fields.get('Note'), `${entry.id} must say which part is not checked.`).toBeTruthy();
    if (status === 'known gap') expect(entry.fields.get('Gap'), `${entry.id} must say when it does not hold.`).toBeTruthy();
  });

  it('points every evidence and pin at a file that contains it', () => {
    const problems = entries.flatMap((entry) =>
      [...(entry.lists.get('Evidence') ?? []), ...(entry.lists.get('Pinned') ?? [])].flatMap((ref) => {
        const problem = problemWith(ref);
        return problem ? [`${entry.id}: ${problem}`] : [];
      }),
    );
    expect(problems, 'Evidence or pinned code moved or changed. Update docs/promises.md, and if a pin changed, check the assumption still holds.').toEqual([]);
  });

  it('relies on every assumption somewhere', () => {
    const used = new Set(ofKind('P').flatMap((promise) => idList(promise.fields.get('Assumes'))));
    expect([...ids('A')].filter((id) => !used.has(id))).toEqual([]);
  });
});
