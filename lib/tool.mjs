/**
 * Agent-neutral definitions of the Digi-Key tools.
 *
 * Shared by the pi extension (`extensions/digikey.ts`) and the MCP server
 * (`mcp/server.mjs`). Schemas are plain JSON Schema so both hosts can use them
 * without a schema library.
 */

import {
  formatProductDetail,
  formatSearchText,
  resolveManufacturerId,
  searchKeyword,
  searchProductDetails,
} from "./digikey.mjs";

export const NAMESPACE = Object.freeze({
  name: "digikey",
  aliases: ["dk"],
  description: "Digi-Key ProductSearch v4",
  instructions:
    "Use digikey_part for a known part number and digikey_search for a family. Both return in-stock, non-marketplace parts only. Refine searches with named specs, never with ids.",
});

const ANNOTATIONS = Object.freeze({
  readOnlyHint: true,
  openWorldHint: true,
});

const openObject = { type: "object", additionalProperties: true };

const localeSchema = {
  type: "object",
  properties: {
    site: { type: "string" },
    language: { type: "string" },
    currency: { type: "string" },
  },
  required: ["site", "language", "currency"],
};

/* -------------------------------------------------------------------------- */
/* digikey_search                                                             */
/* -------------------------------------------------------------------------- */

export const SEARCH_INPUT_SCHEMA = {
  type: "object",
  properties: {
    keywords: {
      type: "string",
      minLength: 1,
      maxLength: 250,
      description:
        "Broad search text for a family or category, e.g. 'ceramic capacitor', 'buck converter', 'USB ESD protection'. Do not stuff constraints in here; put them in specs.",
    },
    specs: {
      type: "object",
      additionalProperties: {
        anyOf: [
          { type: "string" },
          { type: "array", items: { type: "string" }, minItems: 1 },
        ],
      },
      description:
        'Parametric filters by name, e.g. {"Voltage - Rated": ["25V", "50V"], "Capacitance": "10 µF"}. Values are OR-ed within a spec and AND-ed across specs. An unknown parameter or value is rejected with the valid list.',
    },
    manufacturer: {
      type: "string",
      description:
        "Manufacturer name, e.g. 'KEMET' or 'Texas Instruments'. Resolved against the manufacturers returned by the search.",
    },
    sort: {
      type: "string",
      enum: ["stock", "price", "relevance"],
      default: "stock",
      description:
        "Result order: 'stock' (default, highest availability first), 'price' (cheapest first), or 'relevance'.",
    },
    limit: {
      type: "integer",
      minimum: 1,
      maximum: 50,
      default: 20,
      description: "Number of products to return (1-50, default 20).",
    },
  },
  required: ["keywords"],
};

export const SEARCH_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    query: { type: "string" },
    localeUsed: localeSchema,
    apiProductsCount: { type: "integer" },
    returnedProductCount: { type: "integer" },
    returnedExactMatchCount: { type: "integer" },
    filteredOut: openObject,
    warnings: { type: "array", items: { type: "string" } },
    groundRules: openObject,
    request: openObject,
    products: { type: "array", items: {} },
    exactMatches: { type: "array", items: {} },
    filterOptions: openObject,
    productParameterHints: openObject,
    appliedParametricFilters: { type: "array", items: {} },
    specsApplied: { type: "array", items: {} },
    specsBaselineCount: { type: "integer" },
    diagnosis: openObject,
    notes: { type: "array", items: { type: "string" } },
  },
  required: [
    "query",
    "localeUsed",
    "apiProductsCount",
    "returnedProductCount",
    "returnedExactMatchCount",
    "filteredOut",
    "warnings",
    "groundRules",
    "request",
    "products",
    "exactMatches",
    "filterOptions",
    "productParameterHints",
    "appliedParametricFilters",
    "notes",
  ],
  additionalProperties: true,
};

/**
 * Run one `digikey_search` call and render the model-facing text.
 *
 * @param {object} params Tool arguments matching `SEARCH_INPUT_SCHEMA`.
 * @param {{signal?: AbortSignal, fetchImpl?: Function, env?: object}} [options]
 * @returns {Promise<{text: string, result: object}>} Text summary and the normalized response.
 */
export async function runDigikeySearch(params, options = {}) {
  const sort = params.sort ?? "stock";
  const sortOptions =
    sort === "stock"
      ? { sortField: "QuantityAvailable", sortOrder: "Descending" }
      : sort === "price"
        ? { sortField: "Price", sortOrder: "Ascending" }
        : {};

  const { response } = await searchKeyword(
    {
      keywords: params.keywords,
      specs: params.specs,
      manufacturer: params.manufacturer,
      limit: params.limit ?? 20,
      ...sortOptions,
    },
    options,
  );

  return { text: formatSearchText(response, { style: "spec" }), result: response };
}

