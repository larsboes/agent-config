## Web tool routing

| Task | Use | Boundary |
| --- | --- | --- |
| Find public sources | `search_web` | Public search terms only. |
| Read a known public URL | `read_url_content` | Do not search first. Do not send credentials, private data or tokenized links. |
| Use a public page that needs interaction | `agent-browser` skill, not the built-in browser tools | The built-in browser (`open_browser_url`, `browser_subagent`) has no domain allowlist. |
