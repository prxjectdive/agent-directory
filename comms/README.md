# comms/

The whole voice system. The site knows about exactly one file, `../comms-bridge.js`,
and nothing in this folder imports from outside it. If this folder is broken or
deleted, the site still runs and `/comms enable` reports "Voice link unavailable."

```
index.js                 entry point, on/off lifecycle, engine choice
voices/                  each agent's reference clip and what it says
voices.js                points each agent at its clip
ui.js, comms.css         the comm module
push-to-talk.js          hold to record (cuts off whoever is talking), release to send
tts/speaker.js           queue and playback
tts/speech-text.js       what gets said aloud
tts/spoken-names.js      code names as they are said, for TTS only
tts/radio-effect.js      the radio sound, and the static when an agent is cut off
tts/fish/                S3 Pro on OpenRouter, pronunciation and code filter
stt/transcript-text.js   what gets sent: tags removed, agent names fixed
stt/name-sense.js        then dive, skin, soul and midnight: the name or the word
                         (each judged by its own sentence)
stt/fish/                Transcribe 2 Pro on OpenRouter
```

## Swapping an agent's voice

Each agent has two files in `voices/`:

| File | What it is |
|---|---|
| `<agent>.mp3` | the reference clip: one speaker, dry (no radio effect), 10-30 seconds |
| `<agent>.txt` | exactly what the clip says, with no [direction] |

Replace the MP3 and keep its name. Edit the TXT only if the new clip says something
else. There is no code to change and no Worker deploy. After a push a swap can take
about 20 minutes to reach everyone (10 in GitHub Pages' cache, 10 in the Worker's).
With your own key the clip is also kept until you reload or disable comms.

The clips are leveled to about -23.5 LUFS with peaks under -1 dB. Level a new one
the same way, or that agent's reference will be louder or quieter than the rest.

The clip passes its delivery on to every line, so pick one at the character's resting
tone. These files are public, like the rest of the site.

On the default route the Worker reads these files from the live site, so local edits
to them are only heard with your own OpenRouter key.

A new agent needs both files, an entry in `voices.js` and one in the Worker's
`TTS_VOICES`.

## Replacing the TTS engine

1. Add `tts/<name>/engine.js` exporting `createTTSEngine({ send })`, which returns:
   - `load({ isMobile, onStatus })`: resolves when ready. Reject with
     `code: 'UNSUPPORTED'` if this browser can never run it.
   - `generate(speech, { voice, signal })`: resolves
     `{ audio: Float32Array, samplingRate }`, or `null` if it was cancelled or there
     was nothing to say. `voice` is what `voices.js` returns. Aborting `signal`
     must drop the request.
   - `speech` is a list of `{ text, tags }` in speaking order. `tags` is up to two
     delivery words for that point in the line, such as `['tense', 'whispering']`.
     An engine without direction ignores them and joins the texts.
   - Each `text` is already cleaned and has spoken names. Anything only this engine
     understands, like Fish's phoneme markers, is added inside the engine, and any
     such codes in the incoming text are removed first.
   - `unload()`: frees everything. Lines in flight are already cancelled through
     `signal` by then. `load` must work again afterward.
2. Change the TTS import in `index.js`. If the engine needs something from the
   site (an endpoint, for example), add it to `host` in `chat.js` and pass it in
   there.
3. If it doesn't clone from a clip, change what `voices.js` returns.
4. Delete the old engine folder, update the CSP (below) and the Worker's `/tts`.

Speech-to-text works the same way through `createSTTEngine({ send })`, which returns:

- `load()`: resolves when ready.
- `record({ signal })`: resolves `{ stop }` once the mic is recording. `stop()`
  releases the mic and resolves the raw transcript, `''` if there was nothing to
  send. Aborting `signal` must release the mic and drop any request at any point.
  Reject with `code: 'DENIED'` or `code: 'UNSUPPORTED'` where that's the reason.
- `unload()`: frees everything.

`send` is `host.requestTranscription`. It is specific to OpenRouter and the
Worker's `/stt` route. The Worker sets its own model, so changing the model means
changing it there too and redeploying.

## Replacing everything

`index.js` must export `createComms(host)`, returning:

| Method | Meaning |
|---|---|
| `setEnabled(on)` | turn comms on or off. Call it directly from the operator's tap or key press, or iOS keeps the audio blocked |
| `isEnabled()` | synchronous boolean |
| `setBusy(busy)` | a reply is in flight |
| `speak(agentId, speech)` | queue a line, as a list of `{ text, tags }`. The site has already cut the tags out of the text |
| `stopSpeaking()` | drop the queue and stop playback |

`host` is everything comms can use from the site (built in `chat.js`):

| Member | Meaning |
|---|---|
| `mount` | the empty element comms may fill |
| `log(message, type)` | system log |
| `isMobile()` | layout and device check |
| `isBusy()` | a reply is in flight |
| `decider` | this system's decisions: `define(name, spec)` returns the ask. See `../decider/README.md`. Without it transcripts are sent as cleaned |
| `announce(enabled)` | comms went on or off: the site writes the line into the chat and reacts (the Tape Player is off while comms are on). Call it on every change |
| `dictation.begin()` | start a voice message for the agent on screen, or `null` if none can start. Sending is blocked until one of the three calls below, so every message must end in exactly one. None touches the text box |
| `.send(text)` | send to that agent, even if the operator has left. Never runs a command |
| `.fail(reason)` | show the reason in that agent's chat |
| `.cancel()` | end it without sending |
| `requestSpeech({ worker, openRouter }, signal)` | POST to OpenRouter or the Worker, resolves the `Response`. `worker` is the Worker's body, `openRouter()` resolves OpenRouter's and is only called on that route. The site adds any key |
| `requestTranscription(body, signal)` | POST to OpenRouter or the Worker, resolves the `Response`. The site adds any key |

Scope every CSS selector under `#comms-root`.

## The one thing that can't live here: CSP

The policy has to be in `index.html`. Today's comms need no entries of their own:
the Worker and OpenRouter are already allowed for chat, and the voice clips are part
of the site. An engine that loads scripts, WASM, workers or models from elsewhere
will need entries. `worker-src 'self'` and the Hugging Face hosts are the decider's:
leave them when changing comms.

`blob:` in connect-src and img-src belongs to the 3D viewer. Leave it.

## Third-party code

None.
