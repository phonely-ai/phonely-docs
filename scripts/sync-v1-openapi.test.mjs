import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  availabilityRecord, contractHash, operationKeys, render, sourceRecord, verifyAvailability, verifyCopy,
} from './sync-v1-openapi.mjs';

const commit = 'a'.repeat(40);
const spec = () => ({ openapi: '3.1.0', paths: {
  '/v1/agents': { get: { operationId: 'list_agents', 'x-stability-level': 'stable' } },
  '/v1/agents/{id}/settings': { patch: { operationId: 'update_settings', 'x-stability-level': 'beta' } },
} });

test('renders only Beta presentation, without mutating the source', () => {
  const upstream = spec();
  const before = structuredClone(upstream);
  const output = JSON.parse(render(upstream));
  assert.deepEqual(output.paths['/v1/agents/{id}/settings'].patch['x-mint'], { metadata: { tag: 'Beta' } });
  delete output.paths['/v1/agents/{id}/settings'].patch['x-mint'];
  assert.deepEqual(output, upstream);
  assert.deepEqual(upstream, before);
});

test('an upstream contract change is rejected even when the copy is internally consistent', () => {
  const upstream = spec();
  const copy = render(upstream);
  const record = sourceRecord(upstream, 'v0.231.1', commit);
  verifyCopy(copy, record, upstream);
  const changed = spec();
  changed.paths['/v1/agents'].get.description = 'Changed contract';
  assert.throws(() => verifyCopy(copy, record, changed), /differs from/);
});

test('detects tampered copy, source hash and identity metadata', () => {
  const upstream = spec();
  const record = sourceRecord(upstream, 'v0.231.1', commit);
  assert.throws(() => verifyCopy(render(upstream), { ...record, contractSha256: '0'.repeat(64) }), /do not match/);
  assert.throws(() => verifyCopy(render(upstream), { ...record, repository: 'other/repo' }), /do not match/);
  assert.throws(() => verifyCopy(render(upstream), { ...record, commit: 'main' }), /immutable commit/);
  const changed = spec();
  changed.paths['/v1/agents'].get.description = 'Tampered';
  assert.throws(() => verifyCopy(render(changed), record), /do not match/);
});

test('removes stale Beta badges and rejects formatting-only copy edits', () => {
  const upstream = spec();
  upstream.paths['/v1/agents'].get['x-mint'] = { metadata: { tag: 'Beta' } };
  const rendered = render(upstream);
  assert.equal(JSON.parse(rendered).paths['/v1/agents'].get['x-mint'], undefined);
  const record = sourceRecord(upstream, 'v0.231.1', commit);
  assert.throws(() => verifyCopy(rendered.trim(), record), /formatting/);
});

test('an older confirmed source is a valid rollback snapshot, not a reversed review cursor', () => {
  const older = spec();
  const record = sourceRecord(older, 'v0.230.0', 'b'.repeat(40));
  verifyCopy(render(older), record, older);
});

test('rejects non-v1 documents and empty contracts', () => {
  assert.throws(() => render({ openapi: '3.1.0', paths: { '/public/agents': {} } }), /customer/);
  assert.throws(() => render({ openapi: '3.1.0', paths: {} }), /customer/);
});

test('formatting and Mint presentation do not change the canonical contract hash', () => {
  const upstream = spec();
  assert.equal(contractHash(upstream), contractHash(JSON.parse(render(upstream))));
  assert.equal(contractHash(upstream), contractHash(JSON.parse(JSON.stringify(upstream, null, 4))));
});

const enterpriseCommit = 'c'.repeat(40);
const tagOf = (rendered, path, method) => JSON.parse(rendered).paths[path][method]['x-mint']?.metadata.tag;

