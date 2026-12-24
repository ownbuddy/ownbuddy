// A true CV was refused because the last name in a bracketed skill list kept its closing bracket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyFacts } from '../verify-cv-facts.mjs';

function unsupported(cv, target) {
  const dir = mkdtempSync(join(tmpdir(), 'cv-facts-brackets-'));
  try {
    const source = join(dir, 'cv.md');
    const config = join(dir, 'cv-facts.json');
    writeFileSync(source, `${cv}\n`);
    writeFileSync(config, '{}');
    return verifyFacts(target, { sourcePaths: [source], configPath: config }).unsupportedFacts.map((f) => f.value);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const item = (t) => `<div class="skill-item"><span class="skill-category">Cloud:</span> ${t}</div>`;
const tag = (t) => `<span class="competency-tag">${t}</span>`;

test('the last name in a bracketed list is matched without the closing bracket', () => {
  assert.deepEqual(unsupported('- Cloud: AWS Lambda, S3, EventBridge, Playwright', item('AWS (Lambda, S3, EventBridge), testing (S3, Playwright)')), []);
});

test('an invented name in brackets is still refused, under its own name', () => {
  assert.deepEqual(unsupported('- Cloud: AWS Lambda, S3', item('AWS (Lambda, S3, Kafka)')), ['kafka']);
});

test('a bracket that belongs to the name stays', () => {
  assert.deepEqual(unsupported('- Tools: Python', item('Python, Foo(X)')), ['foo(x)']);
});

test('a quality is backed by its adjective, and only by that', () => {
  assert.deepEqual(unsupported('- Queues with idempotent consumers', tag('Idempotency, Retries')), ['retries']);
  assert.deepEqual(unsupported('- Queues with retries', tag('Idempotency')), ['idempotency']);
});
