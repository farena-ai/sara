# Choosing a model

Noetrel doesn't come with a model: your companion uses one you connect. This page helps you pick. You can change
it any time, and you can use a different model for each job.

## The three ways to give her a model

| | What it is | Good for | What it costs |
|---|---|---|---|
| **On your own computer** (Ollama, vLLM, llama.cpp, LM Studio) | The model runs on a GPU you own | Privacy (nothing leaves your hardware), private conversations, adult content | The hardware and electricity |
| **In the cloud with an API key** (OpenAI, Anthropic, xAI, OpenRouter, Ollama Cloud) | You pay the provider per use | The strongest models, no GPU needed | Per token: see [COSTS.md](COSTS.md) |
| **A subscription you already pay for** (ChatGPT plan, Claude Pro/Max, SuperGrok / X Premium+) | Noetrel signs in with your plan | Using what you already pay for | Counts toward your plan's limits |

The setup guide finds Ollama on the same computer by itself. **Settings → Models & usage → On this
computer** suggests a model from the table below for that computer's graphics card (or Mac memory)
and downloads it, and holds the switch **Nothing leaves this computer** ([PRIVATE_LOCAL.md](PRIVATE_LOCAL.md)). Everything else is in **Settings →
Models**: *Default model*, *Which model does what*, *Subscriptions* and *Model providers*.

## Running models yourself: how much GPU memory?

Short on time? Settings → Models & usage → On this computer → *Recommended for this computer* picks a
free model per job (talking, coding, pictures, hearing, voice, meaning search, the phone's offline
copy) for your hardware, with size, license and our own test results: see [FREE_MODELS.md](FREE_MODELS.md).

A model's size is counted in billions of parameters ("27B"). Ollama usually downloads a 4-bit
version, which needs roughly **0.6 GB of GPU memory (VRAM) per billion parameters**, plus a few GB
for the conversation (the "context"). Rough guide:

| Model size (4-bit) | GPU memory | What to expect |
|---|---|---|
| 3-4B | 4-6 GB | Fine for quick jobs (memory notes, short messages); weak at coding and tools |
| 7-9B | 8 GB | Usable chat; simple tools |
| 12-14B | 12-16 GB | Good chat, decent tools |
| 20-24B (for example `gpt-oss:20b`) | 16 GB | Good chat and tools |
| 27-32B (for example `qwen3.8` 27B, which the [published results](RESULTS.md) use) | 24-32 GB | Strong chat, coding and tools: the size we recommend for a coding partner |
| 70B and up | 48 GB or more (several GPUs) | Close to cloud models |

These are rules of thumb: the exact numbers depend on the model and how long the conversation is.
If a model doesn't fit, Ollama runs part of it on the CPU, which works but is much slower. On a
Mac with Apple silicon, the GPU shares the main memory, so the same table applies to the Mac's
memory, minus what macOS and your other apps need (roughly: a 32 GB Mac for a 14B model, 64 GB for
27-32B).

Good to know:

- Models whose name ends in `-cloud` on Ollama (Ollama Cloud) run on Ollama's servers, not yours,
  even through your local Ollama. Noetrel treats them as cloud models (not for private
  conversations).
- Pick models that support **tool calling** for coding and anything that uses her tools. Most
  recent models do; Ollama's model pages say so.
- Ollama on another computer (a gaming PC at home, for example) works too: point Noetrel at it with
  the *Ollama on my computer* template in Settings → Models & usage → Providers and plans. Use Tailscale or
  your home network, not the open internet.

## How much of the chat she keeps in mind (the context window)

Every model can read a limited amount at once: its **context window**, counted in tokens (a token
is about ¾ of an English word). Since 3.4.1 Noetrel sets how much of a conversation she rereads each
turn from the model that conversation actually uses. Settings → Models & usage → Default model → Long
conversations → *How much of the chat she keeps in mind*:

