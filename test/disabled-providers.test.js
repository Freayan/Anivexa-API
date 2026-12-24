import assert from "node:assert/strict";
import { test } from "node:test";

import worker from "../index.js";
import {
  buildFilteredEpisodesWithCache,
  getDisabledProviders,
  isProviderDisabled,
} from "../core/episode-strategy.js";

async function withDisabledProviders(value, fn) {
  const previous = process.env.DISABLED_PROVIDERS;
  if (value === undefined) delete process.env.DISABLED_PROVIDERS;
  else process.env.DISABLED_PROVIDERS = value;

  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env.DISABLED_PROVIDERS;
    else process.env.DISABLED_PROVIDERS = previous;
  }
}

test("AniHQ and ReAnime are disabled by default", async () => {
  await withDisabledProviders(undefined, async () => {
    assert.deepEqual([...getDisabledProviders()].sort(), ["anihq", "reanime"]);
    assert.equal(isProviderDisabled("anihq"), true);
    assert.equal(isProviderDisabled("reanime"), true);
    assert.equal(isProviderDisabled("anikoto"), false);
  });
});

test("DISABLED_PROVIDERS=none enables all registered providers", async () => {
  await withDisabledProviders("none", async () => {
    assert.equal(getDisabledProviders().size, 0);
    assert.equal(isProviderDisabled("anihq"), false);
    assert.equal(isProviderDisabled("reanime"), false);
  });
});

test("filtered episode requests do not execute disabled providers", async () => {
  await withDisabledProviders("anihq,reanime", async () => {
    const result = await buildFilteredEpisodesWithCache(
      "154587",
      new Set(["anihq", "reanime"]),
      null,
      null,
    );

    assert.deepEqual(result, {
      anihq: { disabled: true },
      reanime: { disabled: true },
    });
  });
});

test("direct watch requests for disabled providers return a clear 503", async () => {
  await withDisabledProviders("anihq,reanime", async () => {
    const response = await worker.fetch(
      new Request("https://anivexa.test/watch/reanime/154587/sub/reanime-1"),
      {},
    );
    const body = await response.json();

    assert.equal(response.status, 503);
    assert.equal(body.code, "PROVIDER_DISABLED");
    assert.equal(body.provider, "reanime");
  });
});
