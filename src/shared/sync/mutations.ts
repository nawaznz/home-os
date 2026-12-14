import { z } from "zod";
import { AISLE_IDS } from "../aisles";
import { settingsPatchSchema } from "../settings";

/**
 * Every change a device can make. `mid` is unique per mutation so a resent batch
 * is applied once. `at` is the device clock (ms) when the person made the change.
 */

const id = z.uuid();
const name = z.string().trim().min(1).max(200);
const optionalText = z.string().trim().max(500).nullable().optional();
const day = z.iso.date();
/** A local time of day, "HH:MM" (24-hour). */
const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const recurrence = z.enum(["daily", "weekly", "monthly"]);
const owner = z.union([z.literal("both"), z.uuid()]);

const base = { mid: id, at: z.number().int().positive() };

export const mutationSchema = z.discriminatedUnion("type", [
  z.object({
    ...base,
    type: z.literal("grocery.add"),
    itemId: id,
    name,
    quantity: optionalText,
    note: optionalText,
  }),
  z.object({
    ...base,
    type: z.literal("grocery.update"),
    itemId: id,
    patch: z
      .object({
        name: name.optional(),
        quantity: optionalText,
        note: optionalText,
        /** The aisle a person chose; remembered for this item's name from then on. */
        category: z.enum(AISLE_IDS).nullable().optional(),
      })
      .strict(),
  }),
  z.object({ ...base, type: z.literal("grocery.check"), itemId: id, checked: z.boolean() }),
  z.object({ ...base, type: z.literal("grocery.delete"), itemId: id }),
  z.object({ ...base, type: z.literal("grocery.clearChecked"), itemIds: z.array(id).max(500) }),
  z.object({
    ...base,
    type: z.literal("task.add"),
    taskId: id,
    title: name,
    note: optionalText,
    owner,
    dueOn: day.nullable().optional(),
    /** Ignored without a due date. */
    dueAt: timeOfDay.nullable().optional(),
    recurrence: recurrence.nullable().optional(),
    /** Only its creator ever sees it. The owner must then be the creator. */
    private: z.boolean().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("task.update"),
    taskId: id,
    patch: z
      .object({
        title: name.optional(),
        note: optionalText,
        owner: owner.optional(),
        dueOn: day.nullable().optional(),
        /** Cleared whenever the due date is cleared. */
        dueAt: timeOfDay.nullable().optional(),
        recurrence: recurrence.nullable().optional(),
        /** Only the task's creator can change this. */
        private: z.boolean().optional(),
      })
      .strict(),
  }),
  /** `dueOn` is the due date the device saw, so two people completing a recurring task once only advance it once. */
  z.object({ ...base, type: z.literal("task.complete"), taskId: id, dueOn: day.nullable() }),
  z.object({ ...base, type: z.literal("task.reopen"), taskId: id }),
  z.object({ ...base, type: z.literal("task.delete"), taskId: id }),
  z.object({
    ...base,
    type: z.literal("suggestion.add"),
    suggestionId: id,
    source: z.enum(["quick_add"]),
    kind: z.literal("event"),
    payload: z.object({
      title: name,
      startsAt: z.iso.datetime(),
      endsAt: z.iso.datetime(),
      allDay: z.boolean(),
      location: z.string().trim().max(300).nullable(),
      sourceText: z.string().max(2000).nullable(),
    }),
  }),
  z.object({ ...base, type: z.literal("suggestion.dismiss"), suggestionId: id }),
  /** Sent by the server once a suggested event is in the calendar. */
  z.object({ ...base, type: z.literal("suggestion.accept"), suggestionId: id }),
  /** Household settings, each last-writer-wins on its own. Only the adults, never the dashboard. */
  z.object({ ...base, type: z.literal("settings.update"), patch: settingsPatchSchema }),
  z.object({ ...base, type: z.literal("suggestion.delete"), suggestionId: id }),
]);

export type Mutation = z.infer<typeof mutationSchema>;
export type MutationType = Mutation["type"];

/** Distributes Omit over the union so each mutation keeps its own fields. */
export type MutationInput = Mutation extends infer M ? (M extends Mutation ? Omit<M, "mid" | "at"> : never) : never;

export const pushSchema = z.object({ mutations: z.array(mutationSchema).min(1).max(200) });

/** The row ids a mutation reads or writes, by table. */
export function touchedIds(m: Mutation): { groceries: string[]; tasks: string[]; suggestions: string[] } {
  const out = { groceries: [] as string[], tasks: [] as string[], suggestions: [] as string[] };
  if ("itemId" in m) out.groceries.push(m.itemId);
  if ("itemIds" in m) out.groceries.push(...m.itemIds);
  if ("taskId" in m) out.tasks.push(m.taskId);
  if ("suggestionId" in m) out.suggestions.push(m.suggestionId);
  return out;
}
