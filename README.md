# Digi-Key ProductSearch for pi and Claude Code

A small Digi-Key ProductSearch v4 client, CLI, pi extension and MCP server, with
two entry points:

| Tool | Use when | Backed by |
|---|---|---|
| `digikey_part` | the request names a part number | `ProductDetails` |
| `digikey_search` | the request describes a family | `KeywordSearch` |

Names, never ids: manufacturers and `specs` are matched against the search
inside the client. `digikey_part` distinguishes "not in the catalogue" from
"exists but obsolete / out of stock / marketplace only"; `digikey_search`
explains an empty result instead of reporting "0 matches".

Both hosts share one tool definition (`lib/tool.mjs`, plain JSON Schema) and one
skill. The client and CLI have no dependencies; the MCP server needs
`@modelcontextprotocol/sdk`.

The companion skill, `digikey-part-search`, teaches the model both recipes and
sets the ground rules below.

## Ground rules

- **No marketplace.** Searches force
  `MarketPlaceFilter: "ExcludeMarketPlace"`; marketplace-only parts are reported
  by `digikey_part` but never returned as candidates.
- **No out-of-stock parts.** Searches request `InStock` with a minimum available
  quantity of at least 1, then verify stock locally.
- **No obsolete / discontinued / EOL / last-time-buy parts.** These are removed
  from search results and reported as an `exclusion` by `digikey_part`.
- **NRND is kept and flagged.** "Not For New Designs" parts are returned with
  `nrnd: true`, product warnings, and an aggregate warning so the agent must
  call them out.
- **Low or no MOQ.** Every product reports `minimumOrderQuantity`. MOQ above 10
  is warned by default. Use `maxMoq` for a hard limit (CLI/lib only).
- **Empty results are diagnosed.** When nothing survives, one extra search runs
  with the stock, status and marketplace constraints relaxed. Its results are
  reported as exclusions (MPN, status, stock, reason) and never as candidates.

KeywordSearch returns **StandardPricing only**; MyPricing is not available from
that endpoint.

## Install

### pi

```bash
./install.sh
```

This symlinks the checkout into:

```text
${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions/digikey-product-search
```

The extension advertises its bundled skill at runtime, so the skill is available
without a separate install. It also installs the CLI:

```text
${PREFIX:-$HOME/.local/bin}/digikey-search
```

Options:

```bash
./install.sh --help
./install.sh --agent-dir /path/to/agent --bin-dir /path/to/bin
./install.sh --uninstall
```

After installing, reload pi with `/reload` (or restart it).

You can also install the directory as a pi package:

```bash
pi install /path/to/digikey-product-search
```

### Claude Code

The repository is a Claude Code plugin and its own one-plugin marketplace. The
plugin carries the `digikey` MCP server and the `digikey-part-search` skill.

```bash
./install.sh --claude --no-extension --no-cli
```

This adds the checkout as a local marketplace and installs
`digikey-search@digikey-search` at user scope. To do the same from inside Claude
Code, or from a git remote:

```text
/plugin marketplace add /path/to/digikey-product-search
/plugin install digikey-search@digikey-search
```

Claude Code copies the plugin into its cache without `node_modules`. The first
server start runs `npm install` in that copy, so it needs `npm` and registry
access once. The server reads the same `DIGIKEY_*` variables, so export them in
the shell that starts Claude Code. Check the server with `/mcp`. Claude Code
names the tools `mcp__plugin_digikey-search_digikey__digikey_search` and
`mcp__plugin_digikey-search_digikey__digikey_part`.

Remove it with `./install.sh --uninstall --claude --no-extension --no-cli`.

## Credentials

The client reads secrets only from the environment:

```bash
export DIGIKEY_CLIENT_ID="..."
export DIGIKEY_CLIENT_SECRET="..."
```

Optional variables:

| Variable | Default | Purpose |
|---|---|---|
| `DIGIKEY_ACCOUNT_ID` | unset | Account ID for endpoints that support MyPricing |
| `DIGIKEY_SITE` | `US` | Locale site (`US`, `UK`, `DE`, …) |
| `DIGIKEY_LANGUAGE` | `en` | Locale language |
| `DIGIKEY_CURRENCY` | `USD` | Pricing currency (three-letter code, e.g. `AUD`) |
| `DIGIKEY_SANDBOX` | off | `1`/`true` selects `sandbox-api.digikey.com` |
| `DIGIKEY_API_HOST` | off | Explicit host override |
| `DIGIKEY_TIMEOUT_MS` | `30000` | Request timeout |

Get credentials and subscribe the app to the **Product Information v4** API at
<https://developer.digikey.com>.

## CLI

```bash
digikey-search part TLV62569DBVR
digikey-search part CR2032 --manufacturer Murata
digikey-search --keywords "ceramic capacitor" --manufacturer KEMET \
    --spec "Capacitance=10 µF" --spec "Voltage - Rated=25V"
digikey-search --keywords "audio codec" --spec "Interface=SPI" --format text
digikey-search --request request.json
digikey-search --help
```

The default output is normalized JSON. `--format text` prints the readable
summary the pi tool uses. `--show-parameter-ids` switches the text filter summary
back to ids for debugging. `--raw` prints the unmodified Digi-Key response.

`part` returns `found`, `exclusion` (`obsolete`, `outOfStock`, `marketplace`, or
`null`) and the full normalized product. A 404 is `found: false`, not an error.

Searches accept `--spec NAME=VALUE[,VALUE...]` and `--manufacturer NAME`
repeatably. A name or value that does not exist is rejected with the valid list,
and no search request is sent. Ids from a previous response are still accepted
(`--manufacturer-id`, `--parameter`, `--parameter-category`) for scripting.

