/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agentmail from "../agentmail.js";
import type * as apiCache from "../apiCache.js";
import type * as city from "../city.js";
import type * as crons from "../crons.js";
import type * as decisions from "../decisions.js";
import type * as district from "../district.js";
import type * as exchange from "../exchange.js";
import type * as firecrawl from "../firecrawl.js";
import type * as franchise from "../franchise.js";
import type * as gameConfig from "../gameConfig.js";
import type * as http from "../http.js";
import type * as letters from "../letters.js";
import type * as linkup from "../linkup.js";
import type * as lots from "../lots.js";
import type * as meshy from "../meshy.js";
import type * as mint from "../mint.js";
import type * as nebius from "../nebius.js";
import type * as openai from "../openai.js";
import type * as regulars from "../regulars.js";
import type * as research from "../research.js";
import type * as revenuecat from "../revenuecat.js";
import type * as rivals from "../rivals.js";
import type * as rodin from "../rodin.js";
import type * as sentryEnvelope from "../sentryEnvelope.js";
import type * as standSpec from "../standSpec.js";
import type * as stands from "../stands.js";
import type * as storageCleanup from "../storageCleanup.js";
import type * as supermemory from "../supermemory.js";
import type * as tripo from "../tripo.js";
import type * as worldSpec from "../worldSpec.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agentmail: typeof agentmail;
  apiCache: typeof apiCache;
  city: typeof city;
  crons: typeof crons;
  decisions: typeof decisions;
  district: typeof district;
  exchange: typeof exchange;
  firecrawl: typeof firecrawl;
  franchise: typeof franchise;
  gameConfig: typeof gameConfig;
  http: typeof http;
  letters: typeof letters;
  linkup: typeof linkup;
  lots: typeof lots;
  meshy: typeof meshy;
  mint: typeof mint;
  nebius: typeof nebius;
  openai: typeof openai;
  regulars: typeof regulars;
  research: typeof research;
  revenuecat: typeof revenuecat;
  rivals: typeof rivals;
  rodin: typeof rodin;
  sentryEnvelope: typeof sentryEnvelope;
  standSpec: typeof standSpec;
  stands: typeof stands;
  storageCleanup: typeof storageCleanup;
  supermemory: typeof supermemory;
  tripo: typeof tripo;
  worldSpec: typeof worldSpec;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  staticHosting: import("@convex-dev/static-hosting/_generated/component.js").ComponentApi<"staticHosting">;
};
