# engines/bekko/

Decider engine for [Bekko System One v0 68M](https://huggingface.co/hotchpotch/bekko-system-one-v0-68m),
pinned to revision `ab7685f2`. `../../index.js` imports it.

```
engine.js     the contract: download, worker lifecycle
worker.js     hash check, storage and inference (CPU, see DEVICES in config.js)
format.js     the input format Bekko was trained on, and the size limits
config.js     pinned files, checksums, where they come from
LICENSE       MIT, for the parts of format.js that follow the author's browser runtime
vendor/       the runtime, with its licenses
```

## License

The model card assigns no license to the weights. Hugging Face's terms let users use,
reproduce, distribute and modify public repos "through our Services and
functionalities", which doesn't clearly reach other hosts. So this engine fetches
the author's files, unmodified, from the author's repo. **Don't copy the weights into
the site or onto another host, and don't ship tuned weights, until the license is
settled.**

## What it loads

| File in `vendor/` | Package | License |
|---|---|---|
| `ort.webgpu.min.mjs` | onnxruntime-web 1.30.0 | MIT |
| `ort-wasm-simd-threaded.asyncify.mjs` | onnxruntime-web 1.30.0 | MIT |
| `ort-wasm-simd-threaded.asyncify.wasm` (26.8 MB) | onnxruntime-web 1.30.0 | MIT |
| `tokenizers.min.mjs` | @huggingface/tokenizers 0.2.0 | Apache-2.0 |

- The model is 200 MB from Hugging Face. It's hash-checked, then kept in Cache Storage
  as `prxjectdive-decider-bekko`: Firefox's HTTP cache won't keep files over 50 MB.
  A stored copy that is damaged, the wrong size or unreadable is deleted, and the
  next load downloads it again. The worker has to start before anything downloads,
  since it does the storing.
- CSP: `worker-src 'self'`, plus the model's repo and `https://*.hf.co` (the redirect)
  in connect-src. script-src stays `'self'`: a worker has its own policy, so WASM
  needs no exception. That is also why engine.js does the downloading.

## Behavior

- Each question is its own call (`maxQuestions: 1`), so a deadline keeps whatever
  finished before it.
- A crash is an uncaught worker error, or a failed question followed by a failed
  probe question. A worker killed without an error is only noticed when the next
  question ignores its cancel, about 7 seconds in. The caller still has its fallback
  at the deadline.
- Each question is its own pass, about 0.3 s for a short one on the CPU, measured on
  an i9-10850K. With the 2 second default deadline, don't ask more than a few at
  once.
- Too long is `null`, never cut. The limits are in `format.js`: instructions and
  text share 384 tokens on the CPU.
- A score returns a probability per level. The framework takes the likeliest, where
  Bekko's own score is the weighted average.

## Writing questions for it

Wording and calibration both matter, and the best wording differs per word. What has
won in testing: say who the word names, give the name option the ways a name gets used,
and give the word option its meanings or examples.

```js
instructions: 'Dive is an android who leads a team. Is "dive" used as their name in this message?',
options: {
    name: '"dive" is a name: a person who can be spoken to, asked about, liked or trusted, called Dive',
    'not a name': '"dive" is an ordinary word, as in a dive, to dive, dive in',
},
calibration: { scale: 4.151, bias: { name: -2.248 } },
```

It still leans toward the word, so **test every new decision on real lines before
anything relies on it.**
