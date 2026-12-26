// What kind of thing a product is (src/kinds.js, docs/adr/0001).
import { expect, test } from 'bun:test';
import { KINDS, kindLabel, kindOf } from '../src/kinds.js';

const p = (repo, tagline = '', topics = '') => ({ repo, slug: repo.replace('/', '-').toLowerCase(), tagline, topics });

test('topics, then the name and the tagline, say what a product is', () => {
  expect(kindOf(p('a/x', '', 'mcp-server,ai'))).toBe('agents/mcp');
  expect(kindOf(p('a/x', 'A modal database for SQLite'))).toBe('code/databases');
  expect(kindOf(p('actionhero/keryx', 'The Fullstack TypeScript Framework for MCP and APIs'))).toBe('agents/mcp');
});

test('skills and lists keep the rules of score.js', () => {
  expect(kindOf(p('anthropics/skills'))).toBe('agents/skills');
  expect(kindOf(p('x/awesome-odin', 'Odin libraries', 'game-engine'))).toBe('learning/lists');
  expect(kindLabel('agents/skills')).toBe('AI agents: Skills');
  expect(kindLabel('learning/lists')).toBe('Learning: Lists of links');
});

test('words that people add to be found lose against a clear one', () => {
  expect(kindOf(p('a/x', '', 'ai,llm,agents,cli,macos,game-engine'))).toBe('play/engines');
});

test('a word inside another word is not that word, and no clear word is no kind', () => {
  expect(kindOf(p('a/gamete', 'Bioinformatics of mainstream capital'))).toBeNull();
  expect(kindOf({ repo: 'a/b' })).toBeNull();
  expect(kindOf({})).toBeNull();
});

test('every kind has a name', () => {
  for (const [top, { parts }] of Object.entries(KINDS)) for (const part of Object.keys(parts)) expect(kindLabel(`${top}/${part}`)).toContain(': ');
  expect(kindLabel('nope/nope')).toBe('');
});
