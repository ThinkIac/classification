'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_DEFINITIONS = [
  { id: 'code', cues: ['codigo', 'code', 'bug', 'teste', 'test', 'implemente', 'refactor', 'build', 'deploy', 'git', 'npm', 'arquivo', 'file'], packages: ['engineer', 'shell', 'github', 'code-editor', 'file-manager'] },
  { id: 'web', cues: ['browser', 'navegue', 'site', 'pagina', 'page', 'url', 'http', 'pesquise', 'search', 'download'], packages: ['browser', 'wordpress-builder', 'main-site'] },
  { id: 'communication', cues: ['envie', 'send', 'mensagem', 'message', 'email', 'whatsapp', 'telegram', 'notificacao', 'notification'], packages: ['whatsapp-manager', 'telegram', 'notifications', 'hermes'] },
  { id: 'planning', cues: ['tarefa', 'task', 'agenda', 'calendar', 'evento', 'event', 'lembrete', 'reminder', 'plano'], packages: ['tasks', 'calendar', 'flows'] },
  { id: 'runtime', cues: ['runtime', 'package', 'tool', 'ferramenta', 'processo', 'status', 'config', 'modelo', 'model', 'memoria'], packages: ['system-monitor', 'pkgmgr', 'settings', 'providers', 'memory', 'classification'] },
  { id: 'media', cues: ['imagem', 'image', 'video', 'audio', 'canvas', 'instagram', 'tiktok', 'foto'], packages: ['canvas-generator', 'creative-canvas', 'instagram-suite', 'tiktok-talking-host'] },
  { id: 'conversation', cues: ['oi', 'ola', 'hello', 'obrigado', 'thanks', 'explique', 'explain', 'converse'], packages: [] },
];

function normalize(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function tokens(value) {
  return new Set(normalize(value).split(/[^a-z0-9]+/).filter(token => token.length >= 2));
}

function strings(value, maximum = 128) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new TypeError('deve ser uma lista');
  return value.slice(0, maximum).map(item => String(item).trim()).filter(Boolean);
}

function compileExpert(raw, owner = 'classification') {
  if (!raw || typeof raw !== 'object') throw new TypeError(`${owner}: especialista inválido`);
  const label = String(raw.id || '').trim();
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(label)) throw new TypeError(`${owner}: id de especialista inválido`);
  const priority = Number(raw.priority ?? 0);
  if (!Number.isFinite(priority) || priority < -10 || priority > 10) throw new TypeError(`${owner}/${label}: priority inválida`);
  return {
    id: `${owner}:${label}`, label, owner, version: String(raw.version || '1'), priority,
    cues: tokens(strings(raw.cues || raw.positive || []).join(' ')),
    negative: tokens(strings(raw.negative || []).join(' ')),
    utterances: strings(raw.utterances || raw.examples || [], 64),
    packages: new Set(strings(raw.packages || (owner === 'classification' ? [] : [owner])).map(normalize)),
    tools: new Set(strings(raw.tools || []).map(normalize)),
  };
}

const DEFAULT_EXPERTS = DEFAULT_DEFINITIONS.map(raw => compileExpert(raw));

function discoverExperts(packagesDirectory, { includeDefaults = true, onInvalid } = {}) {
  const found = includeDefaults ? [...DEFAULT_EXPERTS] : [];
  if (!fs.existsSync(packagesDirectory)) return found;
  for (const entry of fs.readdirSync(packagesDirectory, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(packagesDirectory, entry.name, 'package.json'), 'utf8'));
      const owner = manifest.name || entry.name;
      const definitions = manifest.classification?.experts;
      if (definitions != null && !Array.isArray(definitions)) throw new TypeError(`${owner}: classification.experts deve ser uma lista`);
      for (const definition of definitions || []) found.push(compileExpert(definition, owner));
      const examples = (manifest.classification?.examples || []).filter(item => item?.target?.type === 'tool');
      if (examples.length) found.push(compileExpert({ id: 'declared-tools', utterances: examples.flatMap(item => item.utterances || []), tools: examples.map(item => item.target.value), packages: [owner] }, owner));
    } catch (error) {
      if (error?.code !== 'ENOENT') onInvalid?.({ package: entry.name, error });
    }
  }
  return found;
}

