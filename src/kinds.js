// What kind of thing a product is (docs/adr/0001): one path of two parts, "agents/skills", from a fixed list. GitHub topics are
// free text: most are used once, and more than a third of our products have none. So we read the topics first, then the name and
// the tagline, and a product that says nothing clear stays without a kind.
import { isAwesome, isSkill } from './score.js';

// The first kind that fits wins, so the narrow ones come first. Words are whole words; "a-b" also matches "a b".
export const KINDS = {
  agents: { label: 'AI agents', parts: {
    mcp: ['MCP servers', 'mcp mcp-server mcp-servers model-context-protocol'],
    memory: ['Memory for agents', 'agent-memory ai-memory long-term-memory context-engineering second-brain'],
    coding: ['Coding agents', 'coding-agent coding-agents ai-coding claude-code codex cursor opencode copilot vibe-coding claude-code-plugin code-review'],
    building: ['Tools to build agents', 'agent-framework multi-agent agentic agentic-ai agent-orchestration ai-agents ai-agent agents agent'] } },
  models: { label: 'AI models', parts: {
    running: ['Running models', 'llm-inference inference llama-cpp ollama vllm mlx gguf quantization local-llm'],
    speech: ['Speech and sound', 'text-to-speech tts speech-recognition speech-to-text voice asr whisper'],
    pictures: ['Pictures and video', 'image-generation diffusion stable-diffusion video-generation computer-vision text-to-image text-to-video ocr'],
    training: ['Training and research', 'fine-tuning reinforcement-learning machine-learning deep-learning pytorch transformers benchmark neural-network'],
    search: ['Search in your own data', 'rag retrieval-augmented-generation vector-database embeddings knowledge-graph'],
    chat: ['Apps with a model inside', 'llm llms chatgpt openai gemini anthropic ai'] } },
  play: { label: 'Games and 3D', parts: {
    engines: ['Game engines', 'game-engine gamedev godot unity unreal-engine bevy'], games: ['Games', 'game games emulator minecraft roguelike'], three: ['3D', '3d threejs three-js webgl webgpu blender cad 3d-printing gaussian-splatting'] } },
  security: { label: 'Security', parts: {
    testing: ['Finding holes', 'pentesting penetration-testing vulnerability vulnerabilities osint red-team bug-bounty exploit reverse-engineering'], privacy: ['Privacy and secrets', 'privacy encryption vpn password-manager secrets authentication proxy'], defence: ['Defence', 'security cybersecurity firewall malware'] } },
  code: { label: 'Tools for programmers', parts: {
    languages: ['Languages and compilers', 'compiler programming-language interpreter parser llvm wasm webassembly runtime'], databases: ['Databases', 'database postgresql postgres sqlite sql mysql redis clickhouse'], servers: ['Servers and clouds', 'kubernetes docker devops terraform containers self-hosted homelab observability monitoring serverless aws cloud'],
    terminal: ['In the terminal', 'cli terminal tui shell zsh command-line neovim vim'], git: ['Git and builds', 'git github github-actions ci-cd build-system monorepo'], libraries: ['Libraries', 'library framework sdk api typescript javascript rust golang python developer-tools'] } },
  web: { label: 'Websites and design', parts: {
    look: ['Design and components', 'design-system ui-components tailwindcss css icons fonts shadcn-ui figma ui animation'], sites: ['Making websites', 'website cms blog static-site-generator nextjs react vue svelte frontend web-framework landing-page'], browsers: ['Browsers and scraping', 'browser browser-extension chrome-extension browser-automation web-scraping scraper crawler playwright'] } },
  apps: { label: 'Apps', parts: {
    desktop: ['On your computer', 'macos windows linux desktop-app menu-bar tauri electron swiftui'], phone: ['On your phone', 'android ios flutter react-native mobile'], media: ['Music, video and pictures', 'music video audio youtube media-player podcast video-editor photo photos screen-recorder streaming'],
    work: ['Notes and work', 'notes note-taking markdown productivity calendar email spreadsheet pdf workflow automation todo crm'], money: ['Money', 'finance trading accounting invoicing stocks bitcoin crypto cryptocurrency quant'], things: ['Homes and machines', 'home-assistant iot raspberry-pi robotics esp32 arduino drone'] } },
  learning: { label: 'Learning', parts: {
    courses: ['Courses and books', 'tutorial course book books education learning interview roadmap guide learn curriculum'], data: ['Data and maps', 'dataset data-visualization data-science geospatial maps open-data analytics'] } },
};
const LISTS = 'learning/lists', SKILLS = 'agents/skills';

const spaced = (s) => ` ${String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
const RULES = Object.entries(KINDS).flatMap(([top, { parts }]) => Object.entries(parts).map(([part, [, words]]) => ({ id: `${top}/${part}`, words: words.split(' ').map(spaced) })));
// Many repositories add these to be found, so they decide only when nothing else does.
const WEAK = new Set([...['agents/coding', 'agents/building', 'models/chat', 'code/libraries', 'apps/desktop']]);

/** "agents/mcp", or null when the product does not say. */
export function kindOf(p) {
  if (isAwesome(p)) return LISTS;
  if (isSkill(p)) return SKILLS;
  const topics = String(p.topics || '').split(',').filter(Boolean).map(spaced);
  const name = spaced(String(p.repo || p.slug || '').split('/').pop()), line = spaced(p.tagline);
  const points = RULES.map(({ id, words }) => {
    const n = words.reduce((sum, w) => sum + (topics.includes(w) ? 3 : 0) + (name.includes(w) ? 3 : 0) + (line.includes(w) ? 2 : 0), 0);
    return { id, n: WEAK.has(id) ? n / 4 : n };
  });
  const best = points.reduce((a, b) => (b.n > a.n ? b : a));
  return best.n > 0 ? best.id : null;
}

/** "agents/mcp" -> "AI agents: MCP servers" */
export function kindLabel(id) {
  const [top, part] = String(id).split('/');
  const name = id === LISTS ? 'Lists of links' : id === SKILLS ? 'Skills' : KINDS[top]?.parts[part]?.[0];
  return name ? `${KINDS[top].label}: ${name}` : '';
}