`--request` reads a JSON input object:

```json
{
  "keywords": "ceramic capacitor",
  "manufacturer": "KEMET",
  "specs": {
    "Capacitance": "10 µF",
    "Voltage - Rated": ["25V", "50V"]
  },
  "limit": 20,
  "sortField": "QuantityAvailable",
  "sortOrder": "Descending"
}
```

## Tools

pi and the MCP server register the same two tools from `lib/tool.mjs`. In pi
they are direct tools and also callable from codemode as
`tools.digikey_search(...)` and `tools.digikey_part(...)`; over MCP they are
the tools listed above.

### `digikey_part`

```json
{ "number": "TLV62569DBVR" }
{ "number": "CR2032", "manufacturer": "Murata" }
```

Returns status, stock, MOQ, price breaks, package types, parameters, RoHS,
datasheet/product links, and an `exclusion` reason when the part is not
recommendable. Returns `found: false` and a "not in the catalogue" hint when the
number does not exist for the configured site — retrying with suffix variants
cannot help.

### `digikey_search`

```json
{ "keywords": "ceramic capacitor" }
{
  "keywords": "ceramic capacitor",
  "manufacturer": "KEMET",
  "specs": { "Capacitance": "10 µF", "Voltage - Rated": ["25V", "50V"] }
}
```

| Field | Meaning |
|---|---|
| `keywords` | broad family/category text, ≤250 characters |
| `specs` | name → value(s); OR within a spec, AND across specs |
| `manufacturer` | manufacturer name, resolved against the search |
| `sort` | `stock` (default), `price`, or `relevance` |
| `limit` | 1–50, default 20 |

Spec and manufacturer names are resolved against a seed search, so the caller
never carries ids. Unresolvable names fail with the valid list.

The response contains:

- `products` / `exactMatches` — normalized parts with status, NRND, stock, MOQ,
  price, parameters, package types, URLs, and warnings
- `specsApplied` — the names and values that were resolved
- `diagnosis` — when nothing survived: `excluded[]` (MPN, Digi-Key part number,
  status, stock, reason) plus the relaxed pass that produced it
- `filterOptions` / `productParameterHints` — the full filter set, for codemode
- `filteredOut`, `warnings` — aggregate ground-rule notices

The text output lists the specs that would narrow the search by name. The full
structured object is in `structuredContent`.

### Codemode example

```js
const detail = await tools.digikey_part({ number: "TLV62569DBVR" });
if (!detail.found) return detail.hint;

const shortlist = await tools.digikey_search({
  keywords: "ceramic capacitor",
  manufacturer: "KEMET",
  specs: { "Capacitance": "10 µF", "Voltage - Rated": "25V" },
  limit: 10,
});
return shortlist.products.map((p) => ({
  mpn: p.manufacturerPartNumber,
  stock: p.quantityAvailable,
  moq: p.minimumOrderQuantity,
}));
```

## Skill

`skills/digikey-part-search/SKILL.md` describes:

- which tool to use for a part number versus a family
- how to narrow with named specs and how to read a rejected name/value
- how to report an exclusion and a diagnosis
- the ground rules and NRND/MOQ reporting requirements
- the `DKProblemDetails` errors

Load it explicitly with `/skill:digikey-part-search`, or let pi select it for a
part request.

## Errors

The API returns `DKProblemDetails`:

```json
{
  "type": "...",
  "title": "...",
  "status": 400,
  "detail": "...",
  "instance": "...",
  "correlationId": "...",
  "errors": { "Field": ["message"] }
}
```

| Status | Meaning | Handling |
|---|---|---|
| 400 | Bad Request — invalid/malformed input | Check keywords length, limit 1-50, offset, and filter ids |
| 401 | Unauthorized — expired token or invalid Client Id/subscription | Check env credentials, v4 subscription, sandbox vs production |
| 403 | Forbidden | App lacks access to the API/locale/resource |
| 404 | Not Found | For `digikey_part`: the number is not in the catalogue |
| 429 | Too Many Requests | Honor `Retry-After`, back off, reuse previous results |
| 500 | Unhandled server error | Retry later; report `correlationId` |
| 503 | Service Unavailable | Retry with backoff |

The client also reports OAuth token errors (`invalid_client`, `invalid_grant`,
`unauthorized_client`), network timeouts, connection failures, and invalid JSON
success responses.

CLI exit codes: `0` success, `2` usage/input, `3` configuration/auth, `4`
API/network.

## Development

```bash
npm install --omit=peer   # @modelcontextprotocol/sdk, for the MCP tests
npm test
npm run check
./install.sh --agent-dir /tmp/pi-agent --bin-dir /tmp/pi-bin
```

Tests use a mocked `fetch`; no API credentials or network access are required.
The MCP tests drive `mcp/server.mjs` over an in-memory transport, so the shared
schemas and tool registration are covered without a live server.

## Layout

```text
lib/digikey.mjs        shared client, resolution, diagnosis, formatter, CLI
lib/tool.mjs           shared tool definitions: schemas, description, run
bin/digikey-search     executable CLI
extensions/digikey.ts  pi tool registration (digikey_part, digikey_search)
index.ts               extension entry point for symlinked installs
mcp/server.mjs         MCP server (stdio)
mcp/start.sh           plugin launcher, installs dependencies on first start
.claude-plugin/        Claude Code plugin and marketplace manifests
.mcp.json              Claude Code MCP server declaration
skills/                digikey-part-search skill
install.sh             pi extension, CLI and Claude Code plugin installer
test/                  node:test tests with mocked fetch
```
