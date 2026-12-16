#!/usr/bin/env node
/**
 * Keep the API v1 reference equal to the contract db-svc releases.
 *
 * db-svc generates and commits `openapi/v1.json`; this script is the only
 * writer of its copy here, `api-reference/v1/openapi.json`, from which
 * Mintlify builds the endpoint pages. Its one change is presentation, a
 * Mintlify tag on an operation:
 *   - "Beta" when db-svc marks it `x-stability-level: beta`;
 *   - "Enterprise coming soon" when the contract Enterprise serves lacks it.
 * Both together read "Beta · Enterprise coming soon".
 *
 * Usage:
 *   node scripts/sync-v1-openapi.mjs <source> --release <tag> --commit <sha>
 *   node scripts/sync-v1-openapi.mjs --enterprise <source> --release <tag> --commit <sha>
 *   node scripts/sync-v1-openapi.mjs --check [source] [--enterprise <source>]
 *
 * Take each source from the commit confirmed serving that environment, never latest/main:
 *   git -C ../phonely-db-svc show <commit>:openapi/v1.json > /tmp/v1.json
 *   node scripts/sync-v1-openapi.mjs /tmp/v1.json --release v0.231.1 --commit <sha>
 *
 * The first form copies the US production contract. The second records which
 * operations Enterprise serves and re-renders the existing copy; the two
 * environments update independently. Until an Enterprise record exists, no
 * Enterprise tag is rendered.
 *
 * `--check` validates formatting, tags and recorded provenance without a network.
 * Given sources fetched at the recorded commits, it also compares the copy and the
 * Enterprise record with them. The API updater must run that stronger check.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const COPY = 'api-reference/v1/openapi.json';
export const SOURCE = 'api-reference/v1/source.json';
export const AVAILABILITY = 'api-reference/v1/availability.json';
export const BETA_TAG = 'Beta';
export const ENTERPRISE_TAG = 'Enterprise coming soon';
const REPOSITORY = 'phonely-ai/phonely-db-svc';
const HTTP_METHODS = new Set(['get', 'put', 'post', 'patch', 'delete', 'options', 'head', 'trace']);

function operations(spec) {
  return Object.entries(spec.paths).flatMap(([path, pathItem]) => Object.entries(pathItem)
    .filter(([method]) => HTTP_METHODS.has(method))
    .map(([method, operation]) => ({ key: `${method.toUpperCase()} ${path}`, operation })));
}

function contract(spec) {
  if (!spec || !/^3\./.test(spec.openapi ?? '') || !spec.paths || !Object.keys(spec.paths).length ||
      !Object.keys(spec.paths).every((path) => path.startsWith('/v1/'))) {
    throw new Error('Expected db-svc’s customer /v1 OpenAPI document.');
  }
  const copy = structuredClone(spec);
  for (const { operation } of operations(copy)) delete operation['x-mint'];
  return copy;
}

/** Operations a contract serves, as sorted `METHOD /path` keys. */
export function operationKeys(spec) {
  return operations(contract(spec)).map(({ key }) => key).sort();
}

/**
 * The one allowed transformation of the generated customer contract.
 * `availability` is the Enterprise record; without one, no Enterprise tag is rendered.
 */
export function render(spec, availability) {
  const copy = contract(spec);
  const enterprise = availability && new Set(availability.enterprise.operations);
  for (const { key, operation } of operations(copy)) {
    const tags = [];
    if (operation['x-stability-level'] === 'beta') tags.push(BETA_TAG);
    if (enterprise && !enterprise.has(key)) tags.push(ENTERPRISE_TAG);
    if (tags.length) operation['x-mint'] = { metadata: { tag: tags.join(' · ') } };
  }
  return `${JSON.stringify(copy, null, 2)}\n`;
}

export function contractHash(spec) {
  return createHash('sha256').update(JSON.stringify(contract(spec))).digest('hex');
}

function identity(release, commit) {
  if (!/^v\d+\.\d+\.\d+$/.test(release ?? '') || !/^[a-f0-9]{40}$/.test(commit ?? '')) {
    throw new Error('A production release tag and its full immutable commit are required.');
  }
}

export function sourceRecord(spec, release, commit) {
  identity(release, commit);
  return { schemaVersion: 1, repository: REPOSITORY, release, commit, contractSha256: contractHash(spec) };
}

/** Which operations the contract confirmed serving Enterprise contains. */
export function availabilityRecord(spec, release, commit) {
  identity(release, commit);
  return { schemaVersion: 1, repository: REPOSITORY, enterprise: { release, commit, operations: operationKeys(spec) } };
}

