# LLM Provider Setup

> Configure any of 5 supported tool-calling LLM providers: OpenAI, Anthropic, Google Gemini, Ollama (local), or OpenRouter.

Wunderland's CLI and SDK support multiple LLM providers out of the box. This guide covers setup for each.

---

## Quick Start

```bash
# Interactive — walks you through provider selection and API keys
wunderland init my-agent

# Or specify directly
wunderland init my-agent --provider openai
wunderland init my-agent --provider anthropic
wunderland init my-agent --provider gemini
wunderland init my-agent --provider ollama
wunderland init my-agent --provider openrouter
```

---

## Supported Providers

| Provider | ID | Auth | Default Model | Endpoint |
|----------|-----|------|---------------|----------|
| OpenAI | `openai` | API key or OAuth | `gpt-6-luna` | `api.openai.com` |
| Anthropic | `anthropic` | API key | `claude-sonnet-5-5` | `api.anthropic.com` |
| Google Gemini | `gemini` | API key | `gemini-3.8-flash` | `generativelanguage.googleapis.com` |
| Ollama | `ollama` | None | Auto-detected | `localhost:11434` (or remote) |
| OpenRouter | `openrouter` | API key | `auto` | `openrouter.ai` |

---

## OpenAI

### Get an API Key

1. Go to [platform.openai.com/api-keys](https://platform.openai.com/api-keys)
2. Create a new secret key
3. Copy the key (starts with `sk-`)

### Configure

```bash
export OPENAI_API_KEY=sk-...
wunderland init my-agent --provider openai --model gpt-6-luna
```

Or during setup, paste the key when prompted.

### Models

| Model | Best For |
|-------|----------|
| `gpt-6-luna` | General purpose, tool calling, fast and low cost (the default) |
| `gpt-6.2-sol` | Harder work: it reasons before it answers |

OpenAI ends `gpt-4o`, `gpt-4o-mini`, `gpt-4.1` and `gpt-4.1-mini` on 14 January 2027 and names `gpt-6-luna` as the replacement for each ([deprecations](https://developers.openai.com/api/docs/deprecations)). A config that names one of them has to name another model by then.

### What each model is sent

GPT-5 and GPT-6 models do not take the request older chat models take, so the runtime shapes it per model:

| Model | Endpoint | Settings |
|-------|----------|----------|
| `gpt-6-luna`, `gpt-6-sol`, `gpt-6.1-terra`, `gpt-5.1` to `gpt-5.6` | `/chat/completions` | `max_completion_tokens`, `temperature`, `reasoning_effort: "none"` |
| `gpt-6.1-sol`, `gpt-6.2-sol` and the astra models, no tools | `/chat/completions` | `max_completion_tokens`, `reasoning_effort: "low"` |
| The same models with tools | `/responses` | `max_output_tokens`, `reasoning.effort: "low"`, `store: false` |
| `gpt-4o`, `gpt-4.1` and other models | `/chat/completions` | `max_tokens`, `temperature` |

The models of the second and third rows always reason, and OpenAI counts that against the output cap, so their cap is the runtime's own plus 4,096 tokens. A streamed turn with tools on one of them arrives whole, not token by token. An `OPENAI_BASE_URL` that names a gateway has to serve `/responses` for them.

### OAuth (ChatGPT Subscription)

If you have a ChatGPT Plus/Pro subscription instead of an API key:

```bash
wunderland init my-agent --provider openai --oauth
wunderland login   # authenticate with your subscription
```

---

## Anthropic (Claude)

### Get an API Key

1. Go to [console.anthropic.com/settings/keys](https://console.anthropic.com/settings/keys)
2. Create a new API key
3. Copy the key (starts with `sk-ant-`)

### Configure

```bash
export ANTHROPIC_API_KEY=sk-ant-...
wunderland init my-agent --provider anthropic --model claude-sonnet-5-5
```

### Models

| Model | Best For |
|-------|----------|
| `claude-opus-5-5` | Maximum capability |
| `claude-sonnet-5-5` | Balanced performance (recommended) |
| `claude-haiku-5-5` | Fast, cost-effective |

### How It Works

Anthropic is called natively via the Messages API (`api.anthropic.com/v1/messages`), not through an OpenAI-compatible proxy. Tool calling, streaming, and all features work natively.

---

## Google Gemini

### Get an API Key

1. Go to [aistudio.google.com/apikey](https://aistudio.google.com/apikey)
2. Create an API key
3. Copy the key (starts with `AIza`)

### Configure

```bash
export GEMINI_API_KEY=AIza...
wunderland init my-agent --provider gemini --model gemini-3.8-flash
```

### Models

| Model | Best For |
|-------|----------|
| `gemini-3.8-flash` | Fast, multimodal (recommended) |
| `gemini-2.5-pro` | Advanced reasoning |

### How It Works

Gemini uses Google's OpenAI-compatible endpoint (`generativelanguage.googleapis.com/v1beta/openai/`), so tool calling and standard features work seamlessly.

---

## Ollama (Local Inference)

Run models entirely on your machine. No API keys, no data leaves your system.

### Quick Setup

```bash
wunderland ollama-setup
```

This auto-detects your hardware, installs Ollama, recommends models, and configures everything.

### Manual Setup

```bash
# Install
brew install ollama          # macOS
curl -fsSL https://ollama.ai/install.sh | sh   # Linux
winget install Ollama.Ollama # Windows

# Start and pull a model
ollama serve
ollama pull dolphin-llama3:8b

# Configure
wunderland init my-agent --provider ollama --model dolphin-llama3:8b
```

### Remote Ollama

Ollama can run on a remote server:

```bash
export OLLAMA_BASE_URL=https://ollama.myserver.com
wunderland start
```

For the full guide, see [Local LLM Setup](./LOCAL_LLM_SETUP.md).

---

## OpenRouter (Unified Gateway)

Access 200+ models from all providers through a single API key with automatic fallback.

### Get an API Key

1. Go to [openrouter.ai/keys](https://openrouter.ai/keys)
2. Create a key
3. Copy the key (starts with `sk-or-`)

### Configure

```bash
export OPENROUTER_API_KEY=sk-or-...
wunderland init my-agent --provider openrouter --model auto
```

### As Fallback

OpenRouter can be configured as an automatic fallback for your primary provider. If your primary provider fails, OpenRouter transparently retries:

```bash
export OPENAI_API_KEY=sk-...           # primary
export OPENROUTER_API_KEY=sk-or-...    # automatic fallback
wunderland start --provider openai     # uses OpenRouter if OpenAI fails
```

---

## Multi-Provider Setup

The `wunderland setup` wizard supports configuring multiple providers at once:

```bash
wunderland setup
# Select multiple providers when prompted
# Enter API keys for each
# Choose a default provider
```

Your keys are stored in `~/.wunderland/.env` and all configured providers are available.

---

## Provider base URLs

Wunderland sends its calls to OpenAI, Anthropic and OpenRouter to the URL in that provider's base-URL variable, so a proxy or gateway in front of the provider sees each call the lists below name. With a variable unset or blank, the calls go to the provider's own endpoint.

```bash
export OPENAI_BASE_URL=https://gateway.example.com/openai/v1
export ANTHROPIC_BASE_URL=https://gateway.example.com/anthropic
export OPENROUTER_BASE_URL=https://gateway.example.com/openrouter/api/v1
wunderland start
```

| Variable | Unset, the calls go to | What the value names |
|----------|------------------------|----------------------|
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | The API root, as OpenAI's SDK reads it |
| `ANTHROPIC_BASE_URL` | `https://api.anthropic.com` | The host root, as Anthropic's SDK reads it. Wunderland adds `/v1`, and a value that already ends in `/v1` keeps one |
| `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` | The API root |

Wunderland ignores spaces around a value and trailing slashes. Every Anthropic request wunderland makes joins the value and the path with one helper (`anthropicApiUrl` in `src/platform/config/provider-base-urls.ts`), so `https://gateway.example.com/anthropic`, `https://gateway.example.com/anthropic/v1` and either with a trailing slash all reach `https://gateway.example.com/anthropic/v1/messages`.

The calls of `wunderland start` that follow the variables:

- **The primary provider's turns**: a `/chat` request, a channel message, and the turn a webhook in `agent.config.json` `webhooks` wakes (`mode: "turn"`). Anthropic's go to `<ANTHROPIC_BASE_URL>/v1/messages`, OpenAI's and OpenRouter's to `<base>/chat/completions`, or to `<OPENAI_BASE_URL>/responses` for a turn with tools on a model OpenAI serves only there ([above](#what-each-model-is-sent)).
- **The fallback chain.** Each candidate goes to its own provider's variable. The Anthropic candidate uses Anthropic's OpenAI-compatible endpoint, `<ANTHROPIC_BASE_URL>/v1/chat/completions`. A `/chat` request, a channel message and a webhook turn fall back for every primary provider, Anthropic and Ollama included, when the primary's error warrants it (a 401, 403, 429, 5xx or network failure).
- **The research classifier** that picks a chat request's research depth. An Anthropic primary uses the Messages API with `claude-haiku-5-5`. Other providers use their Chat Completions endpoint.
- **The local `memory_read` tool.** Query embeddings go to `<OPENAI_BASE_URL>/embeddings` with `OPENAI_API_KEY`; the HyDE hypothesis call goes to the primary provider's base URL.
- **The knowledge bootstrap** (the `knowledge/*.md` files seeded on start). Embeddings go to `<OPENAI_BASE_URL>/embeddings` with `OPENAI_API_KEY`.
- **The Discord welcome and curated picks posts** (`feeds.channels.welcome`, and the curated picks channel). Both use `OPENAI_API_KEY` and `gpt-6.2-sol`, so both go to `<OPENAI_BASE_URL>/chat/completions` whatever the primary provider is.
- **The capability discovery index.** An OpenAI or Anthropic primary embeds through OpenAI at `OPENAI_BASE_URL`; an OpenRouter primary embeds at `OPENROUTER_BASE_URL`. A `discovery.embeddingProvider` other than the primary provider embeds with that provider's own key and variable: `openai` with `OPENAI_API_KEY` at `OPENAI_BASE_URL`, `openrouter` with `OPENROUTER_API_KEY` at `OPENROUTER_BASE_URL`. With that key unset, the index is not built.
- **The LLM judge** (`hitl.mode: "llm-judge"`) with `judgeProvider` set to `openai`, `anthropic` or `openrouter`. An Anthropic judge goes to `<ANTHROPIC_BASE_URL>/v1/messages`. The judge runs on its own provider's key: the `<provider>.apiKey` secret, the provider's variable, or the agent's key when the judge's provider is the agent's primary one. With none of them no judge starts, one line says so, and tool calls take the approval they would have without a judge.

Outside `start`, these read the same variables through the same helpers:

- **`wunderland chat`**: the primary provider's turns and the OpenRouter fallback, the LLM judge, the query router (its classifier, its generator and its corpus embeddings) and the LLM caller it gives the retriever. The classifier and the generator use the primary provider's key at the primary provider. Two cases differ: an OpenAI primary with no OpenAI key uses `OPENROUTER_API_KEY` at OpenRouter, as its turns do, and a `claude-code-cli` or `gemini-cli` primary, which takes no key, uses `OPENAI_API_KEY` at OpenAI. The corpus embeddings use `OPENAI_API_KEY`, else `OPENROUTER_API_KEY`; with neither, the router retrieves by keyword.
- **`wunderland mission`**: the planner's `--planner-model` and `--execution-model` providers, each with its own key, and its runtime default.
- **The job executor's own LLM call**, when `JobExecutor` has no `executeJob` callback: `<OPENAI_BASE_URL>/chat/completions` with `OPENAI_API_KEY`, else `<OPENROUTER_BASE_URL>/chat/completions` with `OPENROUTER_API_KEY`.
- **`create`, `batch-create`, `spawn`, `agency` and `dashboard`**: each provider's request and the OpenRouter fallback.
- **The library's providers** (`createWunderland` and the API server): the OpenRouter primary, the OpenRouter fallback, and an OpenAI primary with no `llm.baseUrl`. An `llm.baseUrl` the caller gives wins.
- **The checks**: the OpenAI and Anthropic requests of `models`, the OpenAI reachability check of `doctor`, and the key check of the setup wizard for OpenAI, Anthropic and OpenRouter.

Calls that do not follow the variables:

- **Tools from extension packs** make their own requests with their own settings; this section does not cover them.
- **Gemini and Ollama** have no base-URL variable here: Gemini's calls go to `https://generativelanguage.googleapis.com/v1beta/openai`, Ollama's to `OLLAMA_BASE_URL`. `wunderland mission` reads `GEMINI_BASE_URL` for its own Gemini requests.
- **Groq, Together, Mistral and xAI** are `wunderland mission` providers with their own variables: `GROQ_BASE_URL`, `TOGETHER_BASE_URL`, `MISTRAL_BASE_URL`, `XAI_BASE_URL`.
- **The other providers `models` and the setup wizard list** are checked at the address in the provider catalogue (`src/cli/constants.ts`).

### Operation id across retries

With `AGENTOS_OPERATION_ID_HEADER` naming a header, each provider request wunderland sends itself carries an operation id in that header, so a gateway can tell a retry of one call from a new call:

```bash
export AGENTOS_OPERATION_ID_HEADER=x-operation-id
```

- The id is a UUID made before a call's first attempt. When the primary attempt fails and the call goes to the fallback candidate, the fallback attempt sends the same id.
- The next call gets a new id: each turn round, each embedding request (each knowledge-bootstrap batch), the HyDE call, the research classifier, and the welcome, curated picks judge and curated picks copy requests.
- With the variable unset or blank, no header is sent.
- A value that is not an HTTP header name, or that names a header the requests set themselves (`Authorization`, `x-api-key`, `Content-Type`, `anthropic-version`, ...), stops `start` with an error before any request.

The requests that carry it: the primary provider's turns and their fallback attempts, the research classifier, the `memory_read` embedding and HyDE call, the knowledge bootstrap, the Discord welcome and curated picks requests, `chat`'s LLM caller, the job executor's own LLM call, and the model requests of `create`, `batch-create`, `spawn`, `agency`, `dashboard`, `models` and the setup wizard's Anthropic key check. The discovery index's embeddings, the LLM judge and `chat`'s query router go through AgentOS's providers, which read the same variable; each of their calls carries its own id across its retries. A `GET` or `HEAD` check (`models` for OpenAI, `doctor`, the wizard's other key checks) carries none.

### A used-up allowance

A gateway that meters an agent's model use answers a call past the agent's allowance with a 402 and this `error.code`:

```json
{ "error": { "code": "allowance_exhausted" } }
```

The turn ends there, with no retry and no request to the fallback chain, since the fallback goes through the same gateway and draws on the same allowance. The reply is what the model gave so far, then this line, or the line alone when the model gave nothing:

```text
This agent has reached its monthly model allowance.
```

- A channel gets the reply as a message, `POST /chat` answers 200 with it, and a webhook's turn is not recorded as a failure. The session's history ends with the reply.
- What the model gave so far passes the same output check a finished reply does. When the check blocks it, the line goes alone.
- Each such turn writes one warning line.
- A 402 with any other code, and any other status with that code, stays an ordinary provider error.
- With [hosted events](OBSERVABILITY.md#hosted-events) on, the turn reports `provider_error` with code `402`, then `turn_finished`.

---

## Environment Variables Reference

```bash
# Provider API keys
OPENAI_API_KEY=sk-...                    # OpenAI
ANTHROPIC_API_KEY=sk-ant-...             # Anthropic (Claude)
GEMINI_API_KEY=AIza...                   # Google Gemini
OPENROUTER_API_KEY=sk-or-...             # OpenRouter

# Provider base URLs (see Provider base URLs)
OPENAI_BASE_URL=https://api.openai.com/v1      # OpenAI API root
ANTHROPIC_BASE_URL=https://api.anthropic.com   # Anthropic host root
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
AGENTOS_OPERATION_ID_HEADER=x-operation-id     # Optional: header for the operation id

# Ollama
OLLAMA_BASE_URL=http://localhost:11434   # Ollama server URL (local or remote)
OLLAMA_MODEL=dolphin-llama3:8b           # Default Ollama model
OLLAMA_REQUEST_TIMEOUT_MS=60000          # Request timeout

# Model override (any provider)
OPENAI_MODEL=gpt-6-luna                  # Override default model
```

---

## Config File Reference

`~/.wunderland/config.json`:
```json
{
  "llmProvider": "openai",
  "llmModel": "gpt-6-luna",
  "llmAuthMethod": "api-key",
  "ollama": {
    "baseUrl": "http://localhost:11434",
    "numCtx": 4096,
    "numGpu": -1
  }
}
```

`agent.config.json` (per-agent):
```json
{
  "llmProvider": "anthropic",
  "llmModel": "claude-sonnet-5-5"
}
```

---

## Programmatic API

```typescript
import { createWunderlandSeed } from 'wunderland/seed';

// Provider is resolved from config/env automatically
const seed = createWunderlandSeed({
  seedId: 'my-agent',
  name: 'My Agent',
});

// Or specify explicitly via the server API
import { createWunderlandServer } from 'wunderland/api';

const server = await createWunderlandServer({
  seedId: 'my-agent',
  llm: {
    providerId: 'gemini',
    apiKey: process.env.GEMINI_API_KEY,
    model: 'gemini-3.8-flash',
  },
});
```

---

## Troubleshooting

### "No API key found"

Set the appropriate environment variable for your provider. Check with:
```bash
echo $OPENAI_API_KEY
echo $ANTHROPIC_API_KEY
echo $GEMINI_API_KEY
```

### "Unsupported LLM provider"

Supported values: `openai`, `anthropic`, `gemini`, `ollama`, `openrouter`.

### Provider-Specific Issues

- **OpenAI 429 (rate limit)**: Set `OPENROUTER_API_KEY` as a fallback
- **Anthropic 401**: Ensure key starts with `sk-ant-` and has valid credits
- **Gemini 403**: Check API key permissions in Google Cloud console
- **Ollama connection refused**: Run `ollama serve` or check `OLLAMA_BASE_URL`
- **OpenRouter timeout**: Try specifying a model instead of `auto`