function intersection(left, right) {
  let count = 0;
  for (const value of left) if (right.has(value)) count++;
  return count;
}

function lexicalScore(candidate, query) {
  const positive = intersection(candidate.cues, query);
  const negative = intersection(candidate.negative, query);
  return Math.max(0, 1 - Math.exp(-positive * 0.72) - negative * 0.45);
}

function expertScore(candidate, query, message, semanticScore) {
  const semantic = candidate.utterances.length ? Number(semanticScore(message, candidate.utterances, candidate)) || 0 : 0;
  return Math.max(0, Math.min(1, lexicalScore(candidate, query) * 0.7 + semantic * 0.3 + candidate.priority * 0.01));
}

function scoreTool(tool, query, activeExperts) {
  const direct = intersection(tokens(tool.name), query) * 1.5 + intersection(tokens(tool.description), query) * 0.55;
  const pkg = normalize(tool.package || tool.pkg || '').replace(/^@[^/]+\//, '');
  const name = normalize(tool.name);
  const votes = activeExperts.map(item => ({
    expert: item.expert.id,
    score: (item.expert.packages.has(pkg) ? item.score : 0) + (item.expert.tools.has(name) ? item.score * 1.35 : 0),
  })).filter(vote => vote.score > 0);
  return { score: direct + votes.reduce((sum, vote) => sum + vote.score, 0) * 1.8, votes };
}

/** Sparse MoE gate. O scorer semântico é opcional e injetado pelo chamador. */
function routeTools(message, tools = [], options = {}) {
  const started = process.hrtime.bigint();
  const query = tokens(message);
  const experts = options.experts || DEFAULT_EXPERTS;
  const threshold = options.threshold ?? 0.35;
  const margin = options.margin ?? 0.08;
  let rankedExperts = experts.map(expert => ({ expert, score: lexicalScore(expert, query) }));
  rankedExperts.sort((a, b) => b.score - a.score || a.expert.id.localeCompare(b.expert.id));
  const uncertain = (rankedExperts[0]?.score || 0) < threshold || (rankedExperts[0]?.score || 0) - (rankedExperts[1]?.score || 0) < margin;
  if (uncertain && options.semanticScore) {
    rankedExperts = experts.map(expert => ({ expert, score: expertScore(expert, query, message, options.semanticScore) }));
    rankedExperts.sort((a, b) => b.score - a.score || a.expert.id.localeCompare(b.expert.id));
  }
  const active = rankedExperts.slice(0, Math.max(1, options.topExperts || 3));
  const first = active[0]?.score || 0;
  const second = active[1]?.score || 0;
  const abstained = first < threshold || (first - second < margin && first < 0.7);
  const ranked = tools.map((tool, index) => ({ tool, index, ...scoreTool(tool, query, active) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const requested = Math.max(1, options.limit || 8);
  const safeLimit = abstained ? Math.max(requested, options.abstainLimit || 25) : requested;
  const ordered = [...ranked.filter(item => item.score > 0), ...ranked.filter(item => item.score <= 0)].slice(0, safeLimit);
  return {
    tools: ordered.map(item => item.tool),
    scores: Object.fromEntries(ordered.map(item => [item.tool.name, Number(item.score.toFixed(4))])),
    attributions: Object.fromEntries(ordered.map(item => [item.tool.name, item.votes.map(vote => ({ expert: vote.expert, score: Number(vote.score.toFixed(4)) }))])),
    experts: active.filter(item => item.score > 0).map(item => ({ id: item.expert.id, owner: item.expert.owner, score: Number(item.score.toFixed(4)) })),
    confidence: Number(first.toFixed(4)), abstained, semanticUsed: Boolean(uncertain && options.semanticScore),
    latencyMs: Number(process.hrtime.bigint() - started) / 1e6,
  };
}

module.exports = { DEFAULT_EXPERTS, compileExpert, discoverExperts, normalize, routeTools, tokens };
