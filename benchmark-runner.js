'use strict';

const manifest = require('./moe-benchmark.json');
const { routeTools } = require('./moe-router');

const tools = [
  { name: 'run_shell', package: 'engineer', description: 'Executa comandos e testes no workspace' },
  { name: 'sendMessage', package: 'whatsapp-manager', description: 'Envia mensagem pelo WhatsApp' },
  { name: 'createTask', package: 'tasks', description: 'Cria uma tarefa' },
  { name: 'browser_navigate', package: 'browser', description: 'Navega para uma URL' },
  { name: 'systemStatus', package: 'system-monitor', description: 'Mostra status do runtime' }
];

function percentile(values, ratio) {
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.min(ordered.length - 1, Math.floor(ordered.length * ratio))] || 0;
}

function runBenchmark(suite = manifest, catalog = tools) {
  const observations = suite.tests.map(test => ({ test, result: routeTools(test.input, catalog, { limit: 3, abstainLimit: 5 }) }));
  const labeled = observations.filter(item => item.test.expectedTools);
  const hits = labeled.filter(item => item.test.expectedTools.every(name => item.result.tools.slice(0, 3).some(tool => tool.name === name))).length;
  const abstentions = observations.filter(item => item.test.expectedAbstention);
  return {
    benchmarkVersion: manifest.version,
    samples: observations.length,
    top3Recall: labeled.length ? hits / labeled.length : null,
    abstentionAccuracy: abstentions.length ? abstentions.filter(item => item.result.abstained).length / abstentions.length : null,
    averageCandidates: observations.reduce((sum, item) => sum + item.result.tools.length, 0) / observations.length,
    latencyP95Ms: percentile(observations.map(item => item.result.latencyMs), 0.95),
    failures: labeled.filter(item => !item.test.expectedTools.every(name => item.result.tools.slice(0, 3).some(tool => tool.name === name))).map(item => item.test.input),
  };
}

if (require.main === module) process.stdout.write(`${JSON.stringify(runBenchmark(), null, 2)}\n`);

module.exports = { runBenchmark };