test('tags operations the Enterprise contract lacks, and only those', () => {
  const us = spec();
  us.paths['/v1/calls'] = { get: { operationId: 'list_calls', 'x-stability-level': 'stable' } };
  const enterprise = spec();
  const rendered = render(us, availabilityRecord(enterprise, 'v0.230.0', enterpriseCommit));
  assert.equal(tagOf(rendered, '/v1/calls', 'get'), 'Enterprise coming soon');
  assert.equal(tagOf(rendered, '/v1/agents', 'get'), undefined);
  assert.equal(tagOf(rendered, '/v1/agents/{id}/settings', 'patch'), 'Beta');
});

test('a Beta operation Enterprise lacks carries both in its one tag', () => {
  const enterprise = spec();
  delete enterprise.paths['/v1/agents/{id}/settings'];
  const rendered = render(spec(), availabilityRecord(enterprise, 'v0.230.0', enterpriseCommit));
  assert.equal(tagOf(rendered, '/v1/agents/{id}/settings', 'patch'), 'Beta · Enterprise coming soon');
});

test('availability is per method, and Enterprise-only operations are not added', () => {
  const us = spec();
  us.paths['/v1/agents'].post = { operationId: 'create_agent' };
  const enterprise = spec();
  enterprise.paths['/v1/numbers'] = { get: { operationId: 'list_numbers' } };
  const availability = availabilityRecord(enterprise, 'v0.230.0', enterpriseCommit);
  assert.deepEqual(availability.enterprise.operations, ['GET /v1/agents', 'GET /v1/numbers', 'PATCH /v1/agents/{id}/settings']);
  const rendered = render(us, availability);
  assert.equal(tagOf(rendered, '/v1/agents', 'post'), 'Enterprise coming soon');
  assert.equal(tagOf(rendered, '/v1/agents', 'get'), undefined);
  assert.equal(JSON.parse(rendered).paths['/v1/numbers'], undefined);
});

test('without an Enterprise record no Enterprise tag is rendered', () => {
  assert.equal(render(spec()), render(spec(), undefined));
  assert.equal(tagOf(render(spec()), '/v1/agents', 'get'), undefined);
});

test('the copy must reflect the recorded Enterprise availability', () => {
  const us = spec();
  const record = sourceRecord(us, 'v0.231.1', commit);
  const enterprise = spec();
  delete enterprise.paths['/v1/agents'];
  const availability = availabilityRecord(enterprise, 'v0.230.0', enterpriseCommit);
  verifyCopy(render(us, availability), record, us, availability);
  assert.throws(() => verifyCopy(render(us), record, us, availability), /Regenerate/);
  assert.throws(() => verifyCopy(render(us, availability), record, us), /Regenerate/);
});

test('Enterprise tags do not change the canonical contract hash', () => {
  const enterprise = spec();
  delete enterprise.paths['/v1/agents'];
  const rendered = render(spec(), availabilityRecord(enterprise, 'v0.230.0', enterpriseCommit));
  assert.equal(contractHash(JSON.parse(rendered)), contractHash(spec()));
});

test('rejects malformed or stale Enterprise records', () => {
  const enterprise = spec();
  const availability = availabilityRecord(enterprise, 'v0.230.0', enterpriseCommit);
  verifyAvailability(availability, enterprise);
  const changed = spec();
  changed.paths['/v1/calls'] = { get: {} };
  assert.throws(() => verifyAvailability(availability, changed), /differs from/);
  const unsorted = structuredClone(availability);
  unsorted.enterprise.operations.reverse();
  assert.throws(() => verifyAvailability(unsorted), /malformed/);
  const empty = structuredClone(availability);
  empty.enterprise.operations = [];
  assert.throws(() => verifyAvailability(empty), /malformed/);
  assert.throws(() => verifyAvailability({ ...availability, repository: 'other/repo' }), /malformed/);
  assert.throws(() => verifyAvailability({ ...availability, extra: true }), /malformed/);
  assert.throws(() => verifyAvailability({ ...availability, enterprise: { ...availability.enterprise, commit: 'main' } }),
    /immutable commit/);
  assert.throws(() => availabilityRecord(enterprise, 'latest', enterpriseCommit), /immutable commit/);
  assert.deepEqual(operationKeys(enterprise), availability.enterprise.operations);
});