/* -------------------------------------------------------------------------- */
/* digikey_part                                                               */
/* -------------------------------------------------------------------------- */

export const PART_INPUT_SCHEMA = {
  type: "object",
  properties: {
    number: {
      type: "string",
      minLength: 1,
      description:
        "Manufacturer part number (e.g. 'TLV62569DBVR') or Digi-Key part number (e.g. '296-47360-1-ND').",
    },
    manufacturer: {
      type: "string",
      description:
        "Manufacturer name or id, only when the part number is shared by several manufacturers (e.g. 'CR2032').",
    },
  },
  required: ["number"],
};

export const PART_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    found: { type: "boolean" },
    number: { type: "string" },
    reason: { type: ["string", "null"] },
    exclusion: { type: ["string", "null"] },
    localeUsed: localeSchema,
    product: { anyOf: [{ type: "object" }, { type: "null" }] },
    hint: { type: "string" },
  },
  required: ["found", "number", "localeUsed"],
  additionalProperties: true,
};

/**
 * Run one `digikey_part` call and render the model-facing text.
 *
 * @param {object} params Tool arguments matching `PART_INPUT_SCHEMA`.
 * @param {{signal?: AbortSignal, fetchImpl?: Function, env?: object}} [options]
 * @returns {Promise<{text: string, result: object}>} Text summary and the normalized lookup.
 */
export async function runDigikeyPart(params, options = {}) {
  const manufacturerId = params.manufacturer
    ? await resolveManufacturerId(params.number, params.manufacturer, options)
    : options.manufacturerId;
  const result = await searchProductDetails(params.number, { ...options, manufacturerId });
  return { text: formatProductDetail(result), result };
}

/* -------------------------------------------------------------------------- */
/* Tool registry                                                              */
/* -------------------------------------------------------------------------- */

export const SEARCH_TOOL = Object.freeze({
  name: "digikey_search",
  title: "Digi-Key Part Search",
  description:
    "Search Digi-Key for a part family and narrow it with named specs. " +
    "Returns in-stock, non-marketplace parts: obsolete/discontinued/EOL removed, NRND kept and flagged, MOQ reported. " +
    "When nothing survives those rules, the response explains what was excluded and why. " +
    "Use digikey_part instead when the user already gave a part number.",
  promptSnippet: "Search Digi-Key parts by family, narrowed with named specs",
  guidelines: [
    "Start with one broad keyword search and no specs, then add specs by name (e.g. {\"Voltage - Rated\": [\"50V\"]}).",
    "Spec names and values are matched against the search; an unknown name or value comes back with the valid list, so retry with one of those.",
    "If the response contains a diagnosis, report it: those parts were excluded because they are obsolete, out of stock, or marketplace only.",
    "When presenting results, call out NRND parts, high MOQ, stock levels and status. Prefer low/no-MOQ parts.",
  ],
  annotations: ANNOTATIONS,
  inputSchema: SEARCH_INPUT_SCHEMA,
  outputSchema: SEARCH_OUTPUT_SCHEMA,
  run: runDigikeySearch,
});

export const PART_TOOL = Object.freeze({
  name: "digikey_part",
  title: "Digi-Key Part",
  description:
    "Look up one part by manufacturer part number or Digi-Key part number. " +
    "Returns status, stock, MOQ, price breaks, package types, parameters, datasheet and product links. " +
    "A part that exists but is obsolete, out of stock, or marketplace only is reported as such rather than hidden; " +
    "a number that is not in the Digi-Key catalogue is reported as not found, so do not retry with suffix variants.",
  promptSnippet: "Look up one Digi-Key part by manufacturer or Digi-Key part number",
  guidelines: [
    "Use this whenever the request names a part number; do not search for a part number with digikey_search.",
    "If it answers 'not in the Digi-Key catalogue', report that and stop. Suffix variants will not match.",
    "If it answers EXCLUDED BY GROUND RULES, say which rule (obsolete, out of stock, marketplace only) and report stock and status.",
  ],
  annotations: ANNOTATIONS,
  inputSchema: PART_INPUT_SCHEMA,
  outputSchema: PART_OUTPUT_SCHEMA,
  run: runDigikeyPart,
});

export const TOOLS = Object.freeze([SEARCH_TOOL, PART_TOOL]);

/** @param {string} name @returns {object | undefined} */
export function findTool(name) {
  return TOOLS.find((tool) => tool.name === name);
}
