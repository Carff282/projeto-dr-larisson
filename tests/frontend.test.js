'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { existsSync, readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PANELS = [
  { html: 'clinica/painel.html', entry: '/clinica/js/painel.js', dir: 'clinica/js' },
  { html: 'paciente/painel.html', entry: '/paciente/js/painel.js', dir: 'paciente/js' }
];

function moduleFiles(dir) {
  return readdirSync(path.join(ROOT, dir)).filter(name => name.endsWith('.js')).map(name => path.join(ROOT, dir, name));
}

function checkModules(dir) {
  for (const file of moduleFiles(dir)) {
    const source = readFileSync(file, 'utf8');
    execFileSync(process.execPath, ['--input-type=module', '--check'], { input: source });
    assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML/, file);
    for (const [, specifier] of source.matchAll(/^import .* from '(\.\.?\/[^']+)';$/gm)) {
      assert.ok(existsSync(path.resolve(path.dirname(file), specifier)), `${file} -> ${specifier}`);
    }
  }
}

for (const panel of PANELS) {
  test(`${panel.html} loads its ES module entry point`, () => {
    const html = readFileSync(path.join(ROOT, panel.html), 'utf8');
    assert.match(html, new RegExp(`<script type="module" src="${panel.entry}"></script>`));
    assert.ok(existsSync(path.join(ROOT, panel.entry)));
  });

  test(`${panel.dir} modules parse, import existing files and never use innerHTML`, () => {
    assert.ok(moduleFiles(panel.dir).length > 3, 'painel dividido em módulos');
    checkModules(panel.dir);
  });
}

