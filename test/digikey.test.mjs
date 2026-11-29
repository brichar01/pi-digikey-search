import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../mcp/server.mjs";
import {
  DigiKeyApiError,
  DigiKeyConfigError,
  DigiKeyInputError,
  buildKeywordRequest,
  clearTokenCache,
  formatProductDetail,
  formatSearchText,
  resolveConfig,
  resolveManufacturerId,
  runCli,
  searchKeyword,
  searchProductDetails,
} from "../lib/digikey.mjs";

const ENV = {
  DIGIKEY_CLIENT_ID: "client-id",
  DIGIKEY_CLIENT_SECRET: "client-secret",
  DIGIKEY_SITE: "US",
  DIGIKEY_LANGUAGE: "en",
  DIGIKEY_CURRENCY: "USD",
};

function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      ...headers,
    },
  });
}

function product(overrides = {}) {
  return {
    Description: {
      ProductDescription: "Stereo audio codec, 192 kHz, SPI",
      DetailedDescription: "Stereo audio codec with SPI control",
    },
    Manufacturer: { Id: 296, Name: "Texas Instruments" },
    ManufacturerProductNumber: "PCM1860",
    UnitPrice: 4.2,
    ProductUrl: "https://www.digikey.com/product-detail/example",
    DatasheetUrl: "https://example.com/datasheet.pdf",
    PhotoUrl: null,
    QuantityAvailable: 1000,
    ProductStatus: { Id: 1, Status: "Active" },
    Category: {
      CategoryId: 3,
      ParentId: 0,
      Name: "Capacitors",
      ProductCount: 0,
      ChildCategories: [
        {
          CategoryId: 60,
          ParentId: 3,
          Name: "Ceramic Capacitors",
          ProductCount: 0,
          ChildCategories: [],
        },
      ],
    },
    ProductVariations: [
      {
        DigiKeyProductNumber: "296-1234-ND",
        PackageType: { Id: 1, Name: "Cut Tape" },
        StandardPricing: [{ BreakQuantity: 1, UnitPrice: 4.2, TotalPrice: 4.2 }],
        MyPricing: [],
        MarketPlace: false,
        QuantityAvailableforPackageType: 1000,
        MinimumOrderQuantity: 1,
      },
    ],
    Parameters: [
      {
        ParameterId: 42,
        ParameterText: "Interface",
        ParameterType: "String",
        ValueId: "10",
        ValueText: "SPI",
      },
      {
        ParameterId: 43,
        ParameterText: "Voltage - Rated",
        ParameterType: "UnitOfMeasure",
        ValueId: "50",
        ValueText: "50 V",
      },
    ],
    ...overrides,
  };
}

function keywordResponse(products = [product()], overrides = {}) {
  return {
    ProductsCount: products.length,
    Products: products,
    ExactMatches: [],
    FilterOptions: {
      Manufacturers: [
        { Id: 296, Value: "Texas Instruments", ProductCount: 30 },
        { Id: 584, Value: "Analog Devices Inc.", ProductCount: 20 },
      ],
      Packaging: [{ Id: 1, Value: "Cut Tape", ProductCount: 100 }],
      Status: [
        { Id: 1, Value: "Active", ProductCount: 100 },
        { Id: 2, Value: "Not For New Designs", ProductCount: 5 },
      ],
      Series: [{ Id: 10, Value: "PCM", ProductCount: 10 }],
      ParametricFilters: [
        {
          Category: { Id: 52, Value: "Audio Codecs", ProductCount: 50 },
          ParameterType: "String",
          ParameterId: 42,
          ParameterName: "Interface",
          FilterValues: [
            { ProductCount: 20, ValueId: "10", ValueName: "SPI", RangeFilterType: null },
          ],
        },
        {
          Category: { Id: 52, Value: "Audio Codecs", ProductCount: 50 },
          ParameterType: "UnitOfMeasure",
          ParameterId: 43,
          ParameterName: "Voltage - Rated",
          FilterValues: [
            { ProductCount: 10, ValueId: "50", ValueName: "50 V", RangeFilterType: "Min" },
          ],
        },
      ],
      TopCategories: [
        {
          RootCategory: { Id: 1, Name: "Integrated Circuits", ProductCount: 500 },
          Category: { Id: 52, Name: "Audio Codecs", ProductCount: 50 },
          Score: 1,
          ImageUrl: null,
        },
      ],
      MarketPlaceFilters: ["NoFilter", "ExcludeMarketPlace", "MarketPlaceOnly"],
    },
    SearchLocaleUsed: { Site: "US", Language: "en", Currency: "USD" },
    AppliedParametricFiltersDto: [{ Id: 42, Text: "Interface: SPI", Priority: 1 }],
    ...overrides,
  };
}