- **Auto: balanced** (the default). Follows the model. On pay-per-token cloud models it stops at
  about 128,000 tokens (about 96,000 words) of chat, because every reply sends that much again and
  you pay for it every turn (see [COSTS.md](COSTS.md#how-much-of-the-chat-she-keeps-in-mind)). On
  subscriptions and on your own hardware there is no per-token charge, so she uses the window.
- **Auto: use the model's full window.** Up to everything the model holds, also on pay-per-token
  models (more memory, higher cost per turn).
- **Fixed sizes** (Short, Normal, Long, Very long, Huge): one size for every model, as before 3.4.1.

The line under the setting says it in plain numbers for your default model ("With gpt-4.1: she
keeps about 96,000 words of this chat in mind (the model holds about 786,000)"). The ring in the
chat header and `/status` measure against the same number for the conversation's own model.

How Noetrel works it out: the window, minus room for her reply (up to 16,000 tokens), minus about
12,000 tokens for everything it sends besides the chat (her instructions, the tool list, notes and
skills), times 0.85 as a safety margin; then the cost guard above; at most about a million tokens.
Characters are counted at about 4 per token (fewer for Chinese, Japanese and Korean, which it
measures from the chat itself). When a backup model with a smaller window takes over for a reply,
that reply gets a shorter history.

Where the window comes from, best first:

1. **The provider's own model list**, checked once a day and kept for offline use
   (`model-windows.json` in the data folder): OpenRouter's `/models`, Ollama's `/api/tags` and
   `/api/show`, Google Gemini's models API, Anthropic's models API (`max_input_tokens`), and any
   OpenAI-compatible server that includes a window field (vLLM's `max_model_len`, LM Studio's
   loaded context, `context_length` / `context_window` elsewhere).
2. **A table of well-known model families** (checked 2026-11-11 against OpenRouter's public model
   list and the vendors' pages; conservative values):

   | Family | Window (tokens) |
   |---|---|
   | GPT-4.1 | 1,047,576 |
   | GPT-5.4 and later, GPT-6 | 1,050,000 |
   | GPT-5 to 5.3 | 400,000 (ChatGPT plan: 272,000) |
   | GPT-4o, gpt-oss | 128,000 / 131,072 |
   | Claude (API key or subscription) | 200,000; the opt-in 1M variants (`…[1m]`) 1,000,000 |
   | Gemini 1.5 to 4 | 1,048,576 |
   | Grok 4 / 5 | 256,000 (Grok 4.20: 2,000,000) |
   | Llama 3.1-3.3 / Llama 4 | 131,072 / 524,288 |
   | Qwen 3.5 and later / Qwen 3 | 262,144 / 40,960 |
   | Mistral Large/Medium/Small (2025-12 on), Devstral / older | 256,000 / 128,000 |
   | DeepSeek V3 / V4 | 163,840 / 1,048,576 |
   | Kimi K2 / K3, GLM 4.6-5.1 / 5.2+, MiniMax M2 / M3 | 262,144 / 1,048,576, 200,000 / 1,048,576, 196,608 / 1,000,000 |

3. **Anything else:** the old default, about 12,000 tokens (48,000 characters). Noetrel never guesses
   a bigger window for a model it doesn't know.

### Ollama on your own computer: num_ctx

Ollama loads a model with a small context unless the request asks for more (4,096 tokens on
machines with less than 24 GB of graphics memory), and it **silently cuts off** anything longer.
Its OpenAI-compatible endpoint can't ask for more, which is a quiet reason long chats used to go
wrong with local models. Noetrel now sends Ollama's own `num_ctx` option (through `/api/chat`) with
every call. How much depends on **where that Ollama runs the model** (see below). On a graphics
card: **32,768 tokens** by default (65,536 with 24 GB of graphics memory or more, 131,072 from
48 GB; never past the model's own maximum); *full window* asks for the model's maximum, bounded by
the graphics memory (64k under 24 GB, 128k from 24 GB, 256k from 48 GB); a fixed size asks for
enough room for that size. A bigger context uses more graphics memory; if a model no longer fits,
pick a smaller size. Cloud models through your Ollama already get their full window from Ollama.

### Ollama without a graphics card (or on another computer)

A model running on the processor reads every word of the prompt slowly: with a 32k context a
4-billion-parameter model on an 8-core server takes several minutes per reply. So Noetrel asks each
Ollama where it runs the model (Ollama's own list of loaded models, `/api/ps`: how much of the
model sits in graphics memory), and remembers it per Ollama and model:

- **On the processor** (no graphics memory used, or only part of the model fits): 8,192 tokens by
  default, at most 16,384 with *full window*. The conversation she keeps in mind shrinks to what
  fits (about 3,000 words), everywhere: the reply, the ring, `/status` and tidying.
- **On a graphics card:** the sizes above. When that card is nearly full (other models loaded,
  less than 2 GB free), Noetrel doesn't ask for more than the model already has or Ollama's own
  default, so the model isn't pushed off the card or crashed.
- **Not known yet:** an Ollama on the computer Noetrel runs on has that computer's graphics card (none
  = processor). An Ollama on **another computer** (over Tailscale, for example) counts as small
  (8k) until its list says the model runs on a graphics card; the card in Noetrel's own computer
  never stands in for another computer's.

If a reply still hasn't started after 45 seconds on the processor (90 seconds anywhere else), the
chat says so plainly, with **Fix it** (Which model does what), **Keep waiting** and **Stop**. For
long chats on a computer without a graphics card, a cloud model (or a model on a computer with a
card) is the better pick; a small local model stays fine for quick chores.

### Is my model right for this computer?

Noetrel checks the talking model against the computer it runs on and says so plainly in **Settings →
Models & usage → Default model** and in **Privacy & system → Health → Run full check** ("Chat model speed"):

- **Slow here:** a model on your own Ollama that runs on the processor (Ollama's `/api/ps` shows
  no graphics memory for it, or this computer has no graphics card) and has more than 3 billion
  parameters (Ollama's `/api/show`, else the tag, like `qwen3.5:4b`).
- **Slow replies:** the middle of the last ten chat replies (at least three) took more than 30
  seconds ("Replies take about 95 s with qwen3.5:4b on this computer").
- **No tools:** Ollama's `/api/show` doesn't list `tools` for the model, so computer use, documents
  and shopping won't work with it.

The notice lists up to three faster (or tool-capable) choices from what is already connected: an
Ollama Cloud model through your Ollama first, then a cloud service you have a key or plan for, then
(on the processor) a small local model up to 3B. **Use this** makes it the talking model through the
same setting as Which model does what, with **Undo**. Nothing switches by itself. With nothing
connected to switch to it says what would help: an Ollama Cloud model, a smaller local model, or a
computer with a graphics card.

In the first-run guide, when this computer has no graphics card and you connect the Ollama on it,
the guide picks an Ollama Cloud model if that Ollama has one (else the smallest usable local model)
and says why in one sentence. The notice also offers **Use Auto (recommended)** when Auto is off.

### Auto: let her pick per job

**Auto (recommended)** (Talking, Coding, Looking at pictures, Web research) picks from what is
connected by tool support, picture support, on this computer or not, how fast each model really
answered here, recent errors and the spend limit, and hands over to the next-best model once when
the pick fails, stays empty or is silent for 45 seconds (with a note). Private chats stay on this
computer. Each reply shows "(Auto)" and why. New installs start on Auto. Details:
[QUALITY.md](QUALITY.md).

**What a pick costs (T212 P1).** Each of Auto's picks says what it costs, on the Auto hint under
Settings → Models & usage → Which model does what and on each reply's model line: "part of your
subscription", "free, on your own hardware", "no per-use cost, on your GPU host", or "paid per use,
about $2.40 per million tokens" (a typical mix of 80 % reading and 20 % writing, from the price
table; "price unknown" when it isn't there).

**Subscriptions first** (on by default, the checkbox on the same page): Auto picks a model from a
subscription you already pay for (Claude, ChatGPT, Grok…) before a pay-per-use model, as long as it
is a good fit for the job. A subscription at its limit (or with 3 % or less of a window left) goes to
the back and says "subscription limit reached", so the turn does not wait on it.

## Cloud models

Any current model from OpenAI, Anthropic or xAI works well for chat, coding and tools. The
cheaper "mini", "flash" or small models are fine for background jobs. Noetrel ships with list prices
for a few of them (checked on the providers' pricing pages on 2026-10-27; see [COSTS.md](COSTS.md)),
and the Usage and costs page lets you add your own.

Cloud providers apply their own content rules whatever Noetrel's settings say: adult content
usually needs a model on your own hardware or a provider that allows it.

## Model lists stay current by themselves

You never have to type a model name or hunt for a new one. Noetrel keeps every provider's model list
(Ollama, Ollama Cloud, OpenAI, Anthropic, xAI, OpenRouter, ChatGPT plan, Claude, Grok, any
OpenAI-compatible service) up to date:

- **Once a day** it checks each list by itself (*Settings → Models & usage → Providers and plans → Keep the
  model list up to date*, on by default). **↻ Refresh** next to any model picker, on the *Default
  model* page and on each provider card checks right away. Adding a provider or changing its key
  checks it too.
- **New models** show **· New** in every picker for a week.
- **Retired models** disappear, but only after two checks in a row agree. A failed check, a
  time-out or an empty answer never removes anything.
- **Anything still set to a retired model** (the default model, a job in *Which model does what*,
  a companion's own model, a helper, a backup, the safety check) moves to the best replacement on
  the same provider: the same family with the highest version (Gemma 4 31B → Gemma 5 31B), else the
  model recommended for that job. Today and Health say what changed, e.g. "Gemma 4 31B was retired
  by Ollama Cloud; Talking now uses Gemma 5 31B." Turn off *Settings → Models & usage → Default model →
  Switch to the replacement automatically* to only get a warning in Health instead.

### Every Ollama Cloud model through your Ollama

An Ollama on the server or on your computer that is signed in to ollama.com (`ollama signin` on
that computer) can run Ollama Cloud models. With **Include all Ollama Cloud models** on (the
default when that Ollama already has a cloud model), the pickers list the whole Ollama Cloud
catalog, not only the cloud models already added there. The ones not added yet sit in the
**Ollama Cloud (added when you pick one)** group. Pick one anywhere and Noetrel adds it to that
Ollama (`ollama pull`, a tiny download) right before its first use. If that Ollama isn't signed
in, you get a plain message saying to run `ollama signin`.

When Ollama Cloud retires a model, it is hidden. **Remove retired cloud models from Ollama** (off
by default) also removes it from that Ollama. Noetrel never removes models downloaded to your own
computer.

## What each job is

In **Settings → Models & usage → Which model does what**, every job uses your default model unless you
pick another. **✨ Use recommended** fills in picks from what's connected (it looks at model names
only; nothing is sent anywhere). Each job also has *Test* (does it work, how fast) and *Compare…*
(a short side-by-side test where you pick the winner).

| Job | What it does | What to pick |
|---|---|---|
| **Talking** | Everyday conversation. The most important one | The model whose replies you like best |
| **Coding** | Coding-mode conversations: files, commands, git | A model that's good with code and tools |
| **Looking at pictures** | Photos and screenshots you send, and scanned pages in her library. When the model she's talking on can't see (Noetrel checks Ollama's and OpenRouter's model lists), this model reads the picture into text for her and you're told which model read it | A model that can see: `gemma4`, a "vl" or "vision" model, GPT, Claude or Grok (not a subscription app: they get text only). A model its provider's list marks as text only is skipped for the next one that can see, and this row says which |
| **Planning** | Morning briefing, weekly review, plans for her team | A careful, strong model |
| **Writing** | Her diary, her life story, character writing | A model with a nice way with words |
| **Web research** | When you ask her to look something up | Good with tools and sources |
| **Quick replies** | Short messages she sends by herself, notes about finished jobs | A small, fast model |
| **Memory and summaries** (the "background model") | Noting what matters from your conversations, summaries, learning from your library and imported history, other behind-the-scenes work | A fast, cheap model is fine. It runs often, so a local model saves money |
| **Meaning search** (under *More jobs*) | Lets her memory, library and code map find things said in other words | An **embedding model**: `ollama pull bge-m3` (works in many languages, about 1.2 GB) or `ollama pull nomic-embed-text` (smaller, English; runs fine on a CPU). Noetrel sets this job itself, once, when one is on this computer; turn it off here and it stays off. If the chat model runs in the same Ollama, let Ollama keep two models loaded (`OLLAMA_MAX_LOADED_MODELS=2` or more): with one, every message swaps the chat model out and back, and she stops using meaning after three slow turns. Off: she searches by words only |
| **Private conversations** | The model for conversations marked private | A model on your own hardware (not an Ollama cloud model) |
| **Adult** | Used when a conversation turns explicit, only with Adult mode on | One that allows it; cloud models often refuse |
| **Safety check** (optional) | A local model that double-checks messages for crisis or content involving minors, on top of the built-in checks | A small local model |
| **Double-check her claims** (optional, off by default) | Asked only when the built-in receipt check can't tell whether she claims something (saved, sent, ran) no tool did; it can only add a correction | A small local model (on the dev PC `qwen3.5:9b` answered in about 0.1 s; see [RESULTS](RESULTS.md#claim-check-in-six-languages)) |

Live voice calls don't use these: they run on the voice service you choose (Grok or OpenAI) in
Settings → Sara → Voice. Pictures of her are made by xAI Grok Imagine (Settings → Sara → Pictures
from her).

## Test my models: what a score means

On the same page, **Test my models…** gives each of your models the same small tasks for each job
(10 to 12 a job) and checks every answer with code on your own computer, not with another model.

- **A score** is how many of a job's tasks a model passed, shown as "11 of 12 (92)". Tap a score in
  the table, or **Why?** next to a job's best model, to see each task in plain words with a tick or
  a cross, and why it failed.
- **Tied** means two scores are within 3 points. With 10 to 12 tasks a job that means the same
  number passed. A tie goes to the faster model for Quick replies, to the one on this computer for
  Private, and to the cheaper one for every other job (your own hardware first, then a
  subscription, then paid by use). The page says which way it went.
- **Could not be tested** means the model did not answer more than half of a job's tasks: an error,
  no answer in time, or it could not be reached. That is not a score of 0, and such a model is never
  suggested. Test it again when it is running.
- **Models you pay for by use** (your API key, paid per token) are left out unless you tick *Also
  test models I pay for by use*. Before anything runs, the plan says how many calls that would be.
  Models on your own computer cost nothing; a subscription counts toward its limits.
- **Scores are from your computer, on that date.** The same model can do better or worse on another
  computer, with other settings or after an update. When the tasks change, older scores are marked
  "tested before the tests changed". Test again any time.
- **How long it takes:** the plan says about how long a run will take. After a first run it uses
  how long your models really took.

## A few setups that work

- **All local, one good GPU (24-32 GB):** a 27-32B model for everything, `nomic-embed-text` for
  meaning search. Nothing leaves your hardware. This is what the published results were measured
  with.
- **All local, smaller GPU (8-16 GB):** a 12-20B model for talking and coding, a 3-4B model for
  quick replies and memory, `nomic-embed-text`.
- **No GPU:** a cloud model or a subscription for talking and coding, a cheap cloud model for
  memory and quick replies. Add `nomic-embed-text` in Ollama on the server's CPU if you want
  meaning search without sending your memories anywhere.
- **Mixed:** a cloud model for talking and coding, local models for memory, meaning search and
  private conversations.

Next: [COSTS.md](COSTS.md) (what each choice costs) and [REQUIREMENTS.md](REQUIREMENTS.md) (the
server itself).

## Second opinion

Not sure about one of her answers? Open the actions under the reply (hover, long-press or ⋯) and
press **Get a second opinion** (the two-people icon).
Or just ask in the chat: "get a second opinion", "what would another model say?" (also in Spanish,
French, German, Portuguese and Italian). She then shows the same card for her last reply instead of
looking things up herself, and nothing is sent until you press **Ask them**.

- Two other connected models answer the same question on their own. They see the chat up to your
  question, not her reply, and get no tools, so nothing is done on your behalf.
- Before anything is sent you see the two models and what it costs: *free, on this computer*, a
  subscription you already have, *≈ $0.002*, or *price not known*. Swap either one in the pickers;
  only then press **Ask them**.
- The answers show side by side with hers. A highlight means **only this answer says this**; a
  dotted one means **other numbers** than the other answers (6 minutes vs 7). Check those points
  before you rely on them.
- Private chats only ever ask models on this computer (and so does "Nothing leaves this
  computer"). Past your daily or monthly spend limit, only free models are offered. At most 40
  second opinions a day; their spend shows in Usage as *second-opinion*.
- The result stays folded under the reply; **Ask again** picks new models. Off-the-record chats have
  no second opinion.
