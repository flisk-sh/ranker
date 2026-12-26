# 0001. A product has a kind, from a fixed list

Status: Accepted (2026-12-26)

## Context

Ranker's only labels are the GitHub topics of a repository. We looked at an even sample of 289 of the 2,495 products on December 26, 2026:

- 107 (37%) have no topic at all.
- The others use 842 different topics, and 698 of those (83%) are used once.
- The same thing has many names: `ai-agent`, `ai-agents`, `agents`, `agentic-ai`.

So neither a visitor nor [Flisk Trends](https://github.com/flisk-sh/trends) can go from "AI agents" to "Skills" to one skill.

## Decision

`src/kinds.js` has a fixed list of two levels (`agents/skills`) and `kindOf(product)`, which gives one of them or `null`. It reads topics first, then the name, then the tagline, as whole words. Topics that people add to be found (`ai`, `cli`, `macos`) count for little. Skills and lists of links keep the rules they have in `src/score.js`.

A product that says nothing clear has no kind. It is not put under "Other": that would look like an answer.

`GET /api/repos` gives `kind` next to `slug` and `repo`. The kind is worked out when it is asked for and nothing is stored, so a better list works at once for every product.

## Considered options

- **Group the GitHub topics by how often they appear together.** The groups change each day and have no names.
- **A model that labels each product.** Good quality, but it costs for each new product, and thousands need labels. It could fill in only the ones without a kind later.
- **Let makers choose.** Most products are listed by us and not by their maker.

## Consequences

- 225 of the 289 (78%) have a kind. The rest often have no description, or one in another language.
- The words decide, so a tool that only mentions Docker can end up under servers. Fixing a word fixes all of them.
- The home page keeps its topic filter for now.
