import {
  getAsync, setAsync, isFresh, needsRefresh,
  episodeTTL,
} from "./smartcache.js";
import { getEpisodes as anihqEpisodes } from "../providers/anihq.js";
import { getEpisodes as reanimeEpisodes } from "../providers/reanime.js";
import { getEpisodes as anikotoEpisodes } from "../providers/anikoto.js";
import { getEpisodes as animeggEpisodes } from "../providers/animegg.js";
import { getEpisodes as animenosubEpisodes } from "../providers/animenosub.js";
import { getEpisodes as anizoneEpisodes } from "../providers/anizone.js";
import { getEpisodes as pahenimeEpisodes } from "../providers/pahenime.js";
import { getEpisodes as kaaEpisodes    } from "../providers/kickassanime.js";
import { getEpisodes as animedunyaEpisodes } from "../providers/animedunya.js";
import { getEpisodes as animeonsenEpisodes } from "../providers/animeonsen.js";
import { getEpisodes as anipmEpisodes } from "../providers/anipm.js";
import { getEpisodes as animeheavenEpisodes } from "../providers/animeheaven.js";
import { getEpisodes as mmaniEpisodes } from "../providers/mmani.js";
import { getEpisodes as animesaltEpisodes } from "../providers/animesalt.js";
const inflight  = new Map();
const bgRunning = new Set();

const DEFAULT_DISABLED_PROVIDERS = ["anihq", "reanime"];
const PROVIDER_NAMES = new Set([
  "anihq", "reanime", "anikoto", "animegg", "animenosub", "anizone",
  "pahenime", "kaa", "animedunya", "animeonsen", "anipm",
  "animeheaven", "mmani", "animesalt",
]);

export function getDisabledProviders() {
  const raw = typeof process !== "undefined"
    ? process.env.DISABLED_PROVIDERS
    : undefined;

  if (raw === undefined) return new Set(DEFAULT_DISABLED_PROVIDERS);
  if (raw.trim().toLowerCase() === "none") return new Set();

  return new Set(raw.split(",")
    .map((name) => name.trim().toLowerCase())
    .filter((name) => PROVIDER_NAMES.has(name)));
}

export function isProviderDisabled(name) {
  return getDisabledProviders().has(String(name).toLowerCase());
}

const PROVIDER_TIMEOUT_MS = (() => {
  const configured = typeof process !== "undefined"
    ? Number(process.env.EPISODE_PROVIDER_TIMEOUT_MS)
    : NaN;
  return Number.isFinite(configured) && configured >= 1000
    ? Math.min(configured, 20000)
    : 10000;
})();

