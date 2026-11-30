import * as v from "valibot";
import { ThreadPullLinkSchema } from "./forge";
import {
  EnvironmentIdSchema,
  HistoryAnchorIdSchema,
  ObjectVersionSchema,
  RoundIdSchema,
  SyncCursorSchema,
  SyncPositionSchema,
  ThreadIdSchema,
} from "./ids";
import { MessageSchema } from "./objects";
import { TimelineItemSchema } from "./timeline";

const name = v.pipe(v.string(), v.minLength(1));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const token = v.pipe(v.string(), v.minLength(1), v.maxLength(4096));
/** Search text is matched literally after case folding. It holds at least one visible character. */
const text = v.pipe(v.string(), v.regex(/\S/u), v.maxLength(512));

export const SearchQuerySchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("threads"), text }),
  v.strictObject({ kind: v.literal("timeline"), threadId: ThreadIdSchema, text }),
]);
export const SearchRequestSchema = v.strictObject({
  query: SearchQuerySchema,
  continuation: v.nullable(token),
});
/**
 * The durable address of one timeline item. The source thread owns the item; the viewing thread is
 * the one whose history showed it. The anchor only helps a reader open the surrounding page.
 */
export const SearchLocatorSchema = v.strictObject({
  environmentId: EnvironmentIdSchema,
  viewingThreadId: ThreadIdSchema,
  sourceThreadId: ThreadIdSchema,
  kind: v.picklist(["message", "plan", "timelineItem"]),
  itemId: name,
  createdPosition: SyncPositionSchema,
  observedVersion: ObjectVersionSchema,
  anchor: v.nullable(HistoryAnchorIdSchema),
});
export const SearchQualitySchema = v.picklist(["exact", "prefix", "substring"]);
export const SearchHitSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("thread"),
    environmentId: EnvironmentIdSchema,
    threadId: ThreadIdSchema,
    field: v.picklist(["title", "project", "branch"]),
    quality: SearchQualitySchema,
    matched: v.string(),
  }),
  v.strictObject({
    kind: v.literal("pull"),
    environmentId: EnvironmentIdSchema,
    threadId: ThreadIdSchema,
    field: v.picklist(["number", "url"]),
    quality: SearchQualitySchema,
    matched: v.string(),
    link: ThreadPullLinkSchema,
  }),
  v.strictObject({
    kind: v.literal("timeline"),
    field: v.picklist(["message", "plan"]),
    quality: SearchQualitySchema,
    snippet: v.string(),
    locator: SearchLocatorSchema,
  }),
]);
/** The committed position a query reads at. Later commits do not enter its pages. */
export const SearchSnapshotSchema = v.strictObject({
  environmentId: EnvironmentIdSchema,
  databaseGeneration: name,
  visibilityGeneration: name,
  through: SyncPositionSchema,
  startedAt: count,
});
/** A page is complete only when nothing in the authorized snapshot is left unexamined. */
export const SearchPageSchema = v.strictObject({
  snapshot: SearchSnapshotSchema,
  hits: v.array(SearchHitSchema),
  coverage: v.picklist(["complete", "partial"]),
  checked: count,
  next: v.nullable(token),
});
export const ThreadPlanSchema = v.strictObject({
  id: name,
  threadId: ThreadIdSchema,
  roundId: v.nullable(RoundIdSchema),
  items: v.array(
    v.strictObject({
      id: name,
      text: v.string(),
      state: v.picklist(["pending", "active", "complete"]),
    }),
  ),
  createdPosition: SyncPositionSchema,
  version: ObjectVersionSchema,
});
export const SearchLocateRequestSchema = v.strictObject({ locator: SearchLocatorSchema });
/** A plan is no timeline item variant, so the located source carries its own verified text. */
export const SearchLocationSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("located"),
    locator: v.strictObject({
      ...SearchLocatorSchema.entries,
      anchor: HistoryAnchorIdSchema,
    }),
    verifiedAt: SyncCursorSchema,
    position: SyncPositionSchema,
    item: v.variant("kind", [
      v.strictObject({ kind: v.literal("message"), message: MessageSchema }),
      v.strictObject({ kind: v.literal("plan"), plan: ThreadPlanSchema }),
      v.strictObject({ kind: v.literal("timelineItem"), item: TimelineItemSchema }),
    ]),
  }),
  v.strictObject({ kind: v.picklist(["removed", "unavailable", "stale"]) }),
]);

export type SearchQuery = v.InferOutput<typeof SearchQuerySchema>;
export type SearchRequest = v.InferOutput<typeof SearchRequestSchema>;
export type SearchLocator = v.InferOutput<typeof SearchLocatorSchema>;
export type SearchQuality = v.InferOutput<typeof SearchQualitySchema>;
export type SearchHit = v.InferOutput<typeof SearchHitSchema>;
export type SearchSnapshot = v.InferOutput<typeof SearchSnapshotSchema>;
export type SearchPage = v.InferOutput<typeof SearchPageSchema>;
export type ThreadPlan = v.InferOutput<typeof ThreadPlanSchema>;
export type SearchLocation = v.InferOutput<typeof SearchLocationSchema>;
export const threadSearchSchemas = {
  SearchQuery: SearchQuerySchema,
  SearchRequest: SearchRequestSchema,
  SearchLocator: SearchLocatorSchema,
  SearchHit: SearchHitSchema,
  SearchSnapshot: SearchSnapshotSchema,
  SearchPage: SearchPageSchema,
  ThreadPlan: ThreadPlanSchema,
  SearchLocateRequest: SearchLocateRequestSchema,
  SearchLocation: SearchLocationSchema,
};
