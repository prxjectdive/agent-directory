# decider/

The whole decision system: small questions with a fixed set of answers, answered by a
model in the browser. The site knows about exactly one file, `../decider-bridge.js`,
and nothing in this folder imports from outside it. If this folder is broken or
deleted, the site still runs and every decision takes its fallback.

**The engine is Bekko 68M** (`engines/bekko`, see its README). It loads when comms
turn on and unloads when they turn off, never on phones or iPads. Its one user is
`comms/stt/name-sense.js`.

```
index.js                 entry point, load/unload lifecycle, engine choice
decision.js              what a valid question is, and when an answer counts
runner.js                queue and batching
engines/bekko/           Bekko 68M
engines/none/            no model: import it in index.js and everything takes its fallback
```

## Linking a system

It is the same three steps for every system.

**1. Connect**, under the system's own name.

```js
import { decider } from './decider-bridge.js';      // relative to the site root
const decisions = decider.connect('chat');
```

**2. Define**, once, when the module loads. It is fine to do this before the decider
has started.

```js
const diveSense = decisions.define('dive-sense', {
    instructions: 'Is "dive" used as a name in this message?',
    options: {
        name: '"dive" is a name: someone or something called Dive',
        word: '"dive" is an ordinary word meaning diving: jumping into water, dropping down or going deep into something',
    },
    fallback: 'name',
});
```

**3. Ask.**

```js
const { value } = await diveSense(text);
if (value === 'name') { /* ... */ }
```

A system that can't import from the site, like `comms/`, skips the import. The site
puts `decider: decider.connect('comms')` in that system's host, the system uses
`host.decider.define(...)` from there, and the member gets a row in its README.

### The definition

| Field | Meaning |
|---|---|
| `instructions` | the question |
| `options` | for a choice, `{ label: description }`. For a score, the levels from lowest to highest |
| `fallback` | the value when there is no answer. Use what the code did before the decider, so having no model changes nothing. Default `null` |
| `type` | `'choice'` (default) or `'score'`. Yes/no is a choice with two options |
| `minConfidence` | below this it isn't an answer. Default 0.8. Set it from tests on the chosen model |
| `calibration` | optional `{ scale, bias: { label: number } }`, see Calibration |
| `timeoutMs` | how long the caller can wait, time in the queue included. Default 2000 |

### The answer

Asking always resolves `{ value, confidence, decided }` and never throws.

- `decided: true`: `value` is one of the labels.
- `decided: false`: `value` is the fallback and `confidence` is 0. That covers no
  model, still loading, unsure, too slow, cancelled and broken.

Pass `{ signal }` as the second argument to cancel.

### Rules for callers

- **The state is a string, and short.** Send the sentence in question, not the log.
  Small models take a few hundred tokens.
- **If a word appears twice, ask twice,** with the state marking which one is meant.
- **Questions about the same text should be asked together** (`Promise.all`). They
  share engine calls, up to the engine's `maxQuestions`. Whether that is faster
  depends on the model.
- **Asking is async.** After the await, don't read `activeAgentId` to decide where the
  result goes.
- **A decision is never a security check.** It runs in the visitor's browser, on text
  the visitor or the LLM wrote.

## Crashes

An engine that reports itself lost, or ignores a cancel, is unloaded and loaded again
once. Meanwhile the status is `loading` and every decision takes its fallback. A
second loss leaves it `failed` until the site unloads and loads it, which comms off
and on does. A call that fails by itself is only no answer, and doesn't reload.

## Adding a model

1. Add `engines/<name>/engine.js` exporting `createEngine()`, which returns:
   - `load({ isMobile, signal, onProgress, onLost })`: resolves when ready. Aborting `signal`
     must drop any download. Reject with `code: 'UNSUPPORTED'` if this browser can
     never run it. Report downloads through `onProgress({ loaded, total })`. If it dies
     after that, call `onLost(reason)`: the decider replaces it (see Crashes).
   - `decide({ state, questions }, { signal })`: resolves one entry per question, in
     the same order. An entry is the probability of each option, in the order given
     and adding up to 1, or `null` for no answer.
     - A question is `{ id, type, instructions, options }`, and `options` is a list
       of `{ label, description }`. Turning that into the model's own format happens
       inside the engine.
     - If the input doesn't fit the model, return `null`. Never cut it quietly.
     - Run inference in a worker. On the main thread it freezes the page, and the
       deadlines can't fire.
     - Aborting `signal` must settle the call within 5 seconds, or the engine counts
       as lost.
     - No requests. The text never leaves the browser.
   - `maxQuestions` (optional): the most questions one `decide` gets, 16 at most and
     by default. A call's answers all arrive when it ends, so set 1 if the model
     gains nothing from sharing. Then a deadline only loses what hasn't finished.
   - `unload()`: frees everything. It can arrive during a load or a decide. Each load
     gets a new engine, so one never has to load twice.
2. Change the engine import in `index.js`.
3. Update the CSP (below).
4. Check when the site calls `decider.load()` (`comms-changed` in `boot.js`) still
   suits its size. Refit every decision's calibration.
5. If the engine stores files, name its cache `prxjectdive-decider-<name>` so FAILSAFE
   removes it.

## Calibration

A model can lean toward one answer. Calibration corrects that for one decision, after
the model answers and before `minConfidence`: each option's log probability is
multiplied by `scale` (how much to trust the model's certainty), that option's `bias`
is added (which way to push), and the result is turned back into probabilities.

Fit it on labeled lines and check it on lines it wasn't fitted on. It only holds for
the model and exact wording it was fitted on: refit when either changes.

## Fine-tuning

`decider.list()` returns every registered decision with the exact instructions and
options the engine receives. Build training data from that, so a model is tuned on
the wording it will be asked. Changing that wording later means testing again.

Nothing here records what it is asked.

## Replacing everything

`index.js` must export `createDecider(host)`, returning:

| Method | Meaning |
|---|---|
| `register(spec)` | a definition as written, plus its `id` (`<system>.<name>`). Throw if it is invalid |
| `decide(id, state, { signal })` | resolves `{ value, confidence }`, or `null` for no answer |
| `load({ onProgress })` | resolves `true` once ready |
| `unload()` | free the model |
| `status()` | `'off'`, `'loading'`, `'ready'` or `'failed'` |
| `list()` | every registered decision |

`host` is everything the decider can use from the site (built in `boot.js`):

| Member | Meaning |
|---|---|
| `isMobile()` | phone, iPad or mobile layout |

It has no log on purpose. A system log line can set off a VALA breadcrumb, which is
an API request, and the decider exists to save those.

## The one thing that can't live here: CSP

The policy has to be in `index.html`. A model needs `worker-src 'self'` and its
download host in connect-src, redirect hosts included, as Bekko has today. `'wasm-unsafe-eval'` is only for WASM on the main thread. A worker doesn't
inherit the page's policy, so do downloads outside it, where connect-src applies.

GitHub won't take a file over 100 MB, and Pages has a soft limit of about 100 GB a
month, so plan where the weights are hosted.

## Third-party code

`engines/bekko/format.js` follows the author's MIT browser runtime, see the LICENSE
beside it. Its runtime is in `engines/bekko/vendor/` with both licenses.
