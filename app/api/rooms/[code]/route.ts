import {
  drawCard,
  getRoom,
  joinRoom,
  kickPlayer,
  parseRoomCode,
  playCard,
  presentRoom,
  rematch,
  saveRoom,
  startGame,
} from "../game";

type RouteContext = {
  params: Promise<{ code: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  try {
    const { code: rawCode } = await context.params;
    const code = parseRoomCode(rawCode);
    const playerId = new URL(request.url).searchParams.get("playerId") ?? "";
    const room = await getRoom(code);

    if (!room) {
      return Response.json({ error: "Room not found." }, { status: 404 });
    }

    return Response.json({ room: presentRoom(room, playerId) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load room.";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { code: rawCode } = await context.params;
    const code = parseRoomCode(rawCode);
    const payload = (await request.json()) as {
      action?: string;
      playerId?: string;
      playerName?: string;
      targetPlayerId?: string;
      cardId?: string;
      chosenColor?: "red" | "yellow" | "green" | "blue";
    };

    if (!payload.playerId) {
      return Response.json({ error: "playerId is required" }, { status: 400 });
    }

    const room = await getRoom(code);
    if (!room) {
      return Response.json({ error: "Room not found." }, { status: 404 });
    }

    switch (payload.action) {
      case "join":
        joinRoom(room, payload.playerId, payload.playerName ?? "Player");
        break;
      case "start":
        startGame(room, payload.playerId);
        break;
      case "rematch":
        rematch(room, payload.playerId);
        break;
      case "kick":
        if (!payload.targetPlayerId) {
          return Response.json({ error: "targetPlayerId is required" }, { status: 400 });
        }
        kickPlayer(room, payload.playerId, payload.targetPlayerId);
        break;
      case "play":
        if (!payload.cardId) {
          return Response.json({ error: "cardId is required" }, { status: 400 });
        }
        playCard(room, payload.playerId, payload.cardId, payload.chosenColor);
        break;
      case "draw":
        drawCard(room, payload.playerId);
        break;
      default:
        return Response.json({ error: "Unknown room action." }, { status: 400 });
    }

    await saveRoom(room);
    return Response.json({ room: presentRoom(room, payload.playerId) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update room.";
    return Response.json({ error: message }, { status: 400 });
  }
}
