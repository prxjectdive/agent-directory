# comms/

The whole voice system. The site knows about exactly one file, `../comms-bridge.js`,
and nothing in this folder imports from outside it. If this folder is broken or
deleted, the site still runs and `/comms enable` reports "Voice link unavailable."

```
index.js                 entry point, on/off lifecycle, engine choice
voices.js                each agent's voice and detune
ui.js, comms.css         the comm module
push-to-talk.js          hold to record, release to transcribe and send
tts/speaker.js           queue and playback
tts/speech-text.js       what gets said aloud
tts/radio-effect.js      the radio sound
tts/supertonic/          local TTS engine
stt/transcript-text.js   what gets sent: tags removed, agent names fixed
stt/fish/                Transcribe 2 Pro on OpenRouter
```

## Replacing just the voice

1. Add `tts/<name>/engine.js` exporting `createTTSEngine()`, which returns:
   - `load({ isMobile, onStatus })`: resolves when ready. Reject with
     `code: 'UNSUPPORTED'` if this browser can never run it.
   - `generate(text, voice)`: resolves `{ audio: Float32Array, samplingRate }`,
     or `null` if it was cancelled.
   - `unload()`: cancels any line in flight and frees everything. `load` must
     work again afterward.
2. Change the TTS import in `index.js`. If the engine needs something from the
   site (an endpoint, for example), add it to `host` in `chat.js` and pass it in
   there.
3. Put the new engine's voice ids in `voices.js`.
4. Delete the old engine folder and update the CSP (below).

Speech-to-text works the same way through `createSTTEngine({ send })`, which returns:

- `load()`: resolves when ready.
- `record({ signal })`: resolves `{ stop }` once the mic is recording. `stop()`
  releases the mic and resolves the raw transcript, `''` if there was nothing to
  send. Aborting `signal` must release the mic and drop any request at any point.
  Reject with `code: 'DENIED'` or `code: 'UNSUPPORTED'` where that's the reason.
- `unload()`: frees everything.

`send` is `host.requestTranscription`. It is specific to OpenRouter and the
Worker's `/stt` route; a local engine ignores it. The Worker sets its own model, so
changing the cloud model means changing it there too and redeploying.

## Replacing everything

`index.js` must export `createComms(host)`, returning:

| Method | Meaning |
|---|---|
| `setEnabled(on)` | turn comms on or off |
| `isEnabled()` | synchronous boolean |
| `setBusy(busy)` | a reply is in flight |
| `speak(agentId, text)` | queue a line |
| `stopSpeaking()` | drop the queue and stop playback |

`host` is everything comms can use from the site (built in `chat.js`):

| Member | Meaning |
|---|---|
| `mount` | the empty element comms may fill |
| `log(message, type)` | system log |
| `isMobile()` | layout and device check |
| `isBusy()` | a reply is in flight |
| `announce(enabled)` | write the on/off line into the chat |
| `dictation.begin()` | start a voice message for the agent on screen, or `null` if none can start. Returns the five calls below |
| `.listening()`, `.transcribing()` | placeholder for that stage |
| `.send(text)` | send to that agent, even if the operator has left. Never runs a command |
| `.fail(reason)` | show the reason in that agent's chat |
| `.cancel()` | end it without sending |
| `requestTranscription(body, signal)` | POST to OpenRouter or the Worker, resolves the `Response`. The site adds any key |

Scope every CSS selector under `#comms-root`.

## The one thing that can't live here: CSP

The policy has to be in `index.html`. These entries exist only for comms:

| Entry | Directive | Needed by |
|---|---|---|
| `'wasm-unsafe-eval'` | script-src | Supertonic |
| `https://cdn.jsdelivr.net` | script-src, connect-src | Supertonic |
| `https://cdn.jsdelivr.net` | worker-src | Supertonic |
| `blob:` | worker-src | speech runtimes |
| `https://huggingface.co`, `https://*.hf.co` | connect-src | Supertonic |

Speech-to-text needs no entries of its own: the Worker and OpenRouter are already
allowed for chat.

`blob:` in connect-src and img-src belongs to the 3D viewer. Leave it.

## Third-party code

| Path | Package | Version | License |
|---|---|---|---|
| `tts/supertonic/supertonic-helper.js` | Supertonic helper code | n/a | MIT (`SUPERTONIC-LICENSE`) |

`onnxruntime-web@1.27.0` is not vendored. The Supertonic worker imports it from
jsDelivr: the runtime and its WASM run to tens of megabytes, and the voice models
are a further ~380 MB from Hugging Face that can't be self-hosted here (GitHub
caps files at 100 MB), so vendoring it would not make voice independent. It is
version-pinned, and a pinned jsDelivr URL is immutable.
