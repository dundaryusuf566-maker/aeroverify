/**
 * Language support tests: the English text is the key, Turkish comes from ui/locales/tr.ts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { translate } from './i18n.tsx';
import { TR } from './locales/tr.ts';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('English returns the key itself and fills placeholders', () => {
  assert.equal(translate('en', 'Run verification'), 'Run verification');
  assert.equal(translate('en', '{n} iterations', { n: 3 }), '3 iterations');
});

test('Turkish uses the dictionary and falls back to English for unknown text', () => {
  assert.equal(translate('tr', 'Run verification'), 'Doğrulamayı çalıştır');
  assert.equal(translate('tr', 'Some text nobody translated'), 'Some text nobody translated');
});

test('unknown placeholders stay visible instead of disappearing', () => {
  assert.equal(translate('en', 'a {x} b', {}), 'a {x} b');
});

test('every Turkish entry keeps exactly the placeholders of its English key', () => {
  const broken = Object.entries(TR).filter(([en, tr]) => placeholders(en).join() !== placeholders(tr).join());
  assert.deepEqual(broken, []);
});

test('no Turkish entry is empty', () => {
  assert.deepEqual(
    Object.entries(TR).filter(([, tr]) => tr.trim() === ''),
    [],
  );
});
