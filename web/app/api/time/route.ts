import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Server clock: lets the client correct device clock skew for the run timer. */
export async function GET() {
  return NextResponse.json({ now: Date.now() });
}
