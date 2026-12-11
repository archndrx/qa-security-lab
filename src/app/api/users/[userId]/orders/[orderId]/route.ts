import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionUserId } from "@/lib/auth";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ userId: string; orderId: string }> }
) {
  const { userId, orderId: rawOrderId } = await params;
  const orderId = Number(rawOrderId);

  if (!Number.isInteger(orderId) || orderId <= 0) {
    return NextResponse.json(
      { error: "Invalid order ID" },
      { status: 400 }
    );
  }

  const currentUserId = await getSessionUserId(request);

  if (!currentUserId) {
    return NextResponse.json(
      { error: "Authentication required" },
      { status: 401 }
    );
  }

  // Parent check: the user in the path must be the session user.
  if (userId !== currentUserId) {
    return NextResponse.json(
      { error: "Forbidden" },
      { status: 403 }
    );
  }

  // Child check: scope the lookup to the parent, so an order that exists
  // but belongs to another user is treated exactly like a missing one.
  const order = await db.orm.public.Order
    .where({ id: orderId, userId })
    .first();

  if (!order) {
    return NextResponse.json(
      { error: "Order not found" },
      { status: 404 }
    );
  }

  return NextResponse.json(order);
}
