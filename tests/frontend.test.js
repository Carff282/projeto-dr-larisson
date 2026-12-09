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

for (const panel of PANELS) {
  test(`${panel.html} loads its ES module entry point`, () => {
    const html = readFileSync(path.join(ROOT, panel.html), 'utf8');
    assert.match(html, new RegExp(`<script type="module" src="${panel.entry}"></script>`));
    assert.ok(existsSync(path.join(ROOT, panel.entry)));
  });

  test(`${panel.dir} modules parse, import existing files and never use innerHTML`, () => {
    const files = moduleFiles(panel.dir);
    assert.ok(files.length > 3, 'painel dividido em módulos');
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      execFileSync(process.execPath, ['--input-type=module', '--check'], { input: source });
      assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML/, file);
      for (const [, specifier] of source.matchAll(/^import .* from '(\.\/[^']+)';$/gm)) {
        assert.ok(existsSync(path.resolve(path.dirname(file), specifier)), `${file} -> ${specifier}`);
      }
    }
  });
}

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
