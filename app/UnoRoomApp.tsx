"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";

type CardColor = "red" | "yellow" | "green" | "blue" | "wild";

type UnoCard = {
  id: string;
  color: CardColor;
  label: string;
  type: string;
  value?: number;
};

type PlayerView = {
  id: string;
  name: string;
  handCount: number;
  isHost: boolean;
  isYou: boolean;
  isTurn: boolean;
};

type RoomView = {
  code: string;
  maxPlayers: number;
  phase: "lobby" | "playing" | "ended";
  hostId: string;
  isHost: boolean;
  currentPlayerId: string | null;
  currentColor: Exclude<CardColor, "wild">;
  direction: 1 | -1;
  topCard: UnoCard | null;
  message: string;
  winnerName: string | null;
  players: PlayerView[];
  you: {
    id: string;
    name: string;
    hand: UnoCard[];
    playableCardIds: string[];
  } | null;
};

const PLAYER_ID_KEY = "uno-friends-player-id";
const PLAYER_NAME_KEY = "uno-friends-player-name";
const ACTIVE_ROOM_KEY = "uno-friends-active-room";
const COLORS: Array<Exclude<CardColor, "wild">> = ["red", "yellow", "green", "blue"];

export default function UnoRoomApp() {
  const [playerId, setPlayerId] = useState("");
  const [playerName, setPlayerName] = useState("Player");
  const [hostName, setHostName] = useState("Host");
  const [joinName, setJoinName] = useState("Player");
  const [joinCode, setJoinCode] = useState("");
  const [maxPlayers, setMaxPlayers] = useState(4);
  const [room, setRoom] = useState<RoomView | null>(null);
  const [status, setStatus] = useState("Create a room or join with a room ID.");
  const [busy, setBusy] = useState(false);
  const [wildCardId, setWildCardId] = useState<string | null>(null);

  useEffect(() => {
    let existingId = window.localStorage.getItem(PLAYER_ID_KEY);
    if (!existingId) {
      existingId = crypto.randomUUID();
      window.localStorage.setItem(PLAYER_ID_KEY, existingId);
    }

    const storedName = window.localStorage.getItem(PLAYER_NAME_KEY) ?? "Player";
    const storedRoom = window.localStorage.getItem(ACTIVE_ROOM_KEY);
    setPlayerId(existingId);
    setPlayerName(storedName);
    setHostName(storedName === "Player" ? "Host" : storedName);
    setJoinName(storedName);

    if (storedRoom) {
      void loadRoom(storedRoom, existingId, false);
    }
  }, []);

  useEffect(() => {
    if (!room || !playerId) {
      return;
    }

    const interval = window.setInterval(() => {
      void loadRoom(room.code, playerId, false);
    }, 1500);

    return () => window.clearInterval(interval);
  }, [room?.code, playerId]);

  const playableSet = useMemo(() => new Set(room?.you?.playableCardIds ?? []), [room?.you?.playableCardIds]);
  const isMyTurn = Boolean(room?.you && room.currentPlayerId === room.you.id && room.phase === "playing");
  const currentPlayer = room?.players.find((player) => player.isTurn);

  async function createRoom(event: FormEvent) {
    event.preventDefault();
    await runAction(async () => {
      rememberName(hostName);
      const response = await fetch("/api/rooms", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hostName, maxPlayers, playerId }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error ?? "Could not create room.");
      }
      acceptRoom(data.room);
      setStatus("Room created. Share the room ID with friends.");
    });
  }

  async function joinRoom(event: FormEvent) {
    event.preventDefault();
    await runAction(async () => {
      rememberName(joinName);
      const code = normalizeCode(joinCode);
      const response = await fetch(`/api/rooms/${code}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "join", playerName: joinName, playerId }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error ?? "Could not join room.");
      }
      acceptRoom(data.room);
      setStatus("Joined room.");
    });
  }

  async function roomAction(action: string, extra: Record<string, unknown> = {}) {
    if (!room) {
      return;
    }

    await runAction(async () => {
      const response = await fetch(`/api/rooms/${room.code}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, playerId, ...extra }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error ?? "Could not update room.");
      }
      acceptRoom(data.room);
    });
  }

  async function loadRoom(code: string, id = playerId, showMissing = true) {
    if (!id) {
      return;
    }

    try {
      const response = await fetch(`/api/rooms/${normalizeCode(code)}?playerId=${encodeURIComponent(id)}`);
      const data = await response.json();
      if (!response.ok) {
        if (showMissing) {
          throw new Error(data.error ?? "Room not found.");
        }
        return;
      }
      acceptRoom(data.room);
    } catch (error) {
      if (showMissing) {
        setStatus(error instanceof Error ? error.message : "Could not load room.");
      }
    }
  }

  function acceptRoom(nextRoom: RoomView) {
    setRoom(nextRoom);
    setWildCardId(null);
    window.localStorage.setItem(ACTIVE_ROOM_KEY, nextRoom.code);
  }

  function rememberName(name: string) {
    const trimmed = name.trim() || "Player";
    window.localStorage.setItem(PLAYER_NAME_KEY, trimmed);
    setPlayerName(trimmed);
  }

  async function runAction(action: () => Promise<void>) {
    setBusy(true);
    setStatus("");
    try {
      await action();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  async function copyRoomId() {
    if (!room) {
      return;
    }
    await navigator.clipboard.writeText(room.code);
    setStatus("Room ID copied.");
  }

  function leaveRoom() {
    window.localStorage.removeItem(ACTIVE_ROOM_KEY);
    setRoom(null);
    setStatus("Create a room or join with a room ID.");
  }

  return (
    <main className="app-shell">
      <section className="table-surface" aria-label="UNO friends room">
        <div className="top-bar">
          <div>
            <p className="eyebrow">UNO with friends</p>
            <h1>Private rooms, quick rematches.</h1>
          </div>
          {room ? (
            <button className="ghost-button" type="button" onClick={leaveRoom}>
              Leave room
            </button>
          ) : null}
        </div>

        {!room ? (
          <div className="entry-grid">
            <form className="panel entry-panel" onSubmit={createRoom}>
              <div>
                <p className="panel-kicker">Host</p>
                <h2>Create room</h2>
              </div>
              <label>
                Your name
                <input value={hostName} onChange={(event) => setHostName(event.target.value)} maxLength={24} />
              </label>
              <label>
                Max players
                <select value={maxPlayers} onChange={(event) => setMaxPlayers(Number(event.target.value))}>
                  {[2, 3, 4, 5, 6, 7, 8].map((count) => (
                    <option value={count} key={count}>
                      {count} players
                    </option>
                  ))}
                </select>
              </label>
              <button className="primary-button" type="submit" disabled={busy || !playerId}>
                Create room
              </button>
            </form>

            <form className="panel entry-panel" onSubmit={joinRoom}>
              <div>
                <p className="panel-kicker">Friend</p>
                <h2>Join room</h2>
              </div>
              <label>
                Your name
                <input value={joinName} onChange={(event) => setJoinName(event.target.value)} maxLength={24} />
              </label>
              <label>
                Room ID
                <input
                  className="room-input"
                  value={joinCode}
                  onChange={(event) => setJoinCode(normalizeCode(event.target.value))}
                  placeholder="ABC123"
                  maxLength={6}
                />
              </label>
              <button className="primary-button" type="submit" disabled={busy || normalizeCode(joinCode).length < 4}>
                Join room
              </button>
            </form>
          </div>
        ) : (
          <div className="game-layout">
            <section className="panel room-panel">
              <div className="room-header">
                <div>
                  <p className="panel-kicker">Room ID</p>
                  <div className="room-code">{room.code}</div>
                </div>
                <button className="icon-button" type="button" onClick={copyRoomId} aria-label="Copy room ID" title="Copy room ID">
                  Copy
                </button>
              </div>

              <div className="status-strip">
                <span className={`phase-pill ${room.phase}`}>{phaseLabel(room.phase)}</span>
                <span>{room.players.length} / {room.maxPlayers} players</span>
              </div>

              <div className="player-list">
                {room.players.map((player) => (
                  <div className={`player-row ${player.isTurn ? "active" : ""}`} key={player.id}>
                    <div>
                      <strong>{player.name}</strong>
                      <span>{player.isYou ? "You" : player.isHost ? "Host" : "Friend"}</span>
                    </div>
                    <div className="player-actions">
                      <span>{player.handCount} cards</span>
                      {room.isHost && !player.isHost && room.phase !== "playing" ? (
                        <button
                          className="text-button"
                          type="button"
                          onClick={() => roomAction("kick", { targetPlayerId: player.id })}
                          disabled={busy}
                        >
                          Kick
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>

              {room.isHost ? (
                <div className="host-actions">
                  {room.phase === "lobby" ? (
                    <button className="primary-button" type="button" onClick={() => roomAction("start")} disabled={busy || room.players.length < 2}>
                      Start game
                    </button>
                  ) : null}
                  {room.phase === "ended" ? (
                    <button className="primary-button" type="button" onClick={() => roomAction("rematch")} disabled={busy || room.players.length < 2}>
                      Rematch
                    </button>
                  ) : null}
                </div>
              ) : null}
            </section>

            <section className="play-area">
              <div className="center-line">
                <div className="turn-card">
                  <p className="panel-kicker">Turn</p>
                  <h2>{room.phase === "ended" ? `${room.winnerName} wins` : currentPlayer?.name ?? "Waiting"}</h2>
                  <p>{room.message}</p>
                </div>
                <div className="discard-wrap">
                  <p className="panel-kicker">Discard</p>
                  {room.topCard ? <CardFace card={room.topCard} activeColor={room.currentColor} /> : <div className="empty-card">No card</div>}
                  <div className={`color-chip ${room.currentColor}`}>{room.currentColor}</div>
                </div>
                <div className="draw-wrap">
                  <p className="panel-kicker">Draw</p>
                  <button className="draw-pile" type="button" onClick={() => roomAction("draw")} disabled={!isMyTurn || busy}>
                    Draw
                  </button>
                  <p>{isMyTurn ? "Draw passes your turn." : "Wait for your turn."}</p>
                </div>
              </div>

              <div className="hand-header">
                <div>
                  <p className="panel-kicker">Your hand</p>
                  <h2>{room.you?.hand.length ?? 0} cards</h2>
                </div>
                <span>{isMyTurn ? "Playable cards are enabled." : "Cards unlock on your turn."}</span>
              </div>

              <div className="hand" aria-label="Your UNO cards">
                {room.you?.hand.map((card) => {
                  const playable = playableSet.has(card.id);
                  return (
                    <button
                      className={`card-button ${card.color} ${playable ? "playable" : ""}`}
                      type="button"
                      key={card.id}
                      disabled={!playable || busy}
                      onClick={() => (card.color === "wild" ? setWildCardId(card.id) : roomAction("play", { cardId: card.id }))}
                    >
                      <span>{card.color === "wild" ? "Wild" : card.color}</span>
                      <strong>{card.label}</strong>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {status ? <div className="toast" role="status">{status}</div> : null}
      </section>

      {wildCardId ? (
        <div className="modal-backdrop" role="presentation">
          <div className="modal" role="dialog" aria-modal="true" aria-label="Choose wild color">
            <h2>Choose a color</h2>
            <div className="color-grid">
              {COLORS.map((color) => (
                <button
                  className={`color-choice ${color}`}
                  type="button"
                  key={color}
                  onClick={() => roomAction("play", { cardId: wildCardId, chosenColor: color })}
                >
                  {color}
                </button>
              ))}
            </div>
            <button className="ghost-button" type="button" onClick={() => setWildCardId(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}

function CardFace({ card, activeColor }: { card: UnoCard; activeColor: Exclude<CardColor, "wild"> }) {
  const color = card.color === "wild" ? activeColor : card.color;
  return (
    <div className={`table-card ${color}`}>
      <span>{card.color === "wild" ? "Wild" : color}</span>
      <strong>{card.label}</strong>
    </div>
  );
}

function normalizeCode(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

function phaseLabel(phase: RoomView["phase"]) {
  if (phase === "lobby") {
    return "Lobby";
  }
  return phase === "playing" ? "Playing" : "Game ended";
}