function sameJson(actual, expected) {
  return JSON.stringify(actual) === JSON.stringify(expected);
}

/** The Enterprise record is well formed and, given its fetched source, matches it. */
export function verifyAvailability(availability, upstream) {
  const enterprise = availability?.enterprise;
  if (!enterprise || !Array.isArray(enterprise.operations)) {
    throw new Error('The Enterprise availability record is malformed.');
  }
  identity(enterprise.release, enterprise.commit);
  const keys = enterprise.operations;
  const wellFormed = { schemaVersion: 1, repository: REPOSITORY, enterprise: {
    release: enterprise.release, commit: enterprise.commit,
    operations: [...new Set(keys.filter((key) => typeof key === 'string'))].sort(),
  } };
  if (!keys.length || !sameJson(availability, wellFormed)) {
    throw new Error('The Enterprise availability record is malformed.');
  }
  if (upstream !== undefined && !sameJson(keys, operationKeys(upstream))) {
    throw new Error('The Enterprise availability record differs from its fetched upstream contract.');
  }
}

/** Provenance describes the copy, not a mutable "latest deployment" pointer. */
export function verifyCopy(copy, record, upstream, availability) {
  const spec = JSON.parse(copy);
  const expectedRecord = sourceRecord(spec, record.release, record.commit);
  if (Object.keys(record).length !== Object.keys(expectedRecord).length ||
      Object.entries(expectedRecord).some(([key, value]) => record[key] !== value)) {
    throw new Error('The API reference and its recorded source do not match.');
  }
  if (availability !== undefined) verifyAvailability(availability);
  if (render(spec, availability) !== copy) {
    throw new Error('Regenerate the API reference formatting and tags.');
  }
  if (upstream !== undefined &&
      (render(upstream, availability) !== copy || contractHash(upstream) !== record.contractSha256)) {
    throw new Error('The API reference differs from its fetched upstream contract.');
  }
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function readAvailability() {
  return existsSync(AVAILABILITY) ? readJson(AVAILABILITY) : undefined;
}

function write(file, value) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function parse(args) {
  const options = { check: false };
  let source;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--check' && i === 0) options.check = true;
    else if (['--enterprise', '--release', '--commit'].includes(arg) && args[i + 1] !== undefined &&
             !args[i + 1].startsWith('-') && options[arg.slice(2)] === undefined) options[arg.slice(2)] = args[++i];
    else if (!arg.startsWith('-') && source === undefined && options.enterprise === undefined &&
             options.release === undefined) source = arg;
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  return { ...options, source };
}

const USAGE = [
  'Usage:',
  '  sync-v1-openapi.mjs <upstream-file> --release <tag> --commit <sha>',
  '  sync-v1-openapi.mjs --enterprise <upstream-file> --release <tag> --commit <sha>',
  '  sync-v1-openapi.mjs --check [upstream-file] [--enterprise <upstream-file>]',
].join('\n');

function main(args) {
  const { check, source, enterprise, release, commit } = parse(args);
  if (check) {
    if (release !== undefined || commit !== undefined) throw new Error(USAGE);
    const availability = readAvailability();
    if (enterprise !== undefined) {
      if (availability === undefined) throw new Error('No Enterprise availability record to compare.');
      verifyAvailability(availability, readJson(enterprise));
    }
    verifyCopy(readFileSync(COPY, 'utf8'), readJson(SOURCE), source && readJson(source), availability);
    const compared = [source && 'its upstream contract', enterprise && 'the Enterprise contract'].filter(Boolean);
    console.log(compared.length
      ? `API reference matches ${compared.join(' and ')}.`
      : 'API reference, source record and Enterprise availability are consistent.');
    return;
  }
  if (release === undefined || commit === undefined || (source === undefined) === (enterprise === undefined)) {
    throw new Error(USAGE);
  }
  if (enterprise !== undefined) {
    const availability = availabilityRecord(readJson(enterprise), release, commit);
    writeFileSync(COPY, render(JSON.parse(readFileSync(COPY, 'utf8')), availability));
    write(AVAILABILITY, availability);
    console.log('Wrote the Enterprise availability record and re-rendered the API reference.');
    return;
  }
  const upstream = readJson(source);
  const rendered = render(upstream, readAvailability());
  const record = sourceRecord(upstream, release, commit);
  writeFileSync(COPY, rendered);
  write(SOURCE, record);
  console.log('Wrote the API reference and its source record.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
