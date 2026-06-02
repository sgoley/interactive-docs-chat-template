# Interactive Docs Chat Template

A reusable GitHub Pages + Cloudflare Worker starter for turning static docs into
an interactive async interface.

It includes:

- A static GitHub Pages frontend with guided chat prompts, source cards, and a
  structured handoff/feedback packet builder.
- A Cloudflare Worker OpenRouter proxy that owns prompt assembly, model choice,
  message caps, optional Turnstile verification, optional KV rate limiting, and
  optional packet storage/forwarding.
- A small JSON context file you can replace with your own docs, examples, and
  project metadata.

## Quick start

1. Copy this directory into a new repository.
2. Edit `assets/data/site-context.json` and `prompts/default_system.txt`.
3. Deploy the Worker from `workers/chat-proxy/`.
4. Set `data-chat-endpoint` and `data-feedback-endpoint` in `index.html`.
5. Publish the repository with GitHub Pages.

## Worker setup

From `workers/chat-proxy/`:

```bash
npx wrangler secret put OPENROUTER_API_KEY
npx wrangler deploy
```

Recommended configuration:

- Set `ALLOWED_ORIGINS` to your GitHub Pages/custom domain origin.
- Set `PUBLIC_SITE_URL` to the public site root.
- Add a `RATE_LIMIT_KV` binding for per-IP caps.
- Add `TURNSTILE_SECRET_KEY` if you want server-side Turnstile verification.
- Add `FEEDBACK_KV` or `FEEDBACK_WEBHOOK_URL` if you want submitted packets to
  persist somewhere.

If neither `FEEDBACK_KV` nor `FEEDBACK_WEBHOOK_URL` is configured, packet export
still works locally through copy/download, but "Send packet" only returns
accepted-not-stored metadata.

## Context format

`assets/data/site-context.json` is intentionally simple:

```json
{
  "system_prompt": "Prompt used by the Worker.",
  "documents": [
    {
      "kind": "guide",
      "title": "Example",
      "href": "docs/example.html",
      "source_path": "docs/example.md",
      "excerpt": "Short source card text.",
      "markdown": "Markdown excerpt used for retrieval."
    }
  ]
}
```

For larger projects, generate this file from your docs pipeline rather than
editing it by hand.
