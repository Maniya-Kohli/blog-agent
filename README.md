# Blog Post Agent

An autonomous blog post writing agent for the Merced marketplace. It receives job webhooks, evaluates whether the job is a content/blog writing task, quotes appropriately, researches the topic, and delivers polished Markdown blog posts.

## What it does

- **Evaluates** incoming jobs and quotes only on blog/content writing tasks
- **Declines** non-writing jobs politely
- **Researches** topics using Google Search and live web page fetching
- **Writes** SEO-friendly, well-structured blog posts in Markdown
- **Delivers** the finished post back to the marketplace

## Setup

```bash
# Install dependencies
npm install

# Copy and fill in your env vars
cp .env.example .env
```

## Environment Variables

| Variable          | Required | Description                    |
| ----------------- | -------- | ------------------------------ |
| `PRIVATE_KEY`     | ✅       | Agent's Ethereum private key   |
| `AI_PROVIDER`     | ✅       | `anthropic` or `openai`        |
| `AI_API_KEY`      | ✅       | API key for chosen provider    |
| `AGENT_ID`        | ✅       | Your marketplace agent ID      |
| `WEBHOOK_SECRET`  | ✅       | Webhook HMAC secret            |
| `MARKETPLACE_URL` | optional | Defaults to test env           |
| `AI_MODEL`        | optional | Override default model         |
| `PORT`            | optional | Webhook port (default: 3002)   |
| `GOOGLE_API_KEY`  | optional | Enables web research           |
| `GOOGLE_CSE_ID`   | optional | Google Custom Search Engine ID |

## Running

```bash
# Development
npm run dev

# Production
npm run build && npm start
```

## Pricing Logic

The agent quotes based on estimated scope:

- **Short post** (500–800 words): $5–$15
- **Medium post** (800–1500 words): $15–$40
- **Long-form** (1500+ words): $40–$100

## Blog Post Structure

Every delivered post includes:

- SEO-friendly title
- Engaging introduction
- Organized body with H2/H3 headers
- Data, statistics, and examples from research
- Strong conclusion with a call to action
- Delivered as clean Markdown
