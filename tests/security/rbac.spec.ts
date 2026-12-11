import { test, expect } from "@playwright/test";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { sessionHeaders } from "./helpers/session";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
    throw new Error("DATABASE_URL is required");
}

const pool = new Pool({ connectionString: databaseUrl });

let userId = "";
let adminId = "";

test.beforeEach(async () => {
    const suffix = randomUUID();

    userId = `rbac-user-${suffix}`;
    adminId = `rbac-admin-${suffix}`;

    await pool.query(
        `
    INSERT INTO "User"
      ("id", "email", "password", "name", "isAdmin", "isVerified")
    VALUES
      ($1, $2, 'unused-test-password', 'Regular User', false, true),
      ($3, $4, 'unused-test-password', 'Admin User', true, true)
    `,
        [
            userId,
            `${userId}@lab.test`,
            adminId,
            `${adminId}@lab.test`,
        ]
    );
});

test.afterEach(async () => {
    await pool.query(
        `DELETE FROM "User" WHERE "id" = ANY($1::text[])`,
        [[userId, adminId]]
    );
});

test.afterAll(async () => {
    await pool.end();
});

test("rejects unauthenticated requests", async ({ request }) => {
    const response = await request.get("/api/admin/users");

    expect(response.status()).toBe(401);
});

test("denies admin endpoint to regular users", async ({ request }) => {
    const response = await request.get("/api/admin/users", {
        headers: sessionHeaders(userId),
    });

    expect(response.status()).toBe(403);
});

test("allows admins to access the endpoint", async ({ request }) => {
    const response = await request.get("/api/admin/users", {
        headers: sessionHeaders(adminId),
    });

    expect(response.status()).toBe(200);

    const body = await response.json();

    expect(body.users).toEqual(
        expect.arrayContaining([
            expect.objectContaining({
                id: userId,
                isAdmin: false,
            }),
            expect.objectContaining({
                id: adminId,
                isAdmin: true,
            }),
        ])
    );

    expect(body.users).toEqual(
        expect.arrayContaining([
            expect.objectContaining({ id: userId }),
            expect.objectContaining({ id: adminId }),
        ])
    );

    for (const user of body.users) {
        expect(user).not.toHaveProperty("password");
        expect(user).not.toHaveProperty("passwordHash");
    }
});

test("rejects a valid session for a deleted user", async ({
    request,
}) => {
    await pool.query(
        `DELETE FROM "User" WHERE "id" = $1`,
        [userId]
    );

    const response = await request.get("/api/admin/users", {
        headers: sessionHeaders(userId),
    });

    expect(response.status()).toBe(401);
    await expect(response.json()).resolves.toEqual({
        error: "User not found",
    });
});

test("does not grant admin access after a mass-assignment attempt", async ({
    request,
}) => {
    const updateResponse = await request.patch("/api/users/profile", {
        headers: sessionHeaders(userId),
        data: {
            name: "Regular User",
            isAdmin: true,
        },
    });

    expect(updateResponse.status()).toBe(200);

    const adminResponse = await request.get("/api/admin/users", {
        headers: sessionHeaders(userId),
    });

    expect(adminResponse.status()).toBe(403);

    const databaseResult = await pool.query<{ isAdmin: boolean }>(
        `SELECT "isAdmin" FROM "User" WHERE "id" = $1`,
        [userId]
    );

    expect(databaseResult.rows[0].isAdmin).toBe(false);
});

test("revokes admin access on an already issued session after a role downgrade", async ({
    request,
}) => {
    // Issue the session once and reuse the same cookie for both requests,
    // so the only thing that changes between them is the role in the database.
    const headers = sessionHeaders(adminId);

    const beforeDowngrade = await request.get("/api/admin/users", { headers });

    expect(beforeDowngrade.status()).toBe(200);

    await pool.query(
        `UPDATE "User" SET "isAdmin" = false WHERE "id" = $1`,
        [adminId]
    );

    const afterDowngrade = await request.get("/api/admin/users", { headers });

    expect(
        afterDowngrade.status(),
        "A downgraded admin kept admin access with a token issued before the downgrade"
    ).toBe(403);
    await expect(afterDowngrade.json()).resolves.toEqual({
        error: "Admin access required",
    });
});

test("grants admin access on an already issued session after a role upgrade", async ({
    request,
}) => {
    const headers = sessionHeaders(userId);

    const beforeUpgrade = await request.get("/api/admin/users", { headers });

    expect(beforeUpgrade.status()).toBe(403);

    await pool.query(
        `UPDATE "User" SET "isAdmin" = true WHERE "id" = $1`,
        [userId]
    );

    const afterUpgrade = await request.get("/api/admin/users", { headers });

    expect(afterUpgrade.status()).toBe(200);
});
