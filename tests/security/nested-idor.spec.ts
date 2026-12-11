import { test, expect } from "@playwright/test";
import { TEST_USERS, TEST_ORDERS } from "./config/test-data";
import { sessionHeaders } from "./helpers/session";

const NON_EXISTENT_ORDER = 999999;

function nestedOrderPath(userId: string, orderId: number | string) {
  return `/api/users/${userId}/orders/${orderId}`;
}

test.describe("Nested Object Reference Security Tests", () => {
  test("Alice can access her own order through her own user path", async ({
    request,
  }) => {
    const response = await request.get(
      nestedOrderPath(TEST_USERS.alice.id, TEST_ORDERS.aliceMacbook),
      { headers: sessionHeaders(TEST_USERS.alice.id) }
    );

    expect(response.status()).toBe(200);

    const body = await response.json();
    expect(body.id).toBe(TEST_ORDERS.aliceMacbook);
    expect(body.userId).toBe(TEST_USERS.alice.id);
  });

  test("Bob cannot reach Alice's order by nesting it under his own user ID", async ({
    request,
  }) => {
    // The parent ID is Bob's own, so a parent-only check passes.
    // Only a check that the child belongs to the parent blocks this.
    const response = await request.get(
      nestedOrderPath(TEST_USERS.bob.id, TEST_ORDERS.aliceMacbook),
      { headers: sessionHeaders(TEST_USERS.bob.id) }
    );

    expect(
      response.status(),
      "Cross-user order returned through a nested path the attacker owns"
    ).toBe(404);

    const body = await response.json();
    expect(body).not.toHaveProperty("userId");
    expect(body).not.toHaveProperty("product");
  });

  test("Foreign order under own path is indistinguishable from a missing order", async ({
    request,
  }) => {
    const headers = sessionHeaders(TEST_USERS.bob.id);

    const foreign = await request.get(
      nestedOrderPath(TEST_USERS.bob.id, TEST_ORDERS.aliceMacbook),
      { headers }
    );
    const missing = await request.get(
      nestedOrderPath(TEST_USERS.bob.id, NON_EXISTENT_ORDER),
      { headers }
    );

    expect(foreign.status()).toBe(missing.status());
    expect(await foreign.json()).toEqual(await missing.json());
  });

  test("Bob cannot use Alice's user ID as the parent", async ({ request }) => {
    const response = await request.get(
      nestedOrderPath(TEST_USERS.alice.id, TEST_ORDERS.aliceMacbook),
      { headers: sessionHeaders(TEST_USERS.bob.id) }
    );

    expect(response.status()).toBe(403);
  });

  test("Bob cannot fetch his own order under Alice's user ID", async ({
    request,
  }) => {
    const response = await request.get(
      nestedOrderPath(TEST_USERS.alice.id, TEST_ORDERS.bobMonitor),
      { headers: sessionHeaders(TEST_USERS.bob.id) }
    );

    expect(response.status()).toBe(403);
  });

  test("Request without a session is rejected", async ({ request }) => {
    const response = await request.get(
      nestedOrderPath(TEST_USERS.alice.id, TEST_ORDERS.aliceMacbook)
    );

    expect(response.status()).toBe(401);
  });

  test("Invalid nested order ID is rejected", async ({ request }) => {
    const response = await request.get(
      nestedOrderPath(TEST_USERS.alice.id, "invalid"),
      { headers: sessionHeaders(TEST_USERS.alice.id) }
    );

    expect(response.status()).toBe(400);
  });
});
