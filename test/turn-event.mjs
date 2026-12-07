// Checks an event against oracle-hub's turn-event.v1.json (D151). The copy in fixtures/ is from oracle-hub commit
// 564c0d4 (contracts/schemas/turn-event.v1.json); refresh it when that file changes.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

const schema = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'turn-event.v1.json'), 'utf8'));
// ajv has no date-time format without ajv-formats, which fleet does not depend on: RFC 3339, checked here instead.
// strictRequired is ajv's lint of how a schema is written, not of events: it rejects the schema's own allOf if/then
// requires, which are standard JSON Schema. Validation itself is the same either way.
const validate = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, validateFormats: false }).compile(schema);
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

// The schema's errors for this event, as text; empty when it passes.
export function turnEventErrors(event) {
  const errors = validate(event) ? [] : validate.errors.map((e) => `${e.instancePath || '/'} ${e.message} ${JSON.stringify(e.params)}`);
  if (typeof event?.emitted_at === 'string' && (!DATE_TIME.test(event.emitted_at) || Number.isNaN(Date.parse(event.emitted_at)))) errors.push(`/emitted_at is not a date-time: ${event.emitted_at}`);
  return errors;
}
