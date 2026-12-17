// ============================================================================
// DECISION — what a valid question is, and when an answer counts
// ============================================================================
// Knows nothing about agents, the site or the model.
const MIN_CONFIDENCE = 0.8;
const SUM_TOLERANCE  = 0.02;
const FLOOR          = 1e-6;    // a probability of 0 has no logarithm

const isText = (value) => typeof value === 'string' && value.trim() !== '';

// A choice is { label: description }. A score is its levels, lowest first.
function readOptions(type, options) {
    if (type === 'choice' && options && typeof options === 'object' && !Array.isArray(options)) {
        return Object.entries(options).map(([label, description]) => ({ label, description }));
    }
    if (type === 'score' && Array.isArray(options)) {
        return options.map(label => ({ label, description: label }));
    }
    return [];
}

// Corrects a model's lean on one decision without touching the model. Each option's
// log probability is multiplied by `scale`, then that option's `bias` is added.
function readCalibration(calibration, labels, fail) {
    if (calibration === undefined) return null;
    const { scale = 1, bias = {} } = calibration ?? {};
    if (!(Number.isFinite(scale) && scale > 0)) fail('calibration.scale must be above 0.');
    for (const [label, value] of Object.entries(bias)) {
        if (!labels.includes(label) || !Number.isFinite(value)) fail(`calibration.bias.${label} must be a number for one of the options.`);
    }
    return Object.freeze({ scale, bias: Object.freeze({ ...bias }) });
}

function calibrate(values, options, { scale, bias }) {
    const logs = values.map((p, i) => scale * Math.log(Math.max(p, FLOOR)) + (Object.hasOwn(bias, options[i].label) ? bias[options[i].label] : 0));
    const max  = Math.max(...logs);
    const exp  = logs.map(x => Math.exp(x - max));
    const sum  = exp.reduce((a, b) => a + b, 0);
    return exp.map(x => x / sum);
}

export function createDecision({ id, type = 'choice', instructions, options, minConfidence = MIN_CONFIDENCE, calibration }) {
    const fail = (message) => { throw new Error(`${id}: ${message}`); };
    if (type !== 'choice' && type !== 'score') fail("type must be 'choice' or 'score'.");
    if (!isText(instructions)) fail('instructions are missing.');

    const list = readOptions(type, options);
    if (list.length < 2 || !list.every(o => isText(o.label) && isText(o.description))) {
        fail('options must be at least two, all text: { label: description } for a choice, [levels] for a score.');
    }
    if (new Set(list.map(o => o.label)).size !== list.length) fail('options repeat.');
    if (!(minConfidence > 0 && minConfidence <= 1)) fail('minConfidence must be above 0 and no more than 1.');

    const question = Object.freeze({ id, type, instructions, options: Object.freeze(list.map(Object.freeze)) });
    return Object.freeze({ question, minConfidence, calibration: readCalibration(calibration, list.map(o => o.label), fail) });
}

// null when the model isn't sure enough. Throws when it broke the contract.
export function readAnswer({ question, minConfidence, calibration }, probabilities) {
    const raw   = Array.from(probabilities);
    const valid = raw.length === question.options.length
        && raw.every(p => Number.isFinite(p) && p >= 0 && p <= 1)
        && Math.abs(raw.reduce((sum, p) => sum + p, 0) - 1) <= SUM_TOLERANCE;
    if (!valid) throw new Error(`${question.id}: the engine must return one probability per option, adding up to 1.`);

    const values     = calibration ? calibrate(raw, question.options, calibration) : raw;
    const confidence = Math.max(...values);
    if (confidence < minConfidence) return null;
    return { value: question.options[values.indexOf(confidence)].label, confidence };
}
