import { test } from 'node:test';
import assert from 'node:assert/strict';
import { postingOfFormUrl } from '../lib/form-posting-url.mjs';

test('a form address gives the posting one step up, without its query', () => {
  assert.equal(postingOfFormUrl('https://example-co.jobs.personio.de/job/123/apply?language=en&src=x#top'), 'https://example-co.jobs.personio.de/job/123');
  assert.equal(postingOfFormUrl('https://jobs.ashbyhq.com/example/123/application'), 'https://jobs.ashbyhq.com/example/123');
  assert.equal(postingOfFormUrl('https://careers.example.com/jobs/123-engineer/applications/new/'), 'https://careers.example.com/jobs/123-engineer');
});

test('any other address gives nothing', () => {
  for (const u of ['https://example.com/job/123', 'https://example.com/apply', 'https://example.com/jobs/how-to-apply', 'https://example.com/job?next=/apply', 'file:///job/1/apply', 'nonsense', '']) assert.equal(postingOfFormUrl(u), '', u);
});
