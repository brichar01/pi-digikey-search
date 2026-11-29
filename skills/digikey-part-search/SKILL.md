---
name: digikey-part-search
description: Look up or shortlist Digi-Key parts — one part by part number with digikey_part, or a family narrowed with named specs using digikey_search. Use when asked whether a part exists, how much it costs, what is in stock, or to find and compare parts by specs such as voltage, capacitance, interface, package, or manufacturer.
---

# Digi-Key parts

Two tools, both name-first:

| Tool | Use when | Returns |
|---|---|---|
| `digikey_part` | the request names a part number | one part, or "not in the catalogue" |
| `digikey_search` | the request describes a part family | a shortlist plus the specs that narrow it |

Never search for a part number with `digikey_search`. Never pass ids to
`digikey_search`; specs and manufacturers are matched by name.

## Ground rules

Enforced by both tools. State them when they change the answer.

1. **No marketplace.** Marketplace-only parts are reported as excluded, never
   recommended.
2. **No out-of-stock parts.** Stock is always reported; prefer high stock.
3. **No obsolete / discontinued / EOL parts.** They are reported as excluded so
   the reason is visible, but never offered as a candidate.
4. **NRND is kept but called out.** Flag it in the answer and do not present it
   as a good choice for a new design.
5. **Low or no MOQ.** Prefer MOQ 1 and report the MOQ of every shortlisted part.

## Recipe: a known part number

```
digikey_part({ number: "TLV62569DBVR" })
digikey_part({ number: "296-47360-1-ND" })
digikey_part({ number: "CR2032", manufacturer: "Murata" })   // shared MPN
```

Read the answer as one of three outcomes:

- **Found, in stock** — report status, stock, MOQ, price breaks, package,
  key parameters, datasheet.
- **Found but excluded** — say which rule: `obsolete`, `outOfStock`,
  `marketplace`. Report status and stock anyway.
- **Not in the Digi-Key catalogue** — say so once, with the site it was checked
  against. Do not retry with suffix variants (`-222MEB`, `,115`, …); the API
  does not match partial manufacturer codes.

## Recipe: a part family

1. Search broadly, no specs:

   ```
   digikey_search({ keywords: "ceramic capacitor" })
   digikey_search({ keywords: "buck converter" })
   ```

2. Add the constraints the request gives you, **by name**:

   ```
   digikey_search({
     keywords: "ceramic capacitor",
     manufacturer: "KEMET",
     specs: { "Capacitance": "10 µF", "Voltage - Rated": ["25V", "50V"] }
   })
   ```

   `keyword` stays broad; specs carry the constraints. Values within one spec
   are OR-ed, specs are AND-ed.

3. If a name or value does not exist, the tool answers with the valid list:

   ```
   "Voltage - Rated" has no value "25v". Valid: 6.3V, 10V, 16V, 25V, 50V, 100V.
   ```

   Retry with one of those values. Do not invent a value or fall back to
   keywords.

4. Read `Diagnosis` when the shortlist is empty. It lists the parts that
   matched the text but were excluded, with the reason. Report that instead of
   "no results" — "the 5 V parts we found are obsolete" is the useful answer.

### Spec names

Names are matched case- and space-insensitively (`voltage - rated`, `25v`,
`10 µF` all work), against the parameters of that search. If a spec is
ambiguous the tool lists the parameters; use the exact name from that list.

Common ones: `Capacitance`, `Voltage - Rated`, `Tolerance`, `Temperature
Coefficient`, `Package / Case`, `Current - Output`, `Voltage - Input (Max)`,
`Interface`, `Number of Channels`, `Mounting Type`.

### Filter on properties, not intent tags

Filter and judge on properties of the part itself: voltage ratings,
capacitance, channel count, data interface, package. Tags such as `Applications`
are marketing hints, tagged inconsistently — for example `USBLC6-4SC6`, a USB
ESD array, is tagged `Ethernet`. Do not filter on a tag when an electrical
parameter can express the need, and never reject a part because of its tag. When
the two disagree, the electrical parameter or the datasheet wins.

## Presenting a shortlist

For each part: Digi-Key part number, manufacturer part number, description, the
parameters that satisfy the request, `status` (and NRND), stock, MOQ, price and
currency, package, and the product/datasheet links. Mention the ground rules in
one line when a part was excluded or flagged.

## CLI

The same client is a CLI:

```bash
digikey-search part TLV62569DBVR
digikey-search part CR2032 --manufacturer Murata
digikey-search --keywords "ceramic capacitor" --spec "Voltage - Rated=25V,50V" --format text
digikey-search --keywords "buck converter" --manufacturer "Texas Instruments" --limit 10
```

`--format text` prints the same summary the tool returns; the default is JSON,
including `diagnosis` and `specsApplied`.

## Errors

| Status | Meaning | What to do |
|---|---|---|
| 400 | input invalid | check keywords length (≤250) and limit (1–50) |
| 401/403 | credentials, subscription, or locale | do not retry blindly |
| 429 | rate limit | back off, honour `Retry-After`, reuse earlier results |
| 500/503 | upstream failure | retry later |

A 404 from `digikey_part` is not an error: it means the number is not in the
Digi-Key catalogue for this site.
