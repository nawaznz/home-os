import { and, eq, inArray, ne } from "drizzle-orm";
import { sendNotification, type PushSubscription as WebPushSubscription } from "web-push";
import { z } from "zod";
import { startNotification, type Trip } from "@/shared/trips";
import type { Db } from "../db/client";
import { appUser, personProfile, pushSubscription } from "../db/schema";
import { logSafely } from "../log";

/**
 * Web Push for "On my way home" and the shopping reminders: each adult's browsers subscribe
 * (Android Chrome, and the iPhone app once installed to the home screen), and
 * the other adult's subscriptions get a push when a trip starts.
 *
 * Keys: VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (make a pair with
 * `npx web-push generate-vapid-keys`), and VAPID_SUBJECT, a mailto: or https:
 * address for push services to contact (defaults to APP_URL). Without the keys
 * push is off and everything else works.
 *
 * What a push says goes, encrypted, through the browser maker's push service
 * (Google or Apple): a first name and an arrival time, or how many items are on
 * the grocery list, never which.
 */

export type Vapid = { publicKey: string; privateKey: string; subject: string };

export function vapidConfig(env: Record<string, string | undefined> = process.env): Vapid | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  const subject = env.VAPID_SUBJECT?.trim() || env.APP_URL?.trim() || "";
  if (!/^(mailto:|https:\/\/)/.test(subject)) return null;
  return { publicKey, privateKey, subject };
}

/** What a browser hands over from pushManager.subscribe(), checked. */
export const subscriptionSchema = z.object({
  endpoint: z
    .string()
    .url()
    .max(1000)
    .refine((u) => u.startsWith("https://"), "https only"),
  keys: z.object({
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{40,200}=*$/),
    auth: z.string().regex(/^[A-Za-z0-9_-]{10,60}=*$/),
  }),
});
export type SubscriptionInput = z.infer<typeof subscriptionSchema>;

type Who = { userId: string; householdId: string };

/** Saves this browser for this adult. A browser that was someone else's moves to them. */
export async function saveSubscription(db: Db, who: Who, sub: SubscriptionInput) {
  await db
    .insert(pushSubscription)
    .values({ ...who, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth })
    .onConflictDoUpdate({
      target: pushSubscription.endpoint,
      set: { ...who, p256dh: sub.keys.p256dh, auth: sub.keys.auth, createdAt: new Date() },
    });
}

/** Forgets this browser, only if it is this adult's. */
export async function removeSubscription(db: Db, who: Who, endpoint: string) {
  await db
    .delete(pushSubscription)
    .where(and(eq(pushSubscription.endpoint, endpoint), eq(pushSubscription.userId, who.userId)));
}

export async function hasSubscription(db: Pick<Db, "select">, userId: string, endpoint: string): Promise<boolean> {
  const [row] = await db
    .select({ id: pushSubscription.id })
    .from(pushSubscription)
    .where(and(eq(pushSubscription.endpoint, endpoint), eq(pushSubscription.userId, userId)));
  return !!row;
}

export type Sender = (sub: WebPushSubscription, payload: string, vapid: Vapid, ttl: number) => Promise<{ statusCode: number }>;

const webPushSender: Sender = (sub, payload, vapid, ttl) =>
  sendNotification(sub, payload, {
    vapidDetails: vapid,
    TTL: ttl,
    urgency: "high",
    timeout: 10_000,
  });

/** `actions`: buttons on the notification where the platform has them (Android Chrome); the service worker handles them. */
export type PushMessage = { title: string; body: string; url: string; tag: string; actions?: { action: string; title: string }[] };
export type PushOptions = { vapid?: Vapid | null; send?: Sender };

/** Sends to every browser these adults subscribed. Ones the push service says are gone (404, 410) are removed. */
export async function pushTo(
  db: Db,
  userIds: string[],
  message: PushMessage,
  ttlSeconds: number,
  opts: PushOptions = {},
): Promise<{ sent: number; failed: number }> {
  const vapid = opts.vapid === undefined ? vapidConfig() : opts.vapid;
  const result = { sent: 0, failed: 0 };
  if (!vapid || userIds.length === 0) return result;
  const subs = await db.select().from(pushSubscription).where(inArray(pushSubscription.userId, userIds));
  const payload = JSON.stringify(message);
  const send = opts.send ?? webPushSender;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, vapid, ttlSeconds);
      } catch (err) {
        const status = (err as { statusCode?: number } | null)?.statusCode;
        if (status === 404 || status === 410) {
          await db.delete(pushSubscription).where(eq(pushSubscription.id, s.id));
          return;
        }
        result.failed++;
        if (typeof status === "number") console.error(`push failed: ${status}`);
        else logSafely("push failed", err);
        return;
      }
      result.sent++;
      await db.update(pushSubscription).set({ lastSentAt: new Date() }).where(eq(pushSubscription.id, s.id));
    }),
  );
  return result;
}

/**
 * Tells the household's other adults that `trip` started, on every browser
 * they subscribed, if they want trip pushes. Returns how many were sent.
 */
export async function notifyTripStart(
  db: Db,
  trip: Trip,
  householdId: string,
  opts: PushOptions = {},
): Promise<number> {
  const vapid = opts.vapid === undefined ? vapidConfig() : opts.vapid;
  if (!vapid) return 0;
  const [traveller] = await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, trip.userId));
  if (!traveller) return 0;
  const others = await db
    .select({ id: appUser.id, wants: personProfile.pushTrips })
    .from(appUser)
    .leftJoin(personProfile, eq(personProfile.userId, appUser.id))
    .where(and(eq(appUser.householdId, householdId), ne(appUser.id, trip.userId)));
  const to = others.filter((o) => o.wants !== false).map((o) => o.id);
  if (to.length === 0) return 0;
  const message = { ...startNotification(traveller.name, trip.arrivesAt), url: "/", tag: `trip-${trip.id}` };
  // Old news after half an hour; deliver promptly.
  return (await pushTo(db, to, message, 30 * 60, { ...opts, vapid })).sent;
}
