import { createRoom, presentRoom } from "./game";

export async function POST(request: Request) {
  try {
    const payload = (await request.json()) as {
      hostName?: string;
      maxPlayers?: number;
      playerId?: string;
    };

    if (!payload.playerId) {
      return Response.json({ error: "playerId is required" }, { status: 400 });
    }

    const room = await createRoom(payload.hostName ?? "Host", payload.playerId, payload.maxPlayers ?? 4);
    return Response.json({ room: presentRoom(room, payload.playerId) }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create room.";
    return Response.json({ error: message }, { status: 500 });
  }
}
