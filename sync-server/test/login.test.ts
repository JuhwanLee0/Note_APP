import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { handleRequest } from "../src/index";
import { resetUsedTicketsForTest, verifyToken } from "../src/auth";
import { makeEnv } from "./helpers";

it("requires delivery, limits attempts, consumes the code across isolates and isolates team admins", async () => {
  const { env, secret } = makeEnv();
  const db = new DatabaseSync(":memory:");
  for (const name of ["0001_init", "0002_accounts_groups_invites", "0003_login_challenges"]) {
    db.exec(readFileSync(`migrations/${name}.sql`, "utf8"));
  }
  env.DB = {
    prepare: (query: string) => ({
      bind: (...params: (string | number)[]) => ({
        run: async () => ({ meta: db.prepare(query).run(...params) }),
      }),
    }),
  } as unknown as D1Database;
  const email = "owner@example.org";
  const post = (route: string, data = {}) => handleRequest(new Request(`https://sync.test/auth/${route}`, {
    method: "POST", body: JSON.stringify({ email, ...data }),
  }), env);
  env.ALLOW_DEV_QUICK_LOGIN = "true";
  expect((await post("quick-login")).status).toBe(403);
  expect((await post("request-code")).status).toBe(503);
  let code = "";
  env.LOGIN_MAILER = {
    fetch: async (_url: string, init: { body: string }) => {
      const message = JSON.parse(init.body);
      expect(message.email).toBe(email);
      code = message.code;
      return new Response("ok");
    },
  } as unknown as Fetcher;
  const challenge = await (await post("request-code")).json<{challengeToken:string}>();
  expect(challenge).not.toHaveProperty("devCode");
  expect(code).toMatch(/^\d{6}$/);
  expect(await verifyToken(challenge.challengeToken, secret)).toBeNull();
  expect((await post("request-code")).status).toBe(429);
  expect((await post("verify-code", { ...challenge, code: "wrong" })).status).toBe(401);
  const result = await post("verify-code", { ...challenge, code });
  expect(result.status).toBe(200);
  const session = await result.json<{token:string; userId:string; ownedTeamSpaceId:string}>();
  expect((await verifyToken(session.token, secret))?.sub).toBe(session.userId);
  expect(session.ownedTeamSpaceId).not.toBe("team-space");
  expect(db.prepare("SELECT * FROM space_members WHERE space_id='team-space'").all()).toHaveLength(0);
  resetUsedTicketsForTest();
  expect((await post("verify-code", { ...challenge, code })).status).toBe(401);
  db.close();
});
