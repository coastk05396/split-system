import { expenseInputSchema } from "@split/shared";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../api.js";
import { requireUser } from "../auth/require-user.js";
import { createDb } from "../db/client.js";
import type { AppDeps } from "../deps.js";
import { requireMember, requireWritableMember } from "../groups/membership.js";
import { groupLedger } from "../ledger-client.js";
import { fxRates } from "../db/schema.js";
import { rateLimit } from "../rate-limit.js";
import { parseBody, requireIdempotencyKey, requireIfMatch } from "../request-guards.js";
import { readBalances } from "../groups/members.js";

/** Expenses and Balances (SPEC §5.1, decisions 15, 16, 23). Any active Member may write. */
export function expenseRoutes(deps: AppDeps) {
  const signedIn = requireUser(deps.now);
  const limited = rateLimit("expense_write", deps.now);

  return new Hono<AppEnv>()
    .get("/groups/:id/expenses", signedIn, async (c) => {
      const db = createDb(c.env.DB);
      const me = await requireMember(db, c.req.param("id"), c.var.userId);
      return c.json(
        (
          await groupLedger(c.env, me.groupId).expense({
            action: "list",
            actorMemberId: me.id,
            cursor: c.req.query("cursor"),
          })
        ).value,
        200,
      );
    })
    .post("/groups/:id/expenses", signedIn, limited, async (c) => {
      const db = createDb(c.env.DB);
      const me = await requireWritableMember(db, c.req.param("id"), c.var.userId);
      const key = requireIdempotencyKey(c);
      const input = await parseBody(c, expenseInputSchema);
      const rates = await db.select().from(fxRates).where(eq(fxRates.rateDate, input.fxDate));
      const { value, rev } = await groupLedger(c.env, me.groupId).expense({
        action: "create",
        actorMemberId: me.id,
        memberId: me.id,
        input,
        key,
        now: deps.now(),
        rates: rates.map((r) => ({
          base: r.baseCurrency,
          quote: r.quoteCurrency,
          rate: r.rateScaled,
        })),
      });
      c.header("X-Group-Rev", String(rev));
      return c.json(value, 201);
    })
    .get("/groups/:id/expenses/:eid", signedIn, async (c) => {
      const db = createDb(c.env.DB);
      const me = await requireMember(db, c.req.param("id"), c.var.userId);
      return c.json(
        (
          await groupLedger(c.env, me.groupId).expense({
            action: "get",
            id: c.req.param("eid"),
            actorMemberId: me.id,
          })
        ).value,
        200,
      );
    })
    .patch("/groups/:id/expenses/:eid", signedIn, limited, async (c) => {
      const db = createDb(c.env.DB);
      const me = await requireWritableMember(db, c.req.param("id"), c.var.userId);
      const expected = requireIfMatch(c);
      const input = await parseBody(c, expenseInputSchema);
      const rates = await db.select().from(fxRates).where(eq(fxRates.rateDate, input.fxDate));
      const { value, rev } = await groupLedger(c.env, me.groupId).expense({
        action: "update",
        actorMemberId: me.id,
        id: c.req.param("eid"),
        memberId: me.id,
        input,
        expected,
        now: deps.now(),
        rates: rates.map((r) => ({
          base: r.baseCurrency,
          quote: r.quoteCurrency,
          rate: r.rateScaled,
        })),
      });
      c.header("X-Group-Rev", String(rev));
      return c.json(value, 200);
    })
    .delete("/groups/:id/expenses/:eid", signedIn, limited, async (c) => {
      const db = createDb(c.env.DB);
      const me = await requireWritableMember(db, c.req.param("id"), c.var.userId);
      const { rev } = await groupLedger(c.env, me.groupId).expense({
        action: "delete",
        actorMemberId: me.id,
        id: c.req.param("eid"),
        now: deps.now(),
      });
      c.header("X-Group-Rev", String(rev));
      return c.body(null, 204);
    })
    .get("/groups/:id/balances", signedIn, async (c) => {
      const db = createDb(c.env.DB);
      const me = await requireMember(db, c.req.param("id"), c.var.userId);
      return c.json(await readBalances(db, me.groupId, me.id, c.env), 200);
    });
}
