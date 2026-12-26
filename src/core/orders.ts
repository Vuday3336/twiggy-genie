import { randomId, type User } from "./auth";
import { cartHash, emptyCart, loadCart, lockUser, type CartView } from "./cart";
import { getDb, type Queryable, type Row } from "./db";
import { AppError } from "./errors";
import { label, secondConfirmationReasons, untracked, violations } from "./policy";

const CONFIRMATION_MINUTES = 10;

// ---------- Order simulator ----------
// Status is a pure function of time since placement. No timers or workers: a restart, a second server or a
// serverless cold start all compute the same status.
export const STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type Status = (typeof STATUSES)[number] | "CANCELLED";
const STARTS_AT_SECONDS = [0, 30, 90, 150, 240];
const simSpeed = () => Math.max(0.1, Number(process.env.SIM_SPEED) || 1);

export function statusAfter(elapsedSeconds: number, speed = simSpeed()): (typeof STATUSES)[number] {
  let i = 0;
  while (i + 1 < STATUSES.length && elapsedSeconds * speed >= STARTS_AT_SECONDS[i + 1]!) i++;
  return STATUSES[i]!;
}

/** Writes any transitions that have become due. Call with the order row locked. */
async function advance(q: Queryable, order: Row): Promise<Status> {
  if (order.status === "CANCELLED" || order.status === "DELIVERED") return order.status;
  const placed = new Date(order.placed_at).getTime();
  const due = statusAfter((Date.now() - placed) / 1000);
  for (let i = STATUSES.indexOf(order.status) + 1; i <= STATUSES.indexOf(due); i++) {
    const at = new Date(placed + (STARTS_AT_SECONDS[i]! / simSpeed()) * 1000);
    await q.query("INSERT INTO order_events (order_id, status, at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [order.id, STATUSES[i], at]);
  }
  if (due !== order.status) await q.query("UPDATE orders SET status=$2 WHERE id=$1", [order.id, due]);
  return due;
}

// ---------- Preview and place ----------
export interface Check {
  rule: string;
  passed: boolean;
  detail: string;
}

/** Evaluates every guardrail against the live cart: shown to the user at preview, enforced again at placement. */
async function runChecks(q: Queryable, user: User) {
  const { view, dishes, restaurant } = await loadCart(q, user, true);
  if (!view.items.length || !restaurant) throw new AppError("CART_EMPTY", "The cart is empty. Add a dish first.", 409);
  const bad = dishes.flatMap((d) => violations(d, view.rules));
  const allergen = bad.find((v) => v.code === "ALLERGEN_CONFLICT");
  const diet = bad.find((v) => v.code === "DIET_CONFLICT");
  const avoid = view.rules.allergens.map(label).join(", ");
  const checks: Check[] = [
    { rule: "Allergens", passed: !allergen, detail: allergen?.message ?? (avoid ? `No labelled ${avoid} in any dish` : "No allergies on your profile") },
    { rule: "Diet", passed: !diet, detail: diet?.message ?? `Every dish fits a ${label(view.rules.diet)} diet` },
    { rule: "Restaurant", passed: restaurant.is_open, detail: `${restaurant.name} is ${restaurant.is_open ? "open" : "closed"}` },
    { rule: "Delivery", passed: restaurant.city === user.city, detail: `To ${user.address}` },
    {
      rule: "Order limit",
      passed: view.max_total === null || view.total <= view.max_total,
      detail: view.max_total === null ? "No spending limit given for this order" : `₹${view.total} of your ₹${view.max_total} limit`,
    },
  ];
  const failed = checks.find((c) => !c.passed);
  if (failed) throw new AppError("ORDER_BLOCKED", `${failed.rule}: ${failed.detail}. Fix the cart and preview again.`, 422, { checks });
  return { view, checks };
}

async function issueConfirmation(q: Queryable, user: User, cart: CartView, stage: 1 | 2) {
  // Only the newest confirmation is live. Used ones stay: orders reference them.
  await q.query("DELETE FROM confirmations WHERE user_id=$1 AND used_at IS NULL", [user.id]);
  const { rows } = await q.query(
    `INSERT INTO confirmations (id, user_id, cart_hash, total, stage, expires_at)
     VALUES ($1,$2,$3,$4,$5, now() + $6::int * interval '1 minute') RETURNING id, expires_at`,
    [randomId("cnf_"), user.id, cartHash(user, cart), cart.total, stage, CONFIRMATION_MINUTES],
  );
  return { confirmation_id: rows[0]!.id as string, expires_at: new Date(rows[0]!.expires_at).toISOString() };
}

export type Preview = Awaited<ReturnType<typeof previewOrder>>;

export async function previewOrder(userId: string) {
  return (await getDb()).tx(async (q) => {
    const user = await lockUser(q, userId);
    const { view, checks } = await runChecks(q, user);
    const reasons = secondConfirmationReasons(view.total, user.budget);
    const warnings = [...reasons];
    const unknown = untracked(view.rules.allergens);
    if (unknown.length) {
      warnings.push(`Restaurants do not label ${unknown.map(label).join(", ")}, so Twiggy cannot rule it out. Check with the restaurant.`);
    }
    return {
      ...(await issueConfirmation(q, user, view, 1)),
      restaurant: view.restaurant!,
      items: view.items,
      total: view.total,
      eta_minutes: view.eta_minutes!,
      delivery_address: user.address,
      payment: "Cash on delivery",
      checks,
      warnings,
      requires_second_confirmation: reasons.length > 0,
      next_step:
        "Show the items, total, ETA and any warnings to the user. Call place_order only after the user says yes to this exact order.",
    };
  });
}

export type PlaceResult =
  | { status: "placed"; order: OrderView; message: string }
  | { status: "second_confirmation_required"; confirmation_id: string; expires_at: string; total: number; reasons: string[]; message: string };

export async function placeOrder(userId: string, confirmationId: string): Promise<PlaceResult> {
  const result = await (await getDb()).tx(async (q): Promise<string | PlaceResult> => {
    // lockUser locks the cart before the confirmation is read: of two simultaneous calls, the second waits here
    // and then finds the id already used.
    const user = await lockUser(q, userId);
    const { rows } = await q.query("SELECT *, expires_at <= now() AS expired FROM confirmations WHERE id=$1 AND user_id=$2", [confirmationId, userId]);
    const conf = rows[0];
    if (!conf) {
      throw new AppError("INVALID_CONFIRMATION", "This confirmation id is not valid. Call preview_order, show it to the user and use the id it returns.", 403);
    }
    if (conf.used_at) throw new AppError("CONFIRMATION_USED", "This confirmation id was already used. Nothing new was ordered.", 409);
    if (conf.expired) throw new AppError("CONFIRMATION_EXPIRED", "This confirmation id has expired. Call preview_order again and ask the user again.", 410);

    const { view, checks } = await runChecks(q, user);
    if (cartHash(user, view) !== conf.cart_hash) {
      throw new AppError("CART_CHANGED", "The cart, price or address changed after the preview. Call preview_order again and ask the user again.", 409);
    }
    await q.query("UPDATE confirmations SET used_at=now() WHERE id=$1", [conf.id]);

    const reasons = secondConfirmationReasons(view.total, user.budget);
    if (reasons.length && conf.stage === 1) {
      return {
        status: "second_confirmation_required",
        ...(await issueConfirmation(q, user, view, 2)),
        total: view.total,
        reasons,
        message: `NOT ORDERED YET. ${reasons.join(" ")} Ask the user a second time. Only if they say yes again, call place_order with this new confirmation_id.`,
      };
    }

    const orderId = randomId("ord_", 8);
    await q.query(
      `INSERT INTO orders (id, user_id, confirmation_id, restaurant_id, status, total, address, eta_minutes, checks)
       VALUES ($1,$2,$3,$4,'PLACED',$5,$6,$7,$8)`,
      [orderId, user.id, conf.id, view.restaurant!.id, view.total, user.address, view.eta_minutes, JSON.stringify(checks)],
    );
    for (const i of view.items) {
      await q.query("INSERT INTO order_items (order_id, dish_id, name, price, quantity, added_by) VALUES ($1,$2,$3,$4,$5,$6)", [
        orderId, i.dish_id, i.name, i.unit_price, i.quantity, i.added_by,
      ]);
    }
    await q.query("INSERT INTO order_events (order_id, status, at) SELECT id, 'PLACED', placed_at FROM orders WHERE id=$1", [orderId]);
    await emptyCart(q, user.id);
    return orderId;
  });
  if (typeof result !== "string") return result;
  const order = await trackOrder(userId, result);
  return { status: "placed", order, message: `Order ${order.order_id} placed with ${order.restaurant.name} for ₹${order.total}.` };
}

// ---------- Track, cancel, history ----------
export interface OrderView {
  order_id: string;
  status: Status;
  restaurant: { id: string; name: string };
  items: { dish_id: string; name: string; quantity: number; unit_price: number; added_by: string }[];
  total: number;
  eta_minutes: number;
  delivery_address: string;
  placed_at: string;
  can_cancel: boolean;
  timeline: { status: string; at: string }[];
  checks: Check[];
}

const cancellable = (s: Status) => s === "PLACED" || s === "ACCEPTED";

async function lockOrder(q: Queryable, userId: string, orderId?: string): Promise<Row> {
  const { rows } = await q.query(
    `SELECT o.*, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id=o.restaurant_id
     WHERE o.user_id=$1 AND ($2::text IS NULL OR o.id=$2::text) ORDER BY o.placed_at DESC LIMIT 1 FOR UPDATE OF o`,
    [userId, orderId ?? null],
  );
  if (!rows[0]) throw new AppError("ORDER_NOT_FOUND", orderId ? `You have no order ${orderId}.` : "You have no orders yet.", 404);
  rows[0].status = await advance(q, rows[0]);
  return rows[0];
}

async function orderView(q: Queryable, o: Row): Promise<OrderView> {
  const items = await q.query("SELECT dish_id, name, quantity, price AS unit_price, added_by FROM order_items WHERE order_id=$1 ORDER BY dish_id", [o.id]);
  const events = await q.query("SELECT status, at FROM order_events WHERE order_id=$1 ORDER BY at", [o.id]);
  return {
    order_id: o.id,
    status: o.status,
    restaurant: { id: o.restaurant_id, name: o.restaurant_name },
    items: items.rows as OrderView["items"],
    total: o.total,
    eta_minutes: o.eta_minutes,
    delivery_address: o.address,
    placed_at: new Date(o.placed_at).toISOString(),
    can_cancel: cancellable(o.status),
    timeline: events.rows.map((e) => ({ status: e.status, at: new Date(e.at).toISOString() })),
    checks: o.checks,
  };
}

/** Without an id, the most recent order. */
export async function trackOrder(userId: string, orderId?: string): Promise<OrderView> {
  return (await getDb()).tx(async (q) => orderView(q, await lockOrder(q, userId, orderId)));
}

export async function cancelOrder(userId: string, orderId?: string): Promise<OrderView> {
  return (await getDb()).tx(async (q) => {
    const o = await lockOrder(q, userId, orderId);
    if (o.status === "CANCELLED") throw new AppError("ALREADY_CANCELLED", "This order is already cancelled.", 409);
    if (!cancellable(o.status)) {
      throw new AppError("TOO_LATE_TO_CANCEL", `The order is ${o.status.toLowerCase().replace(/_/g, " ")}. It can only be cancelled before cooking starts.`, 409);
    }
    await q.query("UPDATE orders SET status='CANCELLED' WHERE id=$1", [o.id]);
    await q.query("INSERT INTO order_events (order_id, status, at) VALUES ($1,'CANCELLED',now())", [o.id]);
    return orderView(q, { ...o, status: "CANCELLED" });
  });
}

export async function listOrders(userId: string, limit = 10): Promise<OrderView[]> {
  const { rows } = await (await getDb()).query("SELECT id FROM orders WHERE user_id=$1 ORDER BY placed_at DESC LIMIT $2", [userId, limit]);
  const out: OrderView[] = [];
  for (const r of rows) out.push(await trackOrder(userId, r.id));
  return out;
}

/** Preference memory: what this user keeps ordering, optionally at one restaurant, rechecked against today's rules. */
export async function usual(user: User, restaurantName?: string) {
  const { rows } = await (await getDb()).query(
    `SELECT d.id AS dish_id, d.name, d.price, d.veg_type, d.jain_friendly, d.allergens,
            r.id AS restaurant_id, r.name AS restaurant_name, r.is_open, r.city,
            count(*)::int AS times, round(avg(i.quantity))::int AS usual_quantity, max(o.placed_at) AS last_ordered
     FROM order_items i JOIN orders o ON o.id=i.order_id JOIN dishes d ON d.id=i.dish_id JOIN restaurants r ON r.id=o.restaurant_id
     WHERE o.user_id=$1 AND o.status <> 'CANCELLED' AND i.added_by='' AND ($2::text IS NULL OR r.name ILIKE '%' || $2::text || '%')
     GROUP BY d.id, r.id ORDER BY times DESC, last_ordered DESC LIMIT 5`,
    [user.id, restaurantName?.replace(/[%_\\]/g, "").trim() || null],
  );
  return rows.map((r) => {
    const blocked = violations(r as any, user).map((v) => v.message);
    if (!r.is_open) blocked.push(`${r.restaurant_name} is closed right now.`);
    if (r.city !== user.city) blocked.push(`${r.restaurant_name} does not deliver to ${user.city}.`);
    return {
      dish_id: r.dish_id as string,
      name: r.name as string,
      price: r.price as number,
      restaurant_id: r.restaurant_id as string,
      restaurant_name: r.restaurant_name as string,
      times_ordered: r.times as number,
      usual_quantity: r.usual_quantity as number,
      orderable: !blocked.length,
      blocked_because: blocked,
    };
  });
}
