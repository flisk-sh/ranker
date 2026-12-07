import { test, expect } from 'bun:test';
import { home } from '../src/page.js';

const row = (verified) => ({ slug: 'a-b', repo: 'a/b', name: 'b', tagline: 't', stars: 10, gain: 1, rank: 1, verified });
const stats = (verified) => /<div class="stats">.*?\n/.exec(home([row(verified)], 'daily'))[0];

test('the verified count shows only when it is not zero', () => {
  expect(stats(0)).not.toContain('Verified by makers');
  expect(stats(1)).toContain('<b>1</b><span class="lbl">Verified by makers</span>');
});

test('on a phone the header links get their own line and the hero text is not clamped', () => {
  const css = /<style>([\s\S]*?)<\/style>/.exec(home([row(0)], 'daily'))[1];
  const phone = css.slice(css.indexOf('html,body{overflow-x:hidden}'));
  expect(phone).toContain('nav .nav-links{order:1;flex-basis:100%');
  expect(phone).not.toContain('.hero .sub{');
});
