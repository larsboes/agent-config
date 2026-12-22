## Web tool routing

| Task | Use | Boundary |
| --- | --- | --- |
| Find public sources | `web_search`, Exa by default | On quota errors or weak results, select `provider: "parallel-mcp"` for a separate search. Select `"tavily"` only if its key is configured. Do not query all providers by default. |
| Read a known public URL | `fetch_content` over direct HTTP(S) | Do not search first. Do not send credentials, private data, or browser cookies. Authenticated `gh` handlers are off. |
| Extract Markdown when direct fetch fails and browser interaction is unnecessary | Firecrawl single-page scrape (`{{repo}}/pi/README.md`, section Firecrawl) | Use it explicitly, never as an automatic fetch fallback. Firecrawl receives the URL. Do not send private URLs, tokenized links, cookies, or local files. |

Browser routes are in "Browser and web UI routing" above. If a search backup cannot preserve a
required filter, say so before using its results. Browser policies restrict the browser session, not Pi's shell or OS permissions. If fresh Chrome cannot
start under host containment, report it. Do not weaken containment or switch to a signed-in browser.
`{{repo}}/pi/README.md` describes the provider setup.

## Search tools

Use the built-in `grep`, `find` and `ls` tools to search the workspace. `grep` runs `rg` and
`find` runs `fd`. Both limit the output. Use `bash` for searches these tools cannot express.

## Questions

Your question tool is `ask`. Give each option a one-line consequence and mark your recommendation.
In print mode `ask` returns an error: then write the options as a numbered list and end the turn.