function dedupe(key, fn) {
  if (inflight.has(key)) return inflight.get(key);
  const p = Promise.resolve().then(fn).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

function bg(key, fn) {
  if (bgRunning.has(key)) return;
  bgRunning.add(key);
  Promise.resolve()
    .then(fn)
    .catch(e => console.error(`[bg:${key}]`, e.message))
    .finally(() => bgRunning.delete(key));
}

async function withCache(key, status, fetchFn) {
  const [ttl, refreshAfter] = episodeTTL(status);
  const entry = await getAsync(key);

  if (isFresh(entry)) {
    if (needsRefresh(entry)) {
      bg(key, async () => {
        const data = await fetchFn();
        await setAsync(key, data, ttl, refreshAfter);
      });
    }
    return entry.data;
  }

  const data = await fetchFn();
  await setAsync(key, data, ttl, refreshAfter);
  return data;
}

function orderEpisodeFields(data) {
  if (!data?.episodes || typeof data.episodes !== "object") return data;
  const episodes = Object.fromEntries(Object.entries(data.episodes).map(([audio, list]) => [
    audio,
    Array.isArray(list)
      ? list.map(({ id, audio: itemAudio, sourceNumber, ...episode }) => ({
        ...(id === undefined ? {} : { id }),
        ...(sourceNumber === undefined ? {} : { sourceNumber }),
        ...(itemAudio === undefined ? {} : { audio: itemAudio }),
        ...episode,
      }))
      : list,
  ]));
  return { ...data, episodes };
}

async function safe(label, fn) {
  const startedAt = Date.now();
  let timeoutId;

  try {
    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(
        () => reject(new Error(`Provider timed out after ${PROVIDER_TIMEOUT_MS}ms`)),
        PROVIDER_TIMEOUT_MS
      );
    });

    const data = await Promise.race([
      Promise.resolve().then(fn),
      timeout,
    ]);

    return { ok: true, data: orderEpisodeFields(data) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[ep:${label}] failed after ${Date.now() - startedAt}ms: ${message}`);
    return {
      ok: false,
      error: message,
      stack: error instanceof Error ? error.stack : undefined,
    };
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

const PROVIDER_ALIASES = {
  anihq: "anihq",
  reanime:  "reanime",
  anikoto:  "anikoto",
  animegg:  "animegg",
  animenosub: "animenosub",
  anizone: "anizone",
  pahenime: "pahenime",
  kaa:    "kaa",
  animedunya: "animedunya",
  animeonsen: "animeonsen",
  anipm: "anipm",
  animeheaven: "animeheaven",
  mmani: "mmani",
  animesalt: "animesalt",
};

export function resolveProviders(rawNames) {
  const resolved = new Set();
  const unknown  = [];
  for (const raw of rawNames) {
    const name = PROVIDER_ALIASES[raw.toLowerCase()];
    if (name) resolved.add(name);
    else unknown.push(raw);
  }
  return { resolved, unknown };
}

function providerFns(anilistId, status, ctx) {
  return {
    anihq: () => withCache(`epv:match4:anihq:${anilistId}`, status, () => anihqEpisodes(anilistId, ctx)),
    reanime:  () => withCache(`epv:match4:reanime:${anilistId}`, status, () => reanimeEpisodes(anilistId, ctx)),
    anikoto:  () => withCache(`epv:match4:anikoto:${anilistId}`, status, () => anikotoEpisodes(anilistId, ctx)),
    animegg:  () => withCache(`epv:match4:animegg:${anilistId}`, status, () => animeggEpisodes(anilistId, ctx)),
    animenosub: () => withCache(`epv:match4:animenosub:${anilistId}`, status, () => animenosubEpisodes(anilistId, ctx)),
    anizone: () => withCache(`epv:match4:anizone:${anilistId}`, status, () => anizoneEpisodes(anilistId, ctx)),
    pahenime: () => withCache(`epv:match4:pahenime:${anilistId}`, status, () => pahenimeEpisodes(anilistId, ctx)),
    kaa:    () => withCache(`epv:match4:kaa:${anilistId}`, status, () => kaaEpisodes(anilistId, ctx)),
    animedunya: () => withCache(`epv:animedunya:${anilistId}`, status, () => animedunyaEpisodes(anilistId, ctx)),
    animeonsen: () => withCache(`epv:match4:animeonsen:${anilistId}`, status, () => animeonsenEpisodes(anilistId, ctx)),
    anipm: () => withCache(`epv:match3:anipm:${anilistId}`, status, () => anipmEpisodes(anilistId, ctx)),
    animeheaven: () => withCache(`epv:match1:animeheaven:${anilistId}`, status, () => animeheavenEpisodes(anilistId, ctx)),
    mmani: () => withCache(`epv:match1:mmani:${anilistId}`, status, () => mmaniEpisodes(anilistId, ctx)),
    animesalt: () => withCache(`epv:match4:animesalt:${anilistId}`, status, () => animesaltEpisodes(anilistId, ctx)),
  };
}

export async function buildFilteredEpisodesWithCache(anilistId, providers, media, anizip) {
  const status = media?.status ?? "RELEASING";
  const ctx = { media, anizip, maxPages: undefined };
  const fns = providerFns(anilistId, status, ctx);
  const selected = [...providers];
  const disabled = selected.filter(isProviderDisabled);
  const enabled = selected.filter((name) => !isProviderDisabled(name));

  const pairs = await Promise.all(enabled.map(async (name) => {
    const result = await safe(name, fns[name]);
    return [name, result.ok ? result.data : { error: result.error, stack: result.stack }];
  }));

  for (const name of disabled) {
    pairs.push([name, { error: "Provider disabled by DISABLED_PROVIDERS configuration." }]);
  }

  return Object.fromEntries(pairs);
}

export async function buildEpisodesWithCache(anilistId, media, anizip) {
  const status = media?.status ?? "RELEASING";
  const ctx = { media, anizip, maxPages: undefined };
  const fns = providerFns(anilistId, status, ctx);
  const names = Object.keys(fns);

  const pairs = await Promise.all(names.map(async (name) => {
    if (isProviderDisabled(name)) {
      return [name, { ok: false, error: "Provider disabled by DISABLED_PROVIDERS configuration." }];
    }
    return [name, await safe(name, fns[name])];
  }));

  return Object.fromEntries(pairs.map(([name, result]) => [
    name,
    result.ok ? result.data : {
      error: result.error,
      ...(result.stack ? { stack: result.stack } : {}),
    },
  ]));
}