test('both panels share one copy of the DOM helpers and the CSRF/request code', () => {
  checkModules('compartilhado');
  for (const dir of ['clinica/js', 'paciente/js']) {
    assert.equal(existsSync(path.join(ROOT, dir, 'dom.js')), false, `${dir}/dom.js deveria vir de compartilhado/`);
    const api = readFileSync(path.join(ROOT, dir, 'api.js'), 'utf8');
    assert.match(api, /from '\.\.\/\.\.\/compartilhado\/api\.js'/, dir);
    assert.doesNotMatch(api, /fetch\(/, `${dir}/api.js não deve repetir o fetch`);
  }
});

test('shared request keeps Accept: application/json when the caller adds its own headers', async () => {
  const sent = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    sent.push(options.headers);
    return { ok: true, status: 200, json: async () => ({ csrfToken: 'csrf-ficticio' }) };
  };
  try {
    const url = `data:text/javascript,${encodeURIComponent(readFileSync(path.join(ROOT, 'compartilhado/api.js'), 'utf8'))}`;
    const { getCsrfToken, sendRequest } = await import(url);
    await sendRequest('/api/teste', { method: 'POST', headers: { 'X-CSRF-Token': 'csrf-ficticio' } });
    assert.deepEqual(sent.at(-1), { Accept: 'application/json', 'X-CSRF-Token': 'csrf-ficticio' });
    assert.equal(await getCsrfToken('/api/auth/csrf'), 'csrf-ficticio');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('site finish: short hero title, unbroken prices, tab icon and link preview', () => {
  const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const heroTitle = html.match(/<h1 id="hero-title">([^<]*)<\/h1>/)[1].trim();
  assert.ok(heroTitle.length <= 60, `título do topo com ${heroTitle.length} caracteres`);
  for (const [, price] of html.matchAll(/<p class="price">([^<]*)<\/p>/g)) {
    assert.doesNotMatch(price, /R\$ |\d /, `preço pode quebrar no meio: ${price}`);
  }
  assert.match(html, /<link rel="icon" type="image\/png" sizes="32x32" href="\.\/assets\/icone-32\.png">/);
  assert.match(html, /<meta property="og:image" content="https:\/\/[^"]+\/assets\/img-logo\.jpg">/);
  for (const file of ['icone-32.png', 'icone-180.png', 'img-logo.jpg']) assert.ok(existsSync(path.join(ROOT, 'assets', file)), file);
  for (const page of ['clinica/index.html', 'clinica/painel.html', 'paciente/index.html', 'paciente/painel.html', 'paciente/seguranca.html']) {
    assert.match(readFileSync(path.join(ROOT, page), 'utf8'), /<link rel="icon"[^>]*href="\/assets\/icone-32\.png">/, page);
  }
});

test('mobile touch targets on the site are at least 44px', () => {
  const css = readFileSync(path.join(ROOT, 'CSS/style.css'), 'utf8');
  const mobile = css.slice(css.indexOf('@media (max-width: 760px)'));
  assert.match(mobile, /\.btn-header \{\s*min-height: 44px;/);
  assert.match(mobile, /\.contact-info a \{[^}]*min-height: 44px;/);
  assert.doesNotMatch(mobile, /\.nav-toggle \{\s*width: 40px;/);
  // Setas do carrossel: 32px visíveis + 6px de área de toque de cada lado = 44px.
  assert.match(mobile, /\.carousel-control::after \{[^}]*inset: -6px;/);
});

test('clinic panel has no role-based hiding left', () => {
  const html = readFileSync(path.join(ROOT, 'clinica/painel.html'), 'utf8');
  assert.doesNotMatch(html, /data-dentist-only/);
  assert.doesNotMatch(readFileSync(path.join(ROOT, 'clinica/js/painel.js'), 'utf8'), /isDentist|professionalRole/);
});

test('step status select is visible, not wrapped in a screen-reader-only label', () => {
  const source = readFileSync(path.join(ROOT, 'clinica/js/etapas.js'), 'utf8');
  assert.doesNotMatch(source, /portal-sr-only/);
  assert.match(source, /controls\.append\(statusSelect, save\)/);
});

test('panel dates use the viewer time zone: late-evening events keep their day, plain dates never shift', () => {
  for (const dir of ['compartilhado']) {
    // Node 18 não detecta sozinho que um .js fora de "type": "module" é ESM; data: URL funciona em todas as versões.
    const url = `data:text/javascript,${encodeURIComponent(readFileSync(path.join(ROOT, dir, 'dom.js'), 'utf8'))}`;
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
      const { formatDate, localDay } = await import(${JSON.stringify(url)});
      console.log(JSON.stringify([
        formatDate('2026-12-10T01:30:00.000Z'),
        formatDate('1988-03-15'),
        localDay('2026-05-31T23:59:00-03:00'),
        formatDate(null)
      ]));
    `], { env: { ...process.env, TZ: 'America/Sao_Paulo' }, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(output), ['09/12/2026', '15/03/1988', '2026-05-31', 'Não informado'], dir);
  }
});

test('patient panel checks the dashboard response before drawing it', () => {
  const source = readFileSync(path.join(ROOT, 'paciente/js/painel.js'), 'utf8');
  assert.match(source, /if \(!response\.ok\) throw new Error\(result\.error \|\| 'Não foi possível carregar seu acompanhamento\.'\)/);
  assert.doesNotMatch(source, /\(await request\([^)]*\)\)\.json\(\)/);
});

test('dentist-facing texts never call the user "médico"', () => {
  const files = ['clinica/painel.html', 'backend/questionnaires.js', 'backend/routes/clinic/questionnaires.js',
    ...moduleFiles('clinica/js').map(file => path.relative(ROOT, file))];
  for (const file of files) {
    assert.doesNotMatch(readFileSync(path.join(ROOT, file), 'utf8'), /\bm[ée]dic[oa]\b/i, file);
  }
});

const PORTAL_CSS = () => readFileSync(path.join(ROOT, 'paciente/portal.css'), 'utf8').replace(/\r\n/g, '\n');

test('dates and notes in timeline cards sit on their own lines instead of running together', () => {
  assert.match(PORTAL_CSS(), /\.portal-timeline-item > small \{\n  display: block;/);
});

test('raw-score confirmation checkbox keeps its natural size, beside its text', () => {
  const css = PORTAL_CSS();
  assert.match(css, /\.portal-form-grid input\[type="checkbox"\] \{\n  width: auto;\n  min-height: 0;/);
  assert.match(css, /\.portal-form-grid h3,\n\.portal-form-grid h4 \{\n  grid-column: 1 \/ -1;/);
  assert.match(css, /\.portal-form-grid > \.portal-field:has\(input\[type="checkbox"\]\) \{\n  grid-column: 1 \/ -1;/);
});

test('form grid fields keep their own height instead of stretching to the tallest neighbour', () => {
  assert.match(PORTAL_CSS(), /\.portal-form-grid \{\n  display: grid;\n  grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);\n  align-items: start;/);
});

test('new-patient form stays folded away unless there is no patient yet', () => {
  const html = readFileSync(path.join(ROOT, 'clinica/painel.html'), 'utf8');
  assert.match(html, /<details id="create-patient" class="portal-accordion">\s*<summary>[\s\S]*?<form id="create-patient-form"[\s\S]*?<\/form>\s*<\/div>\s*<\/details>/);
  assert.doesNotMatch(html, /<details id="create-patient"[^>]*\bopen\b/);
  assert.match(readFileSync(path.join(ROOT, 'clinica/js/painel.js'), 'utf8'),
    /if \(!result\.patients\.length\) \{\s*document\.getElementById\('create-patient'\)\.open = true;/);
});

test('questionnaire release form carries one short explanation, not three stacked notices', () => {
  const html = readFileSync(path.join(ROOT, 'clinica/painel.html'), 'utf8');
  const form = html.match(/<form id="release-form"[\s\S]*?<\/form>/)[0];
  assert.equal((form.match(/class="portal-(muted|demo-notice)"/g) || []).length, 1);
  assert.doesNotMatch(readFileSync(path.join(ROOT, 'clinica/js/questionarios.js'), 'utf8'), /não interpreta nem classifica/);
});

test('dentist step cards show the same status badge the patient sees', () => {
  const source = readFileSync(path.join(ROOT, 'clinica/js/etapas.js'), 'utf8');
  assert.match(source, /makeElement\('span', `portal-badge portal-badge--\$\{step\.status\}`, label\)/);
});

test('patient questionnaire list says when nothing is waiting to be answered', () => {
  const source = readFileSync(path.join(ROOT, 'paciente/js/questionarios.js'), 'utf8');
  assert.match(source, /if \(!available\.length\) list\.append\(makeElement\('p', 'portal-empty', 'Nenhum questionário pendente no momento\.'\)\);/);
});

test('chart text is sized for the 560-unit viewBox, and the donut caption sits below the ring', () => {
  const css = PORTAL_CSS();
  const size = name => Number(css.match(new RegExp(String.raw`\.portal-chart-${name} \{[^}]*font-size: (\d+)px`))[1]);
  assert.ok(size('label') >= 20 && size('value') >= 22, 'scaled down to a ~300px card, smaller text becomes unreadable');
  assert.match(css, /@media \(max-width: 560px\) \{\s*\.portal-chart-value \{\s*font-size: 26px;\s*\}\s*\.portal-chart-label \{\s*font-size: 24px;/);
  // Anel: centro 110, raio 72, traço 22 → termina em y=193.
  assert.match(readFileSync(path.join(ROOT, 'paciente/js/graficos.js'), 'utf8'), /\{ x: 280, y: 216, class: 'portal-chart-label'/);
});

test('dentist panel offers reactivation, step editing, release cancelling and its own password change', () => {
  const html = readFileSync(path.join(ROOT, 'clinica/painel.html'), 'utf8');
  assert.match(html, /<form id="reactivate-access-form"[^>]*\bhidden\b/);
  assert.match(html, /<details id="clinic-account" class="portal-accordion">[\s\S]*?<form id="clinic-password-form"/);
  const read = file => readFileSync(path.join(ROOT, 'clinica/js', file), 'utf8');
  assert.match(read('cadastro.js'), /patientUrl\('\/access-reactivation'\)/);
  assert.match(read('etapas.js'), /item\.append\(controls, renderEditForm\(step\)\)/);
  assert.match(read('questionarios.js'), /\} else \{\s*card\.append\(renderCancelButton\(assignment\)\);/);
  assert.match(read('painel.js'), /setupAccount\(\);/);
});

test('password confirmation is re-checked on every keystroke, since an invalid form never fires submit', () => {
  const source = readFileSync(path.join(ROOT, 'clinica/js/conta.js'), 'utf8');
  assert.match(source, /form\.addEventListener\('input', \(\) => \{\s*confirm\.setCustomValidity/);
  const submitHandler = source.slice(source.indexOf("addEventListener('submit'"));
  assert.doesNotMatch(submitHandler, /setCustomValidity/);
});