function makeFetch({
  searchResponse = keywordResponse(),
  searchResponses,
  searchStatus = 200,
  searchHeaders = {},
  tokenStatus = 200,
  productDetails = {},
} = {}) {
  const calls = [];
  let searchIndex = 0;
  const fetchImpl = async (url, init = {}) => {
    const target = String(url);
    calls.push({ url: target, init });
    if (target.includes("/v1/oauth2/token")) {
      if (tokenStatus !== 200) {
        return jsonResponse(
          { error: "invalid_client", error_description: "Invalid client credentials" },
          { status: tokenStatus },
        );
      }
      return jsonResponse({ access_token: "test-token", token_type: "Bearer", expires_in: 600 });
    }
    if (target.includes("/productdetails")) {
      const key = Object.keys(productDetails).find((entry) =>
        target.includes(`/${encodeURIComponent(entry)}/productdetails`),
      );
      const detail = productDetails[key ?? "default"] ?? { status: 404, body: {} };
      return jsonResponse(detail.body ?? {}, { status: detail.status ?? 200 });
    }
    const response = searchResponses
      ? searchResponses[Math.min(searchIndex, searchResponses.length - 1)]
      : searchResponse;
    searchIndex += 1;
    return jsonResponse(response, { status: searchStatus, headers: searchHeaders });
  };
  return { calls, fetchImpl };
}

describe("configuration", () => {
  beforeEach(() => clearTokenCache());

  test("requires client id and secret", () => {
    assert.throws(() => resolveConfig({}, {}), DigiKeyConfigError);
    try {
      resolveConfig({}, {});
    } catch (error) {
      assert.deepEqual(error.missing, ["DIGIKEY_CLIENT_ID", "DIGIKEY_CLIENT_SECRET"]);
    }
  });

  test("normalizes locale and sandbox", () => {
    const config = resolveConfig(
      {},
      { ...ENV, DIGIKEY_SITE: "de", DIGIKEY_LANGUAGE: "EN", DIGIKEY_CURRENCY: "eur", DIGIKEY_SANDBOX: "true" },
    );
    assert.equal(config.site, "DE");
    assert.equal(config.language, "en");
    assert.equal(config.currency, "EUR");
    assert.equal(config.host, "sandbox-api.digikey.com");
  });
});

describe("request construction", () => {
  beforeEach(() => clearTokenCache());

  test("forces ground rules and keeps caller filters", async () => {
    const { calls, fetchImpl } = makeFetch();
    const result = await searchKeyword(
      {
        keywords: "  audio codec  ",
        limit: 999,
        offset: -3,
        manufacturerIds: ["296"],
        statusIds: ["2"],
        parameters: [{ parameterId: 42, valueIds: ["10"] }],
        parameterCategoryId: "52",
        minQuantityAvailable: 0,
        sortField: "QuantityAvailable",
      },
      { env: ENV, fetchImpl },
    );

    assert.equal(calls.length, 2);
    const searchCall = calls[1];
    assert.match(searchCall.url, /\/products\/v4\/search\/keyword$/);
    assert.equal(searchCall.init.headers.Authorization, "Bearer test-token");
    assert.equal(searchCall.init.headers["X-DIGIKEY-Client-Id"], "client-id");
    assert.equal(searchCall.init.headers["X-DIGIKEY-Locale-Site"], "US");

    const body = JSON.parse(searchCall.init.body);
    assert.equal(body.Keywords, "audio codec");
    assert.equal(body.Limit, 50);
    assert.equal(body.Offset, 0);
    assert.equal(body.FilterOptionsRequest.MarketPlaceFilter, "ExcludeMarketPlace");
    assert.deepEqual(body.FilterOptionsRequest.SearchOptions, ["InStock"]);
    assert.equal(body.FilterOptionsRequest.MinimumQuantityAvailable, 1);
    assert.deepEqual(body.FilterOptionsRequest.ManufacturerFilter, [{ Id: "296" }]);
    assert.deepEqual(body.FilterOptionsRequest.StatusFilter, [{ Id: "2" }]);
    assert.deepEqual(body.FilterOptionsRequest.ParameterFilterRequest, {
      ParameterFilters: [{ ParameterId: 42, FilterValues: [{ Id: "10" }] }],
      CategoryFilter: { Id: "52" },
    });
    assert.deepEqual(body.SortOptions, { Field: "QuantityAvailable", SortOrder: "Descending" });
    assert.equal(result.response.query, "audio codec");
  });

  test("rejects invalid keywords and input IDs", () => {
    assert.throws(() => buildKeywordRequest({}), DigiKeyInputError);
    assert.throws(() => buildKeywordRequest({ keywords: "x".repeat(251) }), DigiKeyInputError);
    assert.throws(
      () => buildKeywordRequest({ keywords: "codec", parameters: [{ parameterId: 42, valueIds: [] }] }),
      DigiKeyInputError,
    );
  });

  test("caches the OAuth token across searches", async () => {
    const { calls, fetchImpl } = makeFetch();
    await searchKeyword({ keywords: "codec" }, { env: ENV, fetchImpl });
    await searchKeyword({ keywords: "codec" }, { env: ENV, fetchImpl });
    const tokenCalls = calls.filter((call) => call.url.includes("/v1/oauth2/token"));
    assert.equal(tokenCalls.length, 1);
    assert.equal(calls.length, 3);
  });
});

