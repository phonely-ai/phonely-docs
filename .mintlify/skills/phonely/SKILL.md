---
name: phonely
description: Use when answering questions about Phonely, its AI phone agents or its API, or when building an integration with Phonely.
---

# Phonely

Phonely builds and runs AI voice agents that answer and make phone calls. People set up agents in the web app at `https://app.phonely.ai`. Other systems can work with Phonely in two ways:

- **API v1**: for your own code. The base URL is `https://api.us.phonely.ai/v1`.
- **MCP server**: for AI apps such as Claude, ChatGPT and Cursor. The address is `https://mcp.phonely.ai/mcp`.

## Find the answer in the docs

- `https://docs.phonely.ai/llms.txt` lists every page. Add `.md` to a page's address to read it as Markdown.
- Answer from the pages. If they don't cover something, say so rather than guess.
- Use the names the docs use for pages, settings, endpoints and fields.

Start with:

- [Quick start](https://docs.phonely.ai/get-started/quick-start)
- [Call flows](https://docs.phonely.ai/key-concepts/flows) and [blocks](https://docs.phonely.ai/blocks/overview)
- [API v1 overview](https://docs.phonely.ai/api-reference/v1/overview)
- [Migrate from the legacy API](https://docs.phonely.ai/api-reference/v1/migrate-from-legacy)
- [Use Phonely in AI Apps](https://docs.phonely.ai/ai-apps/overview)

## Build with API v1

- Use API v1 for new integrations. The API at `https://app.phonely.ai/api` is the legacy one.
- Send an organization API key as `Authorization: Bearer <key>`. An organization owner or admin creates it in **Settings** > **API Keys**. Legacy keys don't work with API v1.
- A key works in one organization. A **Read only** key can't make changes.
- Keep keys on a server. Never put one in a web page, a mobile app or source control.
- Lists return `data` and `next_cursor`. Send `next_cursor` back as `cursor`, with the same filters, until it is `null`.
- `GET /v1/calls` returns only `completed`, `ended`, `in_progress` and `in_warm_transfer` calls unless you pass `status`.
- After a `429`, wait the number of seconds in `Retry-After`.
- Read [Errors and retries](https://docs.phonely.ai/api-reference/v1/errors) before you repeat a request that creates something.

## Change an agent safely

- Changes to an agent's settings, guidelines or knowledge apply from its next call.
- A change to a flow goes into its draft, and calls keep using the published version until someone publishes. A flow that was never published runs its draft, so a change applies from the next call.
- Ask the person before you publish a flow or delete anything.
