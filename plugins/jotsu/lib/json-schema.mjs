// The subset of JSON Schema 2020-12 the plan schemas use, so the validator needs no dependencies:
// type, const (primitives), enum, required, properties, additionalProperties: false, items, minItems, minLength,
// pattern and $ref to "#/$defs/..." or "<file>#/$defs/..." within the registry (keywords beside $ref are not
// applied). Any other keyword, or additionalProperties other than false, is an error.

const SUPPORTED = new Set(['$schema', '$id', '$defs', '$ref', 'title', 'description', 'type', 'const', 'enum', 'required',
    'properties', 'additionalProperties', 'items', 'minItems', 'minLength', 'pattern']);

/** Returns "<path>: <message>" errors for `value` against the registry's schema named `file`. */
export function validateSchema(registry, file, value) {
    const errors = [];
    check(registry, file, registry[file], value, '', errors);
    return errors;
}

function check(registry, file, schema, value, path, errors) {
    for (const key of Object.keys(schema)) if (!SUPPORTED.has(key)) throw new Error(`${file}: unsupported schema keyword ${key}`);
    if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) {
        throw new Error(`${file}: additionalProperties must be false`);
    }
    if (schema.$ref) {
        const [target, pointer] = schema.$ref.split('#');
        const targetFile = target || file;
        const resolved = pointer.split('/').filter(Boolean).reduce((node, part) => node?.[part], registry[targetFile]);
        if (!resolved) throw new Error(`${file}: unresolved $ref ${schema.$ref}`);
        return check(registry, targetFile, resolved, value, path, errors);
    }
    const at = path || '(root)';
    if ('const' in schema && value !== schema.const) return errors.push(`${at}: must be ${JSON.stringify(schema.const)}`);
    if (schema.enum && !schema.enum.includes(value)) {
        return errors.push(`${at}: must be one of ${schema.enum.join(', ')} (found ${JSON.stringify(value)})`);
    }
    if (schema.type) {
        const types = [schema.type].flat();
        if (!matchesType(types, value)) return errors.push(`${at}: must be ${types.join(' or ')} (found ${typeOf(value)})`);
    }
    if (typeof value === 'string') {
        if (schema.minLength !== undefined && value.length < schema.minLength) {
            errors.push(schema.minLength === 1 ? `${at}: must not be empty` : `${at}: needs at least ${schema.minLength} characters`);
        }
        if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) errors.push(`${at}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
    }
    if (Array.isArray(value)) {
        if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${at}: needs at least ${schema.minItems} item(s)`);
        if (schema.items) value.forEach((item, index) => check(registry, file, schema.items, item, `${path}[${index}]`, errors));
    }
    if (typeOf(value) === 'object') {
        for (const name of schema.required ?? []) if (!Object.hasOwn(value, name)) errors.push(`${at}: missing required field ${name}`);
        for (const [name, item] of Object.entries(value)) {
            const child = path ? `${path}.${name}` : name;
            if (schema.properties && Object.hasOwn(schema.properties, name)) check(registry, file, schema.properties[name], item, child, errors);
            else if (schema.additionalProperties === false) errors.push(`${child}: is not an allowed field`);
        }
    }
}

function typeOf(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    if (Number.isInteger(value)) return 'integer';
    return typeof value;
}

/** An integer is also a number, as JSON Schema defines them. */
function matchesType(types, value) {
    const actual = typeOf(value);
    return types.includes(actual) || (actual === 'integer' && types.includes('number'));
}
