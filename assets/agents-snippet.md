<!-- umami-harness:begin -->
<!-- umami-harness-version: {{VERSION}} (managed by "umami-harness install-skill"; edits inside these markers are replaced) -->
## Analytics (Umami)

Read this project's Umami analytics with umami-harness: `{{RUN}} <command> [--json]`. Report aggregates only.

- A refusal (`privacy_guard`, exit 5) is the answer: never work around it (no curl to Umami, no Umami MCP, no SQL).
  Every privacy refusal is exit 5; exit 2 is a mistake in the command.
- Never use the Umami API key outside umami-harness; never edit `privacy` or `events.valueProperties` in
  `umami-harness.config.json` without the project owner.
- Start with `doctor` when anything fails; read `error.fix` in the JSON envelope.

| Question | Command |
|---|---|
| Visitors, visits, views vs the previous period | `traffic [--days N \| --week last\|this \| --month last\|this] [--compare year] [--by day\|week\|month]` |
| One page | `traffic --page PATH`, `sources --page PATH` |
| Top pages, entry / exit pages | `pages [--entry \| --exit]` |
| Where visitors come from | `sources [--by channel\|referrer\|utm-source\|utm-medium\|utm-campaign\|country\|device]` |
| Is this event firing? never-fired events | `events` (`goal --event NAME`: the share of sessions) |
| Funnel / goal | `funnel [--ordered]` / `goal --path PATH \| --event NAME` |
| Setup and privacy health | `doctor`, `status`, `privacy` |
| Who visited, one visitor's sessions, city-level data | not available, by design (exit 5): say so and stop |
<!-- umami-harness:end -->
