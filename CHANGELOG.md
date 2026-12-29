# Changelog

## [Unreleased]

### Fixed: each provider's key goes to that provider alone, and the query router runs on `@framers/agentos` 0.27

`@framers/agentos` 0.26 refuses a key that comes without its provider, since it would go to whichever provider the environment names. wunderland now names the provider of every key it hands AgentOS, and stops handing the primary provider's key to another vendor.

- `wunderland chat`'s query router calls the primary provider with the primary provider's key and base URL. Before, AgentOS took the provider from the environment, so an Anthropic or Gemini agent with `OPENAI_API_KEY` set had its classifier's calls sent to OpenAI on the wrong key and refused, and an OpenAI agent running on an `OPENROUTER_API_KEY` had them sent to OpenAI's address. The corpus embeddings use `OPENAI_API_KEY`, else `OPENROUTER_API_KEY`; with neither, the router retrieves by keyword.
- The LLM judge (`hitl.mode: "llm-judge"`) runs on its own provider's key. Before, a judge whose provider had no key was sent the primary provider's: the call was refused and every tool call was rejected. Now no judge starts, one line says which key is missing, and tool calls take the approval they would have without a judge. A judge with no `judgeModel` runs on a small model of its own provider; before, an Anthropic or Gemini judge was sent an OpenAI model and could approve nothing.
- `wunderland mission "<goal>"` with `--planner-model` or `--execution-model` naming another provider uses that provider's own key and base URL, and splits the flag on its first slash, so `openrouter/anthropic/claude-sonnet-5.5` keeps its model. An Anthropic runtime default reaches Anthropic's Messages API.
- An OpenAI agent without an OpenAI key keeps its router at OpenRouter on `OPENROUTER_API_KEY`, and an agent on `claude-code-cli` or `gemini-cli`, which take no key, has its router at OpenAI when `OPENAI_API_KEY` is set.
- `CliQueryRouterOptions` has `provider` and `embeddingProvider`. A key given without one is matched to the provider variable that holds it. A key no variable holds, and a base URL alone, start no router, and one line says what to set.

Migration: an agent whose judge ran on another provider's key needs that provider's variable (`OPENAI_API_KEY` for the default judge) or `hitl.judgeProvider` set to a provider it has a key for.

### Fixed: setup saves an OpenAI voice that outlives 6 January 2027, and an agent set up with an ending speech model keeps speaking

