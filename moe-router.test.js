const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { compileExpert, discoverExperts, routeTools } = require('./moe-router');

const tools = [
  { name: 'createTask', package: 'tasks', description: 'Cria uma tarefa' },
  { name: 'browser_navigate', package: 'browser', description: 'Navega para uma URL' },
  { name: 'run_shell', package: 'engineer', description: 'Executa comandos e testes no workspace' },
  { name: 'sendMessage', package: 'whatsapp-manager', description: 'Envia mensagem pelo WhatsApp' },
  { name: 'systemStatus', package: 'system-monitor', description: 'Mostra status do runtime' },
];

test('especialistas roteiam domínios distintos antes do árbitro', () => {
  assert.equal(routeTools('corrija o bug e rode os testes', tools, { limit: 2 }).tools[0].name, 'run_shell');
  assert.equal(routeTools('navegue para https://example.com', tools, { limit: 2 }).tools[0].name, 'browser_navigate');
  assert.equal(routeTools('envie uma mensagem no whatsapp', tools, { limit: 2 }).tools[0].name, 'sendMessage');
});

test('baixa confiança abstém e mantém catálogo seguro mais amplo', () => {
  const result = routeTools('hmm talvez', tools, { limit: 2, abstainLimit: 4 });
  assert.equal(result.abstained, true);
  assert.equal(result.tools.length, 4);
  assert.equal(result.experts.length, 0);
});

test('gate local respeita folgadamente orçamento de 150ms', () => {
  const catalog = Array.from({ length: 500 }, (_, index) => ({ name: `tool_${index}`, package: index % 2 ? 'engineer' : 'tasks', description: 'Executa uma tarefa no runtime' }));
  const result = routeTools('implemente codigo e execute testes', catalog, { limit: 25 });
  assert.ok(result.latencyMs < 150, `latência observada: ${result.latencyMs}ms`);
});

test('especialista declarativo atribui crédito à tool sem substituir defaults', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'moe-experts-'));
  const pkg = path.join(directory, 'custom');
  fs.mkdirSync(pkg);
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({
    name: 'custom', classification: { experts: [{ id: 'docs', cues: ['documente'], tools: ['writeDocs'] }] },
  }));
  const experts = discoverExperts(directory);
  const result = routeTools('documente a API', [{ name: 'writeDocs', package: 'custom', description: 'Escreve docs' }], { experts });
  assert.equal(result.tools[0].name, 'writeDocs');
  assert.equal(result.attributions.writeDocs[0].expert, 'custom:docs');
  assert.ok(experts.length > 1);
});

test('scorer semântico é usado somente quando o gate lexical está incerto', () => {
  const expert = compileExpert({ id: 'paraphrase', utterances: ['publique a aplicação'], tools: ['deploy'] }, 'custom');
  let calls = 0;
  const result = routeTools('coloque em produção', [{ name: 'deploy', package: 'custom' }], {
    experts: [expert], semanticScore: () => { calls++; return 0.95; }, threshold: 0.2,
  });
  assert.equal(calls, 1);
  assert.equal(result.semanticUsed, true);
  assert.equal(result.tools[0].name, 'deploy');
});
