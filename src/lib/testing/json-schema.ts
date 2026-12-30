import Ajv, { type ErrorObject } from 'ajv';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';

/** Validates with draft 2020-12 when the schema declares it, otherwise draft-07. */
export function validateJsonSchema(schema: any, data: unknown): { valid: boolean; errors: string[] } {
  const Engine = /2020-12|2019-09/.test(String(schema?.$schema || '')) ? Ajv2020 : Ajv;
  const ajv = new Engine({ allErrors: true, strict: false, validateSchema: false });
  addFormats(ajv as any);
  const validate = ajv.compile(schema);
  const valid = validate(data) as boolean;
  const errors = ((validate.errors || []) as ErrorObject[])
    .slice(0, 20)
    .map((e) => `${e.instancePath || '$'} ${e.message}${e.params && 'additionalProperty' in e.params ? ` (${e.params.additionalProperty})` : ''}`);
  return { valid, errors };
}

/** Infers a draft-07 schema from a sample. Array items are merged so optional fields are detected. */
export function inferJsonSchema(sample: unknown): any {
  return { $schema: 'http://json-schema.org/draft-07/schema#', ...infer(sample) };
}

function infer(value: any): any {
  if (value === null) return { type: 'null' };
  if (Array.isArray(value)) return { type: 'array', ...(value.length ? { items: value.map(infer).reduce(merge) } : {}) };
  switch (typeof value) {
    case 'object': {
      const properties = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, infer(v)]));
      return { type: 'object', properties, required: Object.keys(properties) };
    }
    case 'number':
      return { type: Number.isInteger(value) ? 'integer' : 'number' };
    case 'boolean':
      return { type: 'boolean' };
    default:
      if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(value)) return { type: 'string', format: 'date-time' };
      if (/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) return { type: 'string', format: 'uuid' };
      return { type: 'string' };
  }
}

function merge(a: any, b: any): any {
  if (a.type === 'object' && b.type === 'object') {
    const properties = { ...a.properties };
    for (const [k, v] of Object.entries(b.properties)) properties[k] = properties[k] ? merge(properties[k], v) : v;
    return { type: 'object', properties, required: a.required.filter((k: string) => b.required.includes(k)) };
  }
  if (a.type === 'array' && b.type === 'array') {
    const items = a.items && b.items ? merge(a.items, b.items) : a.items || b.items;
    return { type: 'array', ...(items ? { items } : {}) };
  }
  if (a.type === b.type) return a.format === b.format ? a : { type: a.type };
  const types = [...new Set([a.type, b.type].flat())];
  if (types.includes('number')) types.splice(0, types.length, ...types.filter((t) => t !== 'integer'));
  // Keep the structural side (object/array keywords) so nullable objects stay validated.
  const structured = [a, b].find((s) => s.properties || s.items) || {};
  return { ...structured, type: types.length === 1 ? types[0] : types };
}