describe("normalization and ground rules", () => {
  beforeEach(() => clearTokenCache());

  test("removes marketplace, out-of-stock, and obsolete parts; flags NRND and MOQ", async () => {
    const nrnd = product({
      ManufacturerProductNumber: "NRND-1",
      ProductStatus: { Id: 2, Status: "Not For New Designs" },
      ProductVariations: [
        {
          DigiKeyProductNumber: "NRND-1-ND",
          PackageType: { Id: 1, Name: "Cut Tape" },
          StandardPricing: [{ BreakQuantity: 1, UnitPrice: 2, TotalPrice: 2 }],
          MarketPlace: false,
          QuantityAvailableforPackageType: 50,
          MinimumOrderQuantity: 25,
        },
      ],
    });
    const obsolete = product({
      ManufacturerProductNumber: "OLD-1",
      ProductStatus: { Id: 3, Status: "Obsolete" },
    });
    const outOfStock = product({
      ManufacturerProductNumber: "OOS-1",
      QuantityAvailable: 0,
      ProductVariations: [
        {
          DigiKeyProductNumber: "OOS-1-ND",
          PackageType: { Id: 1, Name: "Cut Tape" },
          MarketPlace: false,
          QuantityAvailableforPackageType: 0,
          MinimumOrderQuantity: 1,
        },
      ],
    });
    const marketplace = product({
      ManufacturerProductNumber: "MKT-1",
      ProductVariations: [
        {
          DigiKeyProductNumber: "MKT-1-ND",
          PackageType: { Id: 1, Name: "Cut Tape" },
          MarketPlace: true,
          QuantityAvailableforPackageType: 500,
          MinimumOrderQuantity: 1,
        },
      ],
    });

    const { fetchImpl } = makeFetch({
      searchResponse: keywordResponse([product(), nrnd, obsolete, outOfStock, marketplace]),
    });
    const result = await searchKeyword({ keywords: "codec" }, { env: ENV, fetchImpl });

    assert.equal(result.response.products.length, 2);
    assert.equal(result.response.products[0].manufacturerPartNumber, "PCM1860");
    assert.equal(result.response.products[1].manufacturerPartNumber, "NRND-1");
    assert.equal(result.response.products[1].nrnd, true);
    assert.equal(result.response.products[1].minimumOrderQuantity, 25);
    assert.match(result.response.products[1].warnings.join(" "), /NRND/);
    assert.match(result.response.products[1].warnings.join(" "), /High MOQ/);
    assert.deepEqual(result.response.filteredOut, {
      marketplace: 1,
      outOfStock: 1,
      obsolete: 1,
      highMoq: 0,
      malformed: 0,
    });
    assert.ok(result.response.warnings.some((warning) => /NRND/.test(warning)));
    assert.ok(result.response.warnings.some((warning) => /MOQ/.test(warning)));
  });

  test("applies optional maxMoq hard filter", async () => {
    const highMoq = product({
      ManufacturerProductNumber: "HIGH-MOQ",
      ProductVariations: [
        {
          DigiKeyProductNumber: "HIGH-MOQ-ND",
          PackageType: { Id: 1, Name: "Reel" },
          StandardPricing: [{ BreakQuantity: 100, UnitPrice: 1, TotalPrice: 100 }],
          MarketPlace: false,
          QuantityAvailableforPackageType: 1000,
          MinimumOrderQuantity: 100,
        },
      ],
    });
    const { fetchImpl } = makeFetch({ searchResponse: keywordResponse([product(), highMoq]) });
    const result = await searchKeyword(
      { keywords: "codec", maxMoq: 10 },
      { env: ENV, fetchImpl },
    );
    assert.equal(result.response.products.length, 1);
    assert.equal(result.response.filteredOut.highMoq, 1);
    assert.ok(result.response.warnings.some((warning) => /maxMoq=10/.test(warning)));
  });

  test("normalizes filter options and formats IDs for the model", async () => {
    const { fetchImpl } = makeFetch();
    const result = await searchKeyword({ keywords: "codec" }, { env: ENV, fetchImpl });
    const filters = result.response.filterOptions;
    assert.equal(filters.manufacturers[0].id, "296");
    assert.equal(filters.parameters[0].parameterId, 42);
    assert.equal(filters.parameters[0].values[0].valueId, "10");
    assert.equal(filters.parameters[1].values[0].rangeFilterType, "Min");

    const text = formatSearchText(result.response);
    assert.match(text, /Texas Instruments \(id=296/);
    assert.match(text, /Voltage - Rated \[parameterId=43\]/);
    assert.match(text, /50 V \(id=50/);
    assert.match(text, /Applied parametric filters: Interface: SPI/);
    assert.equal(result.response.productParameterHints.parameters.length, 0);
  });

  test("preserves child categories and derives product parameter hints when needed", async () => {
    const base = keywordResponse();
    const responseWithoutParametricFilters = keywordResponse([product()], {
      FilterOptions: {
        ...base.FilterOptions,
        ParametricFilters: [],
        TopCategories: [],
      },
    });
    const { fetchImpl } = makeFetch({ searchResponse: responseWithoutParametricFilters });
    const result = await searchKeyword({ keywords: "ceramic capacitor" }, { env: ENV, fetchImpl });

    assert.equal(result.response.products[0].category.categoryId, 3);
    assert.equal(result.response.products[0].category.childCategories[0].categoryId, 60);
    assert.equal(result.response.products[0].category.childCategories[0].name, "Ceramic Capacitors");

    const hints = result.response.productParameterHints;
    assert.match(hints.reason, /filterOptions\.parameters was empty/);
    assert.deepEqual(hints.categories, [
      { id: "60", name: "Ceramic Capacitors", productCount: 1 },
    ]);

    const interfaceHint = hints.parameters.find((parameter) => parameter.parameterId === 42);
    assert.equal(interfaceHint.parameterName, "Interface");
    assert.equal(interfaceHint.parameterType, "String");
    assert.deepEqual(interfaceHint.categoryIds, ["60"]);
    assert.deepEqual(interfaceHint.values, [
      {
        valueId: "10",
        name: "SPI",
        productCount: 1,
        categoryIds: ["60"],
      },
    ]);

    const text = formatSearchText(result.response);
    assert.match(text, /Product-derived parametric filter hints/);
    assert.match(text, /parameterCategoryId candidates: Ceramic Capacitors \(id=60, count=1\)/);
    assert.match(text, /Interface \[parameterId=42\]/);
    assert.match(text, /SPI \(id=10, count=1\)/);

    const textWithIds = formatSearchText(result.response, { includeParameterIds: true });
    assert.match(textWithIds, /Interface=SPI \[parameterId=42, valueId=10\]/);
  });
});

describe("errors", () => {
  beforeEach(() => clearTokenCache());

  test("formats DKProblemDetails and Retry-After for 429", async () => {
    const problem = {
      type: "https://tools.ietf.org/html/rfc7231#section-6.5.29",
      title: "Too Many Requests",
      status: 429,
      detail: "Rate limit exceeded for this subscription.",
      instance: "/products/v4/search/keyword",
      correlationId: "corr-123",
      errors: { Keywords: ["Too many requests"] },
    };
    const { fetchImpl } = makeFetch({
      searchStatus: 429,
      searchHeaders: { "retry-after": "7" },
      searchResponse: problem,
    });

    await assert.rejects(
      () => searchKeyword({ keywords: "codec" }, { env: ENV, fetchImpl }),
      (error) => {
        assert.ok(error instanceof DigiKeyApiError);
        assert.equal(error.status, 429);
        assert.equal(error.retryAfter, 7);
        assert.equal(error.correlationId, "corr-123");
        assert.match(error.message, /HTTP 429 Too Many Requests/);
        assert.match(error.message, /Rate limit exceeded/);
        assert.match(error.message, /retryAfter: 7 second/);
        assert.match(error.message, /hint: Back off/);
        return true;
      },
    );
  });

  test("reports OAuth token errors without leaking the secret", async () => {
    const { fetchImpl } = makeFetch({ tokenStatus: 401 });
    await assert.rejects(
      () => searchKeyword({ keywords: "codec" }, { env: ENV, fetchImpl }),
      (error) => {
        assert.ok(error instanceof DigiKeyApiError);
        assert.equal(error.status, 401);
        assert.match(error.message, /invalid_client/);
        assert.doesNotMatch(error.message, /client-secret/);
        return true;
      },
    );
  });
});

describe("CLI", () => {
  beforeEach(() => clearTokenCache());

  test("prints normalized JSON and applies defaults", async () => {
    const { calls, fetchImpl } = makeFetch();
    let stdout = "";
    let stderr = "";
    const code = await runCli(
      ["--keywords", "codec", "--limit", "5", "--manufacturer-id", "296"],
      {
        env: ENV,
        fetchImpl,
        stdout: (text) => {
          stdout += `${text}\n`;
        },
        stderr: (text) => {
          stderr += `${text}\n`;
        },
      },
    );

    assert.equal(code, 0, stderr);
    const output = JSON.parse(stdout);
    assert.equal(output.returnedProductCount, 1);
    assert.equal(output.filteredOut.marketplace, 0);
    const body = JSON.parse(calls[1].init.body);
    assert.equal(body.Limit, 5);
    assert.equal(body.FilterOptionsRequest.MarketPlaceFilter, "ExcludeMarketPlace");
  });

  test("text output can include product parameter IDs and derived hints", async () => {
    const base = keywordResponse();
    const { fetchImpl } = makeFetch({
      searchResponse: keywordResponse([product()], {
        FilterOptions: {
          ...base.FilterOptions,
          ParametricFilters: [],
        },
      }),
    });
    let stdout = "";
    let stderr = "";
    const code = await runCli(
      ["--keywords", "codec", "--format", "text", "--show-parameter-ids"],
      {
        env: ENV,
        fetchImpl,
        stdout: (text) => {
          stdout += `${text}\n`;
        },
        stderr: (text) => {
          stderr += `${text}\n`;
        },
      },
    );

    assert.equal(code, 0, stderr);
    assert.match(stdout, /Product-derived parametric filter hints/);
    assert.match(stdout, /Interface=SPI \[parameterId=42, valueId=10\]/);
    assert.match(stdout, /parameterCategoryId candidates: Ceramic Capacitors \(id=60/);
  });

  test("returns usage error without keywords", async () => {
    let stderr = "";
    const code = await runCli([], {
      env: ENV,
      fetchImpl: makeFetch().fetchImpl,
      stdout: () => {},
      stderr: (text) => {
        stderr += `${text}\n`;
      },
    });
    assert.equal(code, 2);
    assert.match(stderr, /keywords/);
  });
});

function obsoleteProduct(overrides = {}) {
  return product({
    ManufacturerProductNumber: "OLD-1",
    ProductStatus: { Id: 3, Status: "Obsolete" },
    QuantityAvailable: 0,
    ProductVariations: [
      {
        DigiKeyProductNumber: "OLD-1-ND",
        PackageType: { Id: 1, Name: "Cut Tape" },
        StandardPricing: [{ BreakQuantity: 1, UnitPrice: 1, TotalPrice: 1 }],
        MarketPlace: false,
        QuantityAvailableforPackageType: 0,
        MinimumOrderQuantity: 1,
      },
    ],
    ...overrides,
  });
}

function marketplaceProduct(overrides = {}) {
  return product({
    ManufacturerProductNumber: "MKT-ONLY",
    QuantityAvailable: 500,
    ProductVariations: [
      {
        DigiKeyProductNumber: "MKT-ONLY-ND",
        PackageType: { Id: 1, Name: "Cut Tape" },
        StandardPricing: [{ BreakQuantity: 1, UnitPrice: 3, TotalPrice: 3 }],
        MarketPlace: true,
        QuantityAvailableforPackageType: 500,
        MinimumOrderQuantity: 1,
      },
    ],
    ...overrides,
  });
}

function detailsResponse(rawProduct) {
  return {
    SearchLocaleUsed: { Site: "US", Language: "en", Currency: "USD" },
    Product: rawProduct,
  };
}

describe("part lookup", () => {
  beforeEach(() => clearTokenCache());

  test("looks up one part and reports stock, price breaks and links", async () => {
    const { calls, fetchImpl } = makeFetch({
      productDetails: { PCM1860: { body: detailsResponse(product()) } },
    });

    const result = await searchProductDetails("PCM1860", { env: ENV, fetchImpl });

    assert.equal(calls.length, 2);
    assert.equal(
      calls[1].url,
      "https://api.digikey.com/products/v4/search/PCM1860/productdetails",
    );
    assert.equal(calls[1].init.method, "GET");
    assert.equal(calls[1].init.headers.Authorization, "Bearer test-token");
    assert.equal(calls[1].init.headers["X-DIGIKEY-Locale-Site"], "US");

    assert.equal(result.found, true);
    assert.equal(result.exclusion, null);
    assert.equal(result.product.quantityAvailable, 1000);
    assert.equal(result.product.priceBreaks[0].unitPrice, 4.2);

    const text = formatProductDetail(result);
    assert.match(text, /296-1234-ND — Texas Instruments PCM1860/);
    assert.match(text, /in stock, not marketplace, not obsolete/);
    assert.match(text, /price: USD 4.20 @1/);
    assert.match(text, /datasheet: https:\/\/example.com\/datasheet.pdf/);
  });

  test("reports an obsolete part as excluded, not as missing", async () => {
    const { fetchImpl } = makeFetch({
      productDetails: { "GRM21BR71A475KA73L": { body: detailsResponse(obsoleteProduct()) } },
    });
    const result = await searchProductDetails("GRM21BR71A475KA73L", { env: ENV, fetchImpl });

    assert.equal(result.found, true);
    assert.equal(result.exclusion, "obsolete");
    assert.equal(result.product.quantityAvailable, 0);
    assert.match(formatProductDetail(result), /EXCLUDED BY GROUND RULES: obsolete/);
  });

  test("reports a marketplace-only part as excluded", async () => {
    const { fetchImpl } = makeFetch({
      productDetails: { "MKT-ONLY": { body: detailsResponse(marketplaceProduct()) } },
    });
    const result = await searchProductDetails("MKT-ONLY", { env: ENV, fetchImpl });

    assert.equal(result.found, true);
    assert.equal(result.exclusion, "marketplace");
    assert.match(formatProductDetail(result), /EXCLUDED BY GROUND RULES: marketplace/);
  });

  test("reports a 404 as not found without throwing", async () => {
    const { fetchImpl } = makeFetch({
      productDetails: {
        "XAL4020-222MEB": {
          status: 404,
          body: { title: "Not Found", status: 404, detail: "Requested Product not found" },
        },
      },
    });
    const result = await searchProductDetails("XAL4020-222MEB", { env: ENV, fetchImpl });

    assert.equal(result.found, false);
    assert.equal(result.reason, "notFound");
    assert.equal(result.product, null);

    const text = formatProductDetail(result);
    assert.match(text, /XAL4020-222MEB — not in the Digi-Key catalogue \(site=US/);
    assert.match(text, /Suffix variants will not match/);
  });

  test("resolves a manufacturer name for an ambiguous MPN", async () => {
    const { calls, fetchImpl } = makeFetch({
      productDetails: { PCM1860: { body: detailsResponse(product()) } },
    });

    const manufacturerId = await resolveManufacturerId("PCM1860", "texas instruments", {
      env: ENV,
      fetchImpl,
    });
    assert.equal(manufacturerId, "296");

    await searchProductDetails("PCM1860", { env: ENV, fetchImpl, manufacturerId });
    assert.match(calls[2].url, /\?manufacturerId=296$/);
  });
});

describe("spec resolution", () => {
  beforeEach(() => clearTokenCache());

  test("resolves spec and manufacturer names to ids", async () => {
    const { calls, fetchImpl } = makeFetch({
      searchResponses: [keywordResponse(), keywordResponse()],
    });

    const result = await searchKeyword(
      {
        keywords: "audio codec",
        manufacturer: "texas instruments",
        specs: { "Voltage - Rated": ["50 V"], interface: "spi" },
      },
      { env: ENV, fetchImpl },
    );

    assert.equal(calls.length, 3);
    const seed = JSON.parse(calls[1].init.body);
    assert.equal(seed.Limit, 50);
    assert.equal(seed.FilterOptionsRequest.ParameterFilterRequest, undefined);
    assert.equal(seed.FilterOptionsRequest.ManufacturerFilter, undefined);

    const final = JSON.parse(calls[2].init.body);
    assert.deepEqual(final.FilterOptionsRequest.ManufacturerFilter, [{ Id: "296" }]);
    assert.deepEqual(final.FilterOptionsRequest.ParameterFilterRequest, {
      ParameterFilters: [
        { ParameterId: 43, FilterValues: [{ Id: "50" }] },
        { ParameterId: 42, FilterValues: [{ Id: "10" }] },
      ],
      CategoryFilter: { Id: "60" },
    });

    assert.deepEqual(
      result.response.specsApplied.map((entry) => entry.parameterName),
      ["Voltage - Rated", "Interface"],
    );
    assert.match(
      formatSearchText(result.response, { style: "spec" }),
      /Specs applied: Voltage - Rated=50 V; Interface=spi/,
    );
  });

  test("matches names and values regardless of case, spacing and micro sign", async () => {
    const { calls, fetchImpl } = makeFetch({
      searchResponses: [keywordResponse(), keywordResponse()],
    });
    await searchKeyword(
      { keywords: "audio codec", specs: { "voltage - rated": "50v" } },
      { env: ENV, fetchImpl },
    );
    const final = JSON.parse(calls[2].init.body);
    assert.deepEqual(final.FilterOptionsRequest.ParameterFilterRequest, {
      ParameterFilters: [{ ParameterId: 43, FilterValues: [{ Id: "50" }] }],
      CategoryFilter: { Id: "60" },
    });
  });

  test("rejects an unknown value with the valid list and stops", async () => {
    const { calls, fetchImpl } = makeFetch({ searchResponses: [keywordResponse()] });
    await assert.rejects(
      () =>
        searchKeyword(
          { keywords: "audio codec", specs: { "Voltage - Rated": "25V" } },
          { env: ENV, fetchImpl },
        ),
      (error) => {
        assert.ok(error instanceof DigiKeyInputError);
        assert.match(error.message, /"Voltage - Rated" has no value "25V"/);
        assert.match(error.message, /Valid: 50 V/);
        return true;
      },
    );
    assert.equal(calls.length, 2);
  });

  test("rejects an unknown parameter with the parameter list", async () => {
    const { fetchImpl } = makeFetch({ searchResponses: [keywordResponse()] });
    await assert.rejects(
      () =>
        searchKeyword(
          { keywords: "audio codec", specs: { "Output Voltage": "3.3V" } },
          { env: ENV, fetchImpl },
        ),
      (error) => {
        assert.ok(error instanceof DigiKeyInputError);
        assert.match(error.message, /"Output Voltage" is not a parameter of this search/);
        assert.match(error.message, /Voltage - Rated/);
        return true;
      },
    );
  });

  test("rejects an unknown manufacturer with the list", async () => {
    const { fetchImpl } = makeFetch({ searchResponses: [keywordResponse()] });
    await assert.rejects(
      () => searchKeyword({ keywords: "audio codec", manufacturer: "Foo" }, { env: ENV, fetchImpl }),
      (error) => {
        assert.ok(error instanceof DigiKeyInputError);
        assert.match(error.message, /No manufacturer matching "Foo"/);
        assert.match(error.message, /Texas Instruments/);
        return true;
      },
    );
  });
});

describe("empty-result diagnosis", () => {
  beforeEach(() => clearTokenCache());

  test("explains what the ground rules excluded", async () => {
    const { calls, fetchImpl } = makeFetch({
      searchResponses: [
        keywordResponse([], { ProductsCount: 0 }),
        keywordResponse([obsoleteProduct()], { ProductsCount: 1 }),
      ],
    });

    const result = await searchKeyword(
      { keywords: "GRM21BR71A475KA73L" },
      { env: ENV, fetchImpl },
    );

    assert.equal(calls.length, 3);
    const relaxed = JSON.parse(calls[2].init.body);
    assert.deepEqual(relaxed.FilterOptionsRequest.SearchOptions, []);
    assert.equal(relaxed.FilterOptionsRequest.MinimumQuantityAvailable, 0);
    assert.equal(relaxed.FilterOptionsRequest.MarketPlaceFilter, "NoFilter");
    assert.equal(relaxed.Limit, 50);

    assert.equal(result.response.returnedProductCount, 0);
    assert.equal(result.response.diagnosis.excluded[0].manufacturerPartNumber, "OLD-1");
    assert.equal(result.response.diagnosis.excluded[0].reason, "obsolete");

    const text = formatSearchText(result.response, { style: "spec" });
    assert.match(text, /Diagnosis — nothing met the ground rules/);
    assert.match(text, /OLD-1 \(OLD-1-ND\) — obsolete/);
  });

  test("says so when Digi-Key has no match at all", async () => {
    const { fetchImpl } = makeFetch({
      searchResponses: [
        keywordResponse([], { ProductsCount: 0 }),
        keywordResponse([], { ProductsCount: 0 }),
      ],
    });
    const result = await searchKeyword({ keywords: "XAL4020-222MEB" }, { env: ENV, fetchImpl });

    assert.deepEqual(result.response.diagnosis.excluded, []);
    const text = formatSearchText(result.response, { style: "spec" });
    assert.match(text, /no match at all/);
    assert.match(text, /digikey_part/);
  });

  test("does not add a diagnosis when parts were returned", async () => {
    const { calls, fetchImpl } = makeFetch();
    const result = await searchKeyword({ keywords: "audio codec" }, { env: ENV, fetchImpl });
    assert.equal(calls.length, 2);
    assert.equal(result.response.diagnosis, undefined);
  });
});

describe("CLI part and specs", () => {
  beforeEach(() => clearTokenCache());

  test("part mode prints a formatted lookup", async () => {
    const { fetchImpl } = makeFetch({
      productDetails: { PCM1860: { body: detailsResponse(product()) } },
    });
    let stdout = "";
    let stderr = "";
    const code = await runCli(["part", "PCM1860", "--format", "text"], {
      env: ENV,
      fetchImpl,
      stdout: (text) => {
        stdout += `${text}\n`;
      },
      stderr: (text) => {
        stderr += `${text}\n`;
      },
    });

    assert.equal(code, 0, stderr);
    assert.match(stdout, /296-1234-ND — Texas Instruments PCM1860/);
  });

  test("--spec and --manufacturer are resolved before searching", async () => {
    const { calls, fetchImpl } = makeFetch({
      searchResponses: [keywordResponse(), keywordResponse()],
    });
    let stderr = "";
    const code = await runCli(
      [
        "--keywords",
        "audio codec",
        "--spec",
        "Voltage - Rated=50V",
        "--manufacturer",
        "Texas Instruments",
      ],
      {
        env: ENV,
        fetchImpl,
        stdout: () => {},
        stderr: (text) => {
          stderr += `${text}\n`;
        },
      },
    );

    assert.equal(code, 0, stderr);
    const final = JSON.parse(calls[2].init.body);
    assert.deepEqual(final.FilterOptionsRequest.ManufacturerFilter, [{ Id: "296" }]);
    assert.deepEqual(final.FilterOptionsRequest.ParameterFilterRequest.ParameterFilters, [
      { ParameterId: 43, FilterValues: [{ Id: "50" }] },
    ]);
  });
});

describe("spec edge cases", () => {
  beforeEach(() => clearTokenCache());

  test("accepts compound value names and comma-separated OR lists", async () => {
    const base = keywordResponse();
    const response = keywordResponse([product()], {
      FilterOptions: {
        ...base.FilterOptions,
        ParametricFilters: [
          {
            Category: { Id: 52, Value: "Audio Codecs", ProductCount: 50 },
            ParameterType: "String",
            ParameterId: 405,
            ParameterName: "Applications",
            FilterValues: [
              {
                ProductCount: 5,
                ValueId: "1",
                ValueName: "Automotive, Bypass, Decoupling",
                RangeFilterType: null,
              },
            ],
          },
          {
            Category: { Id: 52, Value: "Audio Codecs", ProductCount: 50 },
            ParameterType: "UnitOfMeasure",
            ParameterId: 43,
            ParameterName: "Voltage - Rated",
            FilterValues: [
              { ProductCount: 10, ValueId: "50", ValueName: "50 V", RangeFilterType: "Min" },
              { ProductCount: 4, ValueId: "16", ValueName: "16 V", RangeFilterType: null },
            ],
          },
        ],
      },
    });

    const { calls, fetchImpl } = makeFetch({ searchResponses: [response, response] });
    await searchKeyword(
      {
        keywords: "audio codec",
        specs: {
          Applications: "Automotive, Bypass, Decoupling",
          "Voltage - Rated": "50V,16V",
        },
      },
      { env: ENV, fetchImpl },
    );

    const final = JSON.parse(calls[2].init.body);
    assert.deepEqual(final.FilterOptionsRequest.ParameterFilterRequest.ParameterFilters, [
      { ParameterId: 405, FilterValues: [{ Id: "1" }] },
      { ParameterId: 43, FilterValues: [{ Id: "50" }, { Id: "16" }] },
    ]);
  });

  test("reports specs that match nothing without claiming the search is empty", async () => {
    const { calls, fetchImpl } = makeFetch({
      searchResponses: [keywordResponse(), keywordResponse([], { ProductsCount: 0 })],
    });

    const result = await searchKeyword(
      { keywords: "audio codec", specs: { "Voltage - Rated": "50 V" } },
      { env: ENV, fetchImpl },
    );

    // seed + final only: no relaxed diagnosis, because the seed proves the
    // keywords match something.
    assert.equal(calls.length, 3);
    assert.equal(result.response.diagnosis, undefined);

    const text = formatSearchText(result.response, { style: "spec" });
    assert.match(text, /0 of 1 keyword match\(es\) fit the specs/);
    assert.match(text, /Voltage - Rated=50 V/);
  });
});

describe("MCP server", () => {
  beforeEach(() => clearTokenCache());

  async function connect(options) {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await createServer(options).connect(serverTransport);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientTransport);
    return client;
  }

  test("lists both tools with the shared schemas", async () => {
    const client = await connect({ env: ENV });
    const { tools } = await client.listTools();

    assert.deepEqual(
      tools.map((tool) => tool.name),
      ["digikey_search", "digikey_part"],
    );
    const search = tools.find((tool) => tool.name === "digikey_search");
    const part = tools.find((tool) => tool.name === "digikey_part");
    assert.deepEqual(search.inputSchema.required, ["keywords"]);
    assert.deepEqual(part.inputSchema.required, ["number"]);
    assert.equal(search.annotations.readOnlyHint, true);
    await client.close();
  });

  test("digikey_search returns text and structured content", async () => {
    const { calls, fetchImpl } = makeFetch();
    const client = await connect({ env: ENV, fetchImpl });

    const result = await client.callTool({
      name: "digikey_search",
      arguments: { keywords: "codec" },
    });

    assert.equal(result.isError, undefined);
    assert.match(result.content[0].text, /PCM1860/);
    assert.equal(result.structuredContent.returnedProductCount, 1);
    const body = JSON.parse(calls[1].init.body);
    assert.equal(body.FilterOptionsRequest.MarketPlaceFilter, "ExcludeMarketPlace");
    await client.close();
  });

  test("digikey_part reports a lookup", async () => {
    const { fetchImpl } = makeFetch({
      productDetails: { PCM1860: { body: detailsResponse(product()) } },
    });
    const client = await connect({ env: ENV, fetchImpl });

    const result = await client.callTool({
      name: "digikey_part",
      arguments: { number: "PCM1860" },
    });

    assert.equal(result.isError, undefined);
    assert.match(result.content[0].text, /296-1234-ND/);
    assert.equal(result.structuredContent.found, true);
    await client.close();
  });

  test("reports configuration errors as tool errors", async () => {
    const client = await connect({ env: {} });
    const result = await client.callTool({
      name: "digikey_search",
      arguments: { keywords: "codec" },
    });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /DIGIKEY_CLIENT_ID/);
    await client.close();
  });
});
