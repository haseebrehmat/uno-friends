import { env } from "cloudflare:workers";

type CardColor = "red" | "yellow" | "green" | "blue" | "wild";
type CardType = "number" | "skip" | "reverse" | "draw-two" | "wild" | "wild-draw-four";

export type UnoCard = {
  id: string;
  color: CardColor;
  label: string;
  type: CardType;
  value?: number;
};

type Player = {
  id: string;
  name: string;
  hand: UnoCard[];
  joinedAt: number;
};

type RoomPhase = "lobby" | "playing" | "ended";

export type RoomState = {
  code: string;
  maxPlayers: number;
  hostId: string;
  players: Player[];
  phase: RoomPhase;
  drawPile: UnoCard[];
  discardPile: UnoCard[];
  currentColor: CardColor;
  currentPlayerId: string | null;
  direction: 1 | -1;
  winnerId: string | null;
  message: string;
  createdAt: number;
  updatedAt: number;
};

type D1RunResult = {
  success: boolean;
  meta?: {
    changes?: number;
  };
};

const COLORS: CardColor[] = ["red", "yellow", "green", "blue"];
const ROOM_TTL_MS = 1000 * 60 * 60 * 12;

export async function ensureRoomsTable() {
  await env.DB.batch([
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS rooms (
        code TEXT PRIMARY KEY,
        state TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at INTEGER NOT NULL
      )`,
    ),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS rooms_expires_at_idx ON rooms (expires_at)"),
  ]);
}

export async function getRoom(code: string) {
  await ensureRoomsTable();
  const row = await env.DB.prepare("SELECT state FROM rooms WHERE code = ? AND expires_at > ?")
    .bind(code.toUpperCase(), Date.now())
    .first<{ state: string }>();

  if (!row) {
    return null;
  }

  return JSON.parse(row.state) as RoomState;
}

export async function saveRoom(room: RoomState) {
  room.updatedAt = Date.now();
  const state = JSON.stringify(room);
  const expiresAt = room.updatedAt + ROOM_TTL_MS;
  await env.DB.prepare(
    "UPDATE rooms SET state = ?, updated_at = CURRENT_TIMESTAMP, expires_at = ? WHERE code = ?",
  )
    .bind(state, expiresAt, room.code)
    .run<D1RunResult>();
}

export async function createRoom(hostName: string, playerId: string, maxPlayers: number) {
  await ensureRoomsTable();
  const roomMax = Math.min(Math.max(Math.trunc(maxPlayers), 2), 8);
  const now = Date.now();
  const player: Player = {
    id: playerId,
    name: cleanName(hostName, "Host"),
    hand: [],
    joinedAt: now,
  };

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = makeRoomCode();
    const room: RoomState = {
      code,
      maxPlayers: roomMax,
      hostId: playerId,
      players: [player],
      phase: "lobby",
      drawPile: [],
      discardPile: [],
      currentColor: "red",
      currentPlayerId: null,
      direction: 1,
      winnerId: null,
      message: "Waiting for friends to join.",
      createdAt: now,
      updatedAt: now,
    };

    const result = await env.DB.prepare(
      "INSERT OR IGNORE INTO rooms (code, state, expires_at) VALUES (?, ?, ?)",
    )
      .bind(code, JSON.stringify(room), now + ROOM_TTL_MS)
      .run<D1RunResult>();

    if (result.success && (result.meta?.changes ?? 0) > 0) {
      const inserted = await getRoom(code);
      if (inserted) {
        return inserted;
      }
    }
  }

  throw new Error("Could not create a unique room. Try again.");
}

export function joinRoom(room: RoomState, playerId: string, playerName: string) {
  const existing = room.players.find((player) => player.id === playerId);
  if (existing) {
    existing.name = cleanName(playerName, existing.name);
    room.message = `${existing.name} rejoined the room.`;
    return room;
  }

  if (room.phase !== "lobby") {
    throw new Error("This game has already started. Ask the host to rematch after it ends.");
  }

  if (room.players.length >= room.maxPlayers) {
    throw new Error("This room is full.");
  }

  room.players.push({
    id: playerId,
    name: cleanName(playerName, "Player"),
    hand: [],
    joinedAt: Date.now(),
  });
  room.message = `${room.players[room.players.length - 1].name} joined the room.`;
  return room;
}

export function startGame(room: RoomState, playerId: string) {
  requireHost(room, playerId);
  if (room.players.length < 2) {
    throw new Error("At least two players are needed to start.");
  }
  return dealNewGame(room, "Game started.");
}

export function rematch(room: RoomState, playerId: string) {
  requireHost(room, playerId);
  if (room.phase !== "ended") {
    throw new Error("Rematch is available after the current game ends.");
  }
  if (room.players.length < 2) {
    throw new Error("At least two players are needed for a rematch.");
  }
  return dealNewGame(room, "Rematch started.");
}

export function kickPlayer(room: RoomState, hostId: string, kickedPlayerId: string) {
  requireHost(room, hostId);
  if (kickedPlayerId === room.hostId) {
    throw new Error("The host cannot kick themselves.");
  }
  if (room.phase === "playing") {
    throw new Error("Players can be kicked before a game or before a rematch.");
  }

  const kicked = room.players.find((player) => player.id === kickedPlayerId);
  room.players = room.players.filter((player) => player.id !== kickedPlayerId);
  room.message = kicked ? `${kicked.name} was removed by the host.` : "Player removed.";
  return room;
}

export function playCard(room: RoomState, playerId: string, cardId: string, chosenColor?: CardColor) {
  requirePlaying(room);
  const player = getCurrentPlayer(room, playerId);
  const card = player.hand.find((candidate) => candidate.id === cardId);

  if (!card) {
    throw new Error("That card is not in your hand.");
  }

  if (!isPlayable(card, room)) {
    throw new Error("That card cannot be played right now.");
  }

  if (card.color === "wild" && !COLORS.includes(chosenColor as CardColor)) {
    throw new Error("Choose a color for the wild card.");
  }

  player.hand = player.hand.filter((candidate) => candidate.id !== cardId);
  room.discardPile.push(card);
  room.currentColor = card.color === "wild" ? (chosenColor as CardColor) : card.color;
  room.message = `${player.name} played ${card.label}.`;

  if (player.hand.length === 0) {
    room.phase = "ended";
    room.winnerId = player.id;
    room.currentPlayerId = null;
    room.message = `${player.name} wins the game.`;
    return room;
  }

  advanceAfterCard(room, card);
  return room;
}

export function drawCard(room: RoomState, playerId: string) {
  requirePlaying(room);
  const player = getCurrentPlayer(room, playerId);
  const drawn = drawCards(room, 1);
  player.hand.push(...drawn);
  room.message = `${player.name} drew a card and passed.`;
  room.currentPlayerId = nextPlayer(room, 1).id;
  return room;
}

export function presentRoom(room: RoomState, viewerId: string) {
  const topCard = room.discardPile[room.discardPile.length - 1] ?? null;
  const viewer = room.players.find((player) => player.id === viewerId) ?? null;
  const winner = room.players.find((player) => player.id === room.winnerId) ?? null;
  const playableCardIds =
    viewer && room.phase === "playing" && room.currentPlayerId === viewer.id
      ? viewer.hand.filter((card) => isPlayable(card, room)).map((card) => card.id)
      : [];

  return {
    code: room.code,
    maxPlayers: room.maxPlayers,
    phase: room.phase,
    hostId: room.hostId,
    isHost: room.hostId === viewerId,
    currentPlayerId: room.currentPlayerId,
    currentColor: room.currentColor,
    direction: room.direction,
    topCard,
    message: room.message,
    winnerName: winner?.name ?? null,
    players: room.players.map((player) => ({
      id: player.id,
      name: player.name,
      handCount: player.hand.length,
      isHost: player.id === room.hostId,
      isYou: player.id === viewerId,
      isTurn: player.id === room.currentPlayerId,
    })),
    you: viewer
      ? {
          id: viewer.id,
          name: viewer.name,
          hand: viewer.hand,
          playableCardIds,
        }
      : null,
  };
}

export function parseRoomCode(value: string) {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

export function cleanName(value: string, fallback: string) {
  const cleaned = value.trim().replace(/\s+/g, " ").slice(0, 24);
  return cleaned || fallback;
}

function dealNewGame(room: RoomState, message: string) {
  const deck = shuffle(buildDeck());
  room.players = room.players.map((player) => ({
    ...player,
    hand: deck.splice(0, 7),
  }));

  let firstCard = deck.shift();
  while (firstCard && firstCard.color === "wild") {
    deck.push(firstCard);
    firstCard = deck.shift();
  }

  if (!firstCard) {
    throw new Error("Could not deal the game.");
  }

  room.phase = "playing";
  room.drawPile = deck;
  room.discardPile = [firstCard];
  room.currentColor = firstCard.color;
  room.direction = 1;
  room.winnerId = null;
  room.currentPlayerId = room.players[0].id;
  room.message = message;
  return room;
}

function advanceAfterCard(room: RoomState, card: UnoCard) {
  if (card.type === "reverse") {
    if (room.players.length === 2) {
      room.currentPlayerId = nextPlayer(room, 2).id;
      return;
    }

    room.direction = room.direction === 1 ? -1 : 1;
    room.currentPlayerId = nextPlayer(room, 1).id;
    return;
  }

  if (card.type === "skip") {
    room.currentPlayerId = nextPlayer(room, 2).id;
    return;
  }

  if (card.type === "draw-two" || card.type === "wild-draw-four") {
    const target = nextPlayer(room, 1);
    target.hand.push(...drawCards(room, card.type === "draw-two" ? 2 : 4));
    room.currentPlayerId = nextPlayer(room, 2).id;
    room.message += ` ${target.name} draws ${card.type === "draw-two" ? "two" : "four"}.`;
    return;
  }

  room.currentPlayerId = nextPlayer(room, 1).id;
}

function drawCards(room: RoomState, count: number) {
  const drawn: UnoCard[] = [];
  for (let index = 0; index < count; index += 1) {
    if (room.drawPile.length === 0) {
      refillDrawPile(room);
    }
    const card = room.drawPile.shift();
    if (card) {
      drawn.push(card);
    }
  }
  return drawn;
}

function refillDrawPile(room: RoomState) {
  if (room.discardPile.length <= 1) {
    return;
  }

  const topCard = room.discardPile[room.discardPile.length - 1];
  room.drawPile = shuffle(room.discardPile.slice(0, -1));
  room.discardPile = [topCard];
}

function nextPlayer(room: RoomState, steps: number) {
  const currentIndex = room.players.findIndex((player) => player.id === room.currentPlayerId);
  const baseIndex = currentIndex >= 0 ? currentIndex : 0;
  const nextIndex = (baseIndex + room.direction * steps + room.players.length * 20) % room.players.length;
  return room.players[nextIndex];
}

function getCurrentPlayer(room: RoomState, playerId: string) {
  if (room.currentPlayerId !== playerId) {
    throw new Error("It is not your turn.");
  }

  const player = room.players.find((candidate) => candidate.id === playerId);
  if (!player) {
    throw new Error("You are not in this room.");
  }

  return player;
}

function requirePlaying(room: RoomState) {
  if (room.phase !== "playing") {
    throw new Error("The game is not in progress.");
  }
}

function requireHost(room: RoomState, playerId: string) {
  if (room.hostId !== playerId) {
    throw new Error("Only the host can do that.");
  }
}

function isPlayable(card: UnoCard, room: RoomState) {
  const topCard = room.discardPile[room.discardPile.length - 1];
  if (!topCard) {
    return true;
  }

  return (
    card.color === "wild" ||
    card.color === room.currentColor ||
    (card.type === "number" && topCard.type === "number" && card.value === topCard.value) ||
    (card.type !== "number" && card.type === topCard.type)
  );
}

function buildDeck() {
  const deck: UnoCard[] = [];
  for (const color of COLORS) {
    deck.push(makeCard(color, "0", "number", 0));
    for (let value = 1; value <= 9; value += 1) {
      deck.push(makeCard(color, String(value), "number", value));
      deck.push(makeCard(color, String(value), "number", value));
    }
    for (const action of ["skip", "reverse", "draw-two"] as const) {
      deck.push(makeCard(color, actionLabel(action), action));
      deck.push(makeCard(color, actionLabel(action), action));
    }
  }

  for (let index = 0; index < 4; index += 1) {
    deck.push(makeCard("wild", "Wild", "wild"));
    deck.push(makeCard("wild", "+4 Wild", "wild-draw-four"));
  }

  return deck;
}

function makeCard(color: CardColor, label: string, type: CardType, value?: number): UnoCard {
  return {
    id: `${color}-${type}-${value ?? label}-${crypto.randomUUID()}`,
    color,
    label,
    type,
    value,
  };
}

function actionLabel(type: Exclude<CardType, "number" | "wild" | "wild-draw-four">) {
  if (type === "draw-two") {
    return "+2";
  }
  return type === "skip" ? "Skip" : "Reverse";
}

function shuffle<T>(items: T[]) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

function makeRoomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let index = 0; index < 6; index += 1) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}