OpenAI removes `tts-1`, `tts-1-hd` and `gpt-4o-mini-tts` on 6 January 2027, and `whisper-1`, `gpt-4o-transcribe`, `gpt-4o-mini-transcribe` and `gpt-4o-transcribe-diarize` on 26 February 2027; the snapshot `gpt-4o-mini-transcribe-2025-03-20` ends earlier, on 20 January 2027 ([deprecations](https://developers.openai.com/api/docs/deprecations)). The replacement it names for speech, `gpt-realtime-2.1-mini`, runs on the Realtime API only. `wunderland setup` wrote `tts-1` and `whisper-1` into a new agent's settings.

- Setup saves `voiceProvider: "openai-realtime"`, `voiceModel: "gpt-realtime-2.1-mini"` and one of the ten Realtime voices for an OpenAI voice, and `sttModel: "gpt-transcribe"` for OpenAI speech-to-text. No prompt, help text or doc offers a model that ends.
- The saved OpenAI settings reach the speech runtime. `voiceProvider`, `voiceModel`, `voiceVoice`, `sttProvider` and `sttModel` were written by setup and read only by the status view. `wunderland voice test`, and the options `wunderland chat` and `wunderland start` give the `speech-runtime` extension, take them now: an environment variable first, then the saved setting. `providerDefaults` keeps its place before the saved provider. The `speech-runtime` extension takes a model and a voice for its `openai-tts` provider and has no option for a Realtime model or voice, so a saved Realtime model and voice reach `wunderland voice test`, which builds its speech runtime from them, and not the extension.
- A variable wins over the saved settings. While the model `OPENAI_TTS_DEFAULT_MODEL` names runs, `/v1/audio/speech` speaks, also when the saved `voiceProvider` is `openai-realtime`; from the model's day the saved setting speaks again. `providerDefaults.tts` names the provider and stands before the variable: with `openai-realtime` there, the Realtime provider speaks. A model that is never sent gets no warning line.
- `tts-1` and `tts-1-hd` lack the voices `ballad`, `verse`, `marin` and `cedar` ([text to speech](https://developers.openai.com/api/docs/guides/text-to-speech)). wunderland sends those two models no such voice, so the speech runtime's default voice speaks, and one line says so.
- Settings that name an ending model are used as saved until its day, with one warning line per process that names the day. From 6 January 2027 a `voiceProvider` of `openai` or `openai-tts` with an ending model resolves to `openai-realtime` with `gpt-realtime-2.1-mini`, and the voices `nova`, `onyx` and `fable`, which the Realtime API lacks, read as `marin`, `cedar` and `ballad`. From its day (26 February 2027; 20 January 2027 for `gpt-4o-mini-transcribe-2025-03-20`) an ending speech-to-text model resolves to `gpt-transcribe`. `OPENAI_TTS_DEFAULT_MODEL` and `WHISPER_MODEL_DEFAULT` are settled by the same rule.
- With an OpenAI key and no speech model named, `wunderland voice test` speaks through `openai-realtime`. Its model comes from `OPENAI_REALTIME_TTS_MODEL` and its voice from `OPENAI_TTS_DEFAULT_VOICE`.

Migration: nothing has to change before any of these days. Re-run `wunderland setup`, or `wunderland config set voiceProvider openai-realtime`, to save the new settings and stop the warning. A voice of `nova`, `onyx` or `fable` changes on 6 January 2027; pick a Realtime voice before then to choose which one speaks. The speech runtime of `@framers/agentos` 0.27.0 registers the `openai-realtime` provider and that of 0.24.18 does not; with a runtime that lacks it, `wunderland voice test` says so and exits 1. OpenAI notes that speech from the Realtime API may not match the text word for word.

### Fixed: agents answer on OpenAI's GPT-5 and GPT-6 models, and no default names a model that ends on 14 January 2027

The runtime sent every OpenAI model `max_tokens`, `temperature` and `tools` on `/v1/chat/completions`. GPT-5 and GPT-6 models answer 400 to that, so every turn on one failed. The request is now shaped per model:

- `gpt-6-luna`, `gpt-6-sol`, `gpt-6.1-terra` and `gpt-5.1` to `gpt-5.6` get `max_completion_tokens` and `reasoning_effort: "none"`, with which they take `temperature` and tools.
- `gpt-6.1-sol`, `gpt-6.2-sol` and the astra models always reason. They get low effort, no `temperature`, and 4,096 tokens of room on top of the output cap. A call with tools goes to `/v1/responses`, the only endpoint that takes it, and a streamed one arrives whole.
- `openai/gpt-6-luna` on OpenRouter gets `reasoning: { "effort": "none" }`; every other OpenRouter request is unchanged, and so is every other provider's.

OpenAI ends `gpt-4o`, `gpt-4o-mini`, `gpt-4.1` and `gpt-4.1-mini` on 14 January 2027 ([deprecations](https://developers.openai.com/api/docs/deprecations)). The defaults that named them name `gpt-6-luna`, and `gpt-6.2-sol` on four paths that send no tools: the Discord welcome and curated picks posts, the job executor's own LLM call and the query router's deep generator.

Migration: a config that names one of the four models keeps it, and has to name another before that day. A host whose `LLMInvokeCallback` calls OpenAI itself now receives `gpt-6-luna` when the agent has no model of its own, and has to send it `max_completion_tokens` and `reasoning_effort: "none"`.

### Breaking: security alert emails carry an unsubscribe link, and need an address for it

The alert emails `SafeGuardrails` sends through `emailConfig` had no unsubscribe link, no `List-Unsubscribe` header, and no way for a recipient to stop them. Now:

- Each email goes to one recipient and ends with an Unsubscribe link, and carries `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058).
- `createMailUnsubscribeHandler()` answers the link: a GET asks, a POST puts the address on the suppression list at once, with no confirmation email.
- The suppression list (SHA-256 hashes, `~/.wunderland/security/mail-suppressions.jsonl` by default) and the do-not-contact addresses (`doNotContact`, `WUNDERLAND_MAIL_DO_NOT_CONTACT`) are read before every send.
- `transport` sends through any nodemailer transporter, and `dkim` signs both list headers.

Migration: set `emailConfig.unsubscribeUrl` (or `WUNDERLAND_MAIL_UNSUBSCRIBE_URL`) to an https address and mount `createMailUnsubscribeHandler()` there. Without it the alert is not emailed and the console says why; webhooks and the audit log are unchanged. `docs/features/GUARDRAILS.md` shows the setup.

### Fixed: the telephony webhook and voice server load AgentOS's telephony helpers

`startTelephonyWebhookServer` and `startVoiceServer` imported `@framers/agentos/voice`, a path no published AgentOS has. A webhook with `wsServerUrl` set sent no reply, and a Twilio, Telnyx or Plivo media stream closed with error 1011. Both import `@framers/agentos/io/channels/telephony` now, the subpath in AgentOS's exports map that holds the media-stream parsers, `TelephonyStreamTransport` and the TwiML helpers.

### Changed: wunderland runs on `@framers/agentos` 0.19

The dependency range is `^0.19.0`. wunderland makes no call that the breaking changes of AgentOS 0.17, 0.18 and 0.19 touch ([0.17.0](https://github.com/framerslab/agentos/releases/tag/v0.17.0), [0.18.0](https://github.com/framerslab/agentos/releases/tag/v0.18.0), [0.19.0](https://github.com/framerslab/agentos/releases/tag/v0.19.0)). A host that imports `@framers/agentos` beside wunderland moves to `^0.19.0` too, so one copy of AgentOS is installed.

### Breaking: wunderland runs on `@framers/agentos` 0.16, and an agency seat whose soul fails to load stops the run

The dependency range is `^0.16.0`. AgentOS 0.16 throws `SoulLoadError` when it builds an agent whose soul fails to load: a missing folder or SOUL.md, or a front matter field of the wrong type ([release notes](https://github.com/framerslab/agentos/releases/tag/v0.16.0)). On 0.15 that agent warned and ran without its soul.

`wunderland agency run` passes the `agency` block of `agent.config.json` to AgentOS's `agency()`, so a seat with a `soul` is built this way. A seat whose soul fails to load now stops the run before any model request, with `Agency Error`, the soul's error, and a line saying how to go on; the exit code is 1.

Migration: fix the soul's path or its front matter, or give the seat `"soul": { "path": "<folder>", "optional": true }` to run it without the soul, as 0.15 did. A host that imports `@framers/agentos` beside wunderland moves to `^0.16.0` too, so one copy of AgentOS is installed.

### Added: `wunderland/security`, and the tool-access helpers in `wunderland/tools`

The 0.72.0 migration table sends `wunderland/advanced/*` and `wunderland/security` imports to the root entry, but the root does not export the security classes or the tool-access helpers, so no public entry held them. A host that assembles agents itself imports them from here:

- `wunderland/security`: the security barrel, with `SafeGuardrails`, `SignedOutputVerifier`, `IntentChainTracker`, `FolderPermissionConfig`, `SECURITY_TIERS`, `AuditLogger`, `StepUpAuthorizationManager`, `CitizenModeGuardrail` and the `ContextFirewall` its constructor takes, with `ContextFirewallConfig` and `AgentMode`.
- `wunderland/tools`: `getToolAccessProfile`, `resolveAllowedTools`, `isToolAllowedByProfile`, `isValidToolAccessProfile`, `describePermissions`, `TOOL_CATEGORY_MAP`, `createFeedSearchTool`, and the types their signatures use.

Migration from 0.72.2's `wunderland/advanced`: `wunderland/security` and `wunderland/tools` for these names, `wunderland/core`, `wunderland/seed`, `wunderland/rag` and `wunderland/jobs` for the rest. `docs/features/LIBRARY_API.md` lists each entry.

### Breaking: `SafeGuardrails` denies filesystem tools until an agent has folder permissions

`new SafeGuardrails()` returned `{ allowed: true }` for a filesystem tool when the agent had no folder permissions, before it read the requested path. `requireFolderPermissionsForFilesystemTools` now defaults to `true`, so that call is denied with `no folderPermissions configured for agent`.

Migration: call `setFolderPermissions()` for each agent. To keep the old behavior pass `requireFolderPermissionsForFilesystemTools: false`. `WonderlandNetwork` and the CLI's tool helpers already set the option to `true`, so they are unchanged.

### Changed: tool-access profiles and the intent chain cannot be changed through what they return

- `allowedCategories` and `blockedCategories` on a `ToolAccessProfile` are frozen and typed `readonly ToolCategory[]`. `getToolAccessProfile()` hands every caller the same object, so a change to one array reached every agent on that profile.
- `IntentChainTracker` copies an entry on the way in and on the way out. `addEntry()`, `getEntries()` and `getLastEntries()` return copies, so the recorded audit trail changes only through `addEntry()` and `clear()`.

### Breaking: the agent servers listen on 127.0.0.1, and need a chat secret to listen wider

`wunderland start`, `wunderland serve` and `createWunderlandServer()` listened on `0.0.0.0`. `POST /chat` answers without a secret unless one is set, `createWunderlandServer()` never checked one, and its `POST /api/tools/<name>` runs tools in autonomous mode with no key unless `WUNDERLAND_TOOL_API_KEY` is set, so any machine that could reach port 3777 could use the agent, its model key and its tools.

- Both servers listen on `127.0.0.1` unless a host is named: `--host <address>` for `wunderland start` and `wunderland serve`, `host` for `createWunderlandServer()`. A bracketed IPv6 address (`[::1]`) works too, and `--host` with no address is an error.
- A host other machines can reach needs a chat secret: `chat.secret` in `agent.config.json`, `WUNDERLAND_CHAT_SECRET`, or `createWunderlandServer({ chatSecret })`. Without one the server refuses to start.
- `createWunderlandServer()` requires the chat secret on `POST /chat` (the `x-wunderland-chat-secret` header, or `?chat_secret=`), as `wunderland start` does.
- `createWunderlandServer()`'s tool API answers other machines only with `WUNDERLAND_TOOL_API_KEY` in `x-api-key`; without the key it serves this machine only.
- Startup prints the address it listens on.
- `wunderland serve` passes `--host` to its child and records it with the daemon; serve's health poll, the restart watchdog, `ps`, `monitor` and the dashboard check `/health` there.
- `wunderland deploy` writes a Dockerfile that starts the server with `--host 0.0.0.0`, and a `WUNDERLAND_CHAT_SECRET=` line in `.env.example` and a README section on it: the container refuses to start until the secret is set.

Migration: to reach a server from another machine, a container's published port or a proxy on another host, pass `--host 0.0.0.0` (or `host: '0.0.0.0'`) and set a chat secret; clients send it in the `x-wunderland-chat-secret` header. Code that calls the library's tool API from another machine sets `WUNDERLAND_TOOL_API_KEY` and sends it in `x-api-key`. Dockerfiles generated by an earlier `wunderland deploy` need `"--host","0.0.0.0"` in their `CMD` and `WUNDERLAND_CHAT_SECRET` in their environment. Local use needs no change.

## [0.72.0] - 2026-05-09

### BREAKING CHANGES — public surface migration

The `package.json` `exports` field collapsed from 14 declared subpaths to 3. The `wunderland/advanced/*` re-export shelf was removed. Consumers should import named exports from the root `wunderland` package instead.

#### Migration table

| Old import | New import |
|---|---|
| `from 'wunderland/advanced'` | `from 'wunderland'` |
| `from 'wunderland/advanced/core'` | `from 'wunderland'` |
| `from 'wunderland/advanced/security'` | `from 'wunderland'` |
| `from 'wunderland/advanced/social'` | `from 'wunderland'` |
| `from 'wunderland/advanced/<anything>'` | `from 'wunderland'` |
| `from 'wunderland/workflows'` | `from 'wunderland'` |
| `from 'wunderland/api'` | `from 'wunderland/api'` (path preserved, dist target updated) |
| `from 'wunderland/discovery'` | `from 'wunderland/discovery'` (path preserved, dist target updated) |
| `from 'wunderland/tools'` | `from 'wunderland'` (subpath removed; named exports moved to root) |
| `from 'wunderland/config'` | `from 'wunderland'` (subpath removed) |
| `from 'wunderland/security'` | `from 'wunderland'` (subpath removed) |
| `from 'wunderland/runtime'` | `from 'wunderland'` (subpath removed) |
| `from 'wunderland/storage'` | `from 'wunderland'` (subpath removed) |
| `from 'wunderland/voice'` | `from 'wunderland'` (subpath removed) |
| `from 'wunderland/browser'` | `from 'wunderland'` (subpath removed) |
| `from 'wunderland/guardrails'` | `from 'wunderland'` (subpath removed) |
| `from 'wunderland/presets'` | `from 'wunderland'` (subpath removed) |

#### Internal layout

`packages/wunderland/src/` regrouped from 26 top-level directories into 9 themed groups: `agents/`, `runtime/`, `memory/`, `channels/`, `autonomy/`, `security/`, `platform/`, `cli/`, `types/`. Internal API is unaffected for consumers using the root `wunderland` package import.

### Other changes

- README hero rewritten around the autonomous-agents-anywhere identity
- "Built on OpenClaw" framing corrected to "Built on AgentOS"; OpenClaw stays as competitive parity tracking
- `Wunderland on Sol` content moved to [`apps/wunderland-sol/`](https://github.com/manicinc/wunderland-sol)
- Three empty stub packages (`wilds-family-{arcade,platformer,survival}`) removed from monorepo

## [0.41.0] - 2026-03-28

### Changed
- refactor: extract `AgentBootstrap` (`src/bootstrap/`) as single source of truth for agent initialization, shared by CLI chat, public API, and HTTP API
- refactor: split `cli/commands/chat.ts` god object into `ChatREPL.ts` (interactive loop) and `ChatStreamRenderer.ts` (stream rendering)
- refactor: split `runtime/tool-calling.ts` into `ToolApprovalHandler.ts` (approval flow) and `ToolStreamProcessor.ts` (stream processing)
- refactor: extract `api/routes/` (chat, agents, health, social, config) from `api/server.ts`
- refactor: extract `cli/commands/start/routes/` (chat, agents, health, social, config, html-pages, helpers) from `cli/commands/start/http-server.ts`
- refactor: group auth commands into `cli/commands/auth/` (login, logout, auth-status)
- refactor: group AI commands into `cli/commands/ai/` (image, video, audio, vision, structured)
- refactor: group agent commands into `cli/commands/agent/` (agents, ps, stop, logs, monitor, serve)
- refactor: move `cli/security/env-secrets.ts` to `security/env-secrets.ts`
- refactor: delete back-compat shims (`cli/openai/tool-calling.ts`, `cli/config/workspace.ts`, `cli/security/runtime-policy.ts`)
- refactor: delete dead `cli/observability/otel.ts` shim
- refactor: delete duplicate `CronScheduler.spec.ts`
- refactor: delete vestigial `types/discord-js-optional.d.ts` stub
- docs: update architecture docs, README, and feature docs to reflect restructuring

## [0.40.0] - 2026-03-14

### Added
- feat(cli): voice setup in QuickStart mode — auto-detects OpenAI key, offers 4 provider paths (openai-auto, openai-new, elevenlabs, local)
- feat(cli): new `llm` help topic covering 5 providers, switching, OAuth, env vars
- feat(cli): new `faq` help topic with 9 common Q&As
- feat(cli): rewritten `voice` help topic with full provider coverage (TTS, STT, VAD)
- feat(cli): `voiceVoice`, `sttProvider`, `sttModel` config fields
- feat(cli): alias resolution for help topics (ollama/openai/anthropic → llm, faqs/questions → faq)
- feat: voice runtime with speech catalog and CLI voice commands
- feat: complete Ollama implementation with hardware auto-detection
- feat(cli): infinite context window integration in chat loop
- feat: persistent dedup cache with title similarity for curated picks
- feat: include skills, deep-research, and more in default extensions
- feat: local memory tool and updated extension loader
- feat: add `read_document` to safe navigation tools
- feat(cli): overdrive mode, accept-all, tier-aware auth to reduce permission over-prompting
- feat(cli): `--format json` for doctor and status commands
- feat(cli): first-run detection, quickstart, and unified new command
- feat(cli): standalone tool keys wizard (search, media, voice, devtools)
- feat(cli): real-time API key validation with retry in setup wizard
- feat(cli): extensions search subcommand with category filter + categorized listing
- feat(cli): skills search + recommend subcommands with categorized listing
- feat(cli): `signupUrl`/`validationUrl` for LLM providers + `TOOL_KEY_PROVIDERS` constant
- feat(cli): plugins command improvements, system prompt updates
- feat: cognitive memory config and runtime updates
- feat: full agency automation — per-agent storage, tool activation, memory pipeline
- feat: personalized welcome messages with role-based suggestions
- feat(tool-calling): add `deep_research` to fallback map
- feat(discovery): `recallProfile` (`aggressive` default, `balanced`, `precision`) for discovery tuning
- feat(runtime): per-turn tool schema narrowing based on discovery results
- feat(runtime): `session.sendText({ toolSelectionMode })` override (`discovered` | `all`)
- feat(runtime): strict tool-name mode via `toolCalling.strictToolNames`
- feat(runtime): defensive API key resolution for static/lazy/async inputs

### Fixed
- fix: correct vector store query result types and remove invalid generic calls
- fix(cli): prevent partial agent folder on CTRL+C and warn on env key fallback
- fix: propagate folder-access grants to CLI executor ShellService
- fix: harden system prompt confidentiality against extraction attacks
- fix: prevent TUI ghosting when navigating back from views
- fix: add TUI agents view to prevent crash on "List agents"
- fix: prevent cross-conversation message history corruption
- fix(cli): reduce permission prompt noise — session cache + read-only fast-path
- fix(cli): reduce tool-calling verbosity — gate logs behind debug mode
- fix(runtime): inject suggestedFallbacks on empty search results + prompt guidance
- fix: hoist toolExtensions declaration above lazyTools scope
- fix: resolve TypeScript build errors in storage module
- fix: use guildMemberAdd with role polling for welcome messages
- fix(runtime): sanitize/dedupe outbound tool function names for OpenAI-compatible schemas
- fix(discovery): validate discovery embedding API keys before initialization

### Changed
- docs: comprehensive tutorials, guides, use cases, and CLI reference for docs.wunderland.sh
- docs: 5-provider LLM documentation overhaul
- docs: system prompt confidentiality section in presets guide
- docs: expanded README and LIBRARY_API.md for adaptive tool exposure

## [0.38.0] - 2025-12-XX

Previous release. See git history for details.
