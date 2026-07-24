# Booklite

**A book-marketing dashboard with selectable autonomy and human approval gates. One book, one author, six channels, one AI brain.**

Booklite is a working, single-book version of an internal multi-persona marketing system built at [Agentic689](https://www.linkedin.com/in/adamcagle/). It runs locally as a Node.js server with a browser dashboard, wires up six social and retail APIs, and uses Claude as the strategic brain that writes copy, plans posts, and reads what is and is not working.

This repository is the **Lite** release. It is deliberately scoped to a single book and a single author voice so the architecture is easy to read, fork, and run on a laptop in five minutes.

> ### About the Lite vs. production versions
>
> **This repo is the Lite version.** It runs one book, one author voice, one Claude brain, and posts to six platforms. Everything lives in a single HTML file plus a single Node server. The point is to make the concept readable in one sitting.
>
> **The production version** is an internal Agentic689 system that runs:
>
> * **Multiple personas** posting under distinct author and reviewer voices, each with its own tone model and platform schedule.
> * **Multiple books** in parallel, with cross-book attribution, shared learning, and per-title KDP rank tracking.
> * **Creative asset generation** via additional APIs (image, audio, video) so the dashboard can spin up new cover variants, quote cards, short-form video scripts, and ad creative without leaving the app.
> * **Approval queues, role permissions, attribution analytics, and inventory of every post live across every channel.**
>
> Booklite is the concept stripped to its skeleton so the idea travels.

---

## What it does

1. Reads your book setup (title, author, target reader, differentiator, competitors, ASIN).
2. Uses Claude as a marketing brain that generates platform-specific post copy in a voice you define.
3. Posts to Reddit, X, Facebook Pages, and Instagram via their official APIs.
4. Pulls KDP rank from Rainforest API or a CSV you upload from your KDP dashboard.
5. Generates Goodreads review copy (Goodreads deprecated their write API in 2020, so the post itself goes manual).
6. Tracks what is converting, what is dead, and proposes new angles to test.

All keys live in `.env` on the machine running the server. The browser only talks to `localhost:3100`. No keys ever touch the frontend.

---

## Quickstart

```bash
git clone https://github.com/capo689/BookLite.git
cd BookLite
npm install
cp .env.example .env
# Fill in the keys you have. Empty keys disable that channel cleanly.
node server.js
```

Then open **http://localhost:3100**.

Hitting `/api/health` will tell you which channels are wired up and which are not.

---

## Stack

* Node.js 18+ (no framework, just `http` and `https`)
* `dotenv` for env loading
* Single-file HTML dashboard, vanilla JS, no build step
* Claude Sonnet via `api.anthropic.com/v1/messages`

The whole server is one file (`server.js`) and the whole UI is one file (`claw-booklite.html`). Deliberate. The Lite version is supposed to be readable end to end in an afternoon.

---

## Channels and what works

| Channel | Status | Notes |
|---|---|---|
| Claude | Full | Brain queries, post generation, strategy. |
| Reddit | Full | OAuth2 with auto token refresh. Read and post. |
| X / Twitter | Full | OAuth 1.0a signing. Free tier capped at 1,500 posts per month. |
| Facebook Page | Full | Graph API v19. Posts and insights. |
| Instagram | Posts only | Graph API requires an image URL. Text-only captions need a hosted image. |
| Goodreads | Search only | Write API deprecated December 2020. CLAW generates the copy, you paste it. |
| KDP / Amazon | Rank | Rainforest API for live BSR, or upload a KDP report CSV. |

---

## API endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Connection status for every channel. |
| POST | `/api/brain` | Claude brain query. |
| POST | `/api/reddit/post` | Submit to a subreddit. |
| GET | `/api/reddit/read` | Read recent posts in a subreddit. |
| POST | `/api/x/post` | Post a tweet or thread. |
| POST | `/api/facebook/post` | Post to a Page or Group. |
| GET | `/api/facebook/insights` | Page analytics. |
| POST | `/api/instagram/post` | Post to Instagram feed (image required). |
| GET | `/api/kdp/rank` | Current BSR rank. |
| POST | `/api/kdp/upload-csv` | Parse a KDP sales CSV. |

---

## Architecture

```
Local machine
└── node server.js   (port 3100)
    ├── Serves the dashboard HTML at /
    ├── Proxies Claude (key never reaches the browser)
    ├── Reddit OAuth2 with auto refresh
    ├── X OAuth 1.0a request signing
    ├── Facebook + Instagram Graph API v19
    ├── Goodreads search
    └── KDP rank via Rainforest API + CSV parser
```

The dashboard talks only to `localhost:3100`. Every API key stays server-side in `.env`.

---

## Where to get keys

### Claude (Anthropic)
[console.anthropic.com/settings/keys](https://console.anthropic.com/settings/keys) → `ANTHROPIC_API_KEY`

### Reddit
[reddit.com/prefs/apps](https://www.reddit.com/prefs/apps) → create app, type **script**. Set client ID, client secret, your Reddit username and password.

### X / Twitter
[developer.twitter.com/portal/dashboard](https://developer.twitter.com/en/portal/dashboard) → create a project and app with **Read + Write**. Generate OAuth 1.0a access token and secret.

### Facebook Pages
[Graph API Explorer](https://developers.facebook.com/tools/explorer/) → permissions `pages_manage_posts`, `pages_read_engagement`, `pages_show_list`. Exchange your user token for a long-lived Page Access Token. `FB_PAGE_ID` is the numeric ID in your Page settings.

### Instagram Graph
Connect your Instagram Business or Creator account to your Facebook Page in the same app. Retrieve `IG_USER_ID` from `GET https://graph.facebook.com/me/accounts` under `instagram_business_account.id`. Reuses `FB_PAGE_ACCESS_TOKEN`.

### Goodreads
Officially deprecated in December 2020. Some old keys still work for search. Posting via API does not work. Generate the review copy with the Claude brain and post manually.

### KDP / Amazon rank
Two options:
* **Rainforest API** at [rainforestapi.com](https://www.rainforestapi.com). Around $15 per month for 1,000 requests. Set `RAINFOREST_API_KEY`.
* **KDP CSV.** Export your KDP Sales Dashboard report and upload it through the dashboard. No key needed.

Set `BOOK_ASIN` either way.

---

## Honest limitations of the Lite version

* One book. The brain context is a single `BRAIN_CTX` string. Multi-book attribution is a production feature.
* One voice. There is one `voiceContent` block. The production version runs distinct personas with separate platform rules.
* No image generation. Quote cards, cover variants, and ad creative are manual here. The production version generates them in-app.
* Goodreads posting is manual because the API no longer supports it.
* Instagram needs a public image URL because the Graph API requires one.
* No long-running scheduler. The Lite version is dashboard-driven by a human operator. The production version runs autonomous cadence with approval gates.

---

## Security

* Every key is read from `process.env`. None are hardcoded.
* `.env` is in `.gitignore`. The example template `.env.example` ships with empty values.
* The browser never sees a key. All third-party API calls happen server-side.
* If you fork this and commit a `.env` by accident, rotate every key immediately.

---

## License

[MIT](LICENSE). Use it, fork it, ship a better version. If you build something interesting on top of it, I want to see it.

---

## Built by

Built by Adam R. Cagle as a public reference implementation of a larger internal marketing system. Bend, Oregon.

Relevant Anthropic coursework completed: **Claude with the Anthropic API** and **Claude Platform 101**. These are certificates of completion, not an Anthropic endorsement of BookLite. [View the full credential record on LinkedIn](https://www.linkedin.com/in/adamcagle/details/certifications/).
