// Hosted play (signed in): the browser build's net.js + bootstrap.js rooms
// flow on starhermit:platform rooms. Quick-join an open two-seat table of
// this game, or host one (its metadata names today's daily course and
// seed) and wait for an opponent; the host starts the match. The HOST runs
// the same deterministic rules (js/rules.js): a guest sends its strike
// commands, the host validates them (seat, turn, legality, idempotent by
// command id), steps the rules and broadcasts the new state, events and
// roll trace to everyone (over the 8 KB frame cap the trace is dropped and
// the guest settles at once). The sender of every frame is the platform's
// participant id, never a name inside the payload. Names are the
// participants' display names.
//
// Policy (results are server-authoritative): a host-routed table has no
// server script refereeing it, so hosted rounds are not recorded — no
// leaderboard post, no room result (the browser build's POST
// /rooms/{id}/result has no counterpart on the runtime).
import { rooms, type Participant, type Room, type RoomSocket } from "starhermit:platform";
import * as audio from "./audio.ts";
import { Content, Rules, type Command, type Course, type GameEvent, type ResultRow, type State, type TracePoint } from "./classic.ts";
import { T } from "./i18n.ts";
import { G, announce, finishRaceIfReady, handleResult, showScreen, showTitle, startRound, toast } from "./main.ts";
import * as platform from "./platform.ts";
import * as render from "./render.ts";
import { frame } from "starhermit:engine";

const MAX_FRAME = 8 * 1024 - 64;
export type Stop = null | "terms" | "expired" | "unavailable";
type LobbyKind = "daily" | "private" | "quick";
export const courseChoices = [...Content.JOURNEY, ...Content.PRACTICE.filter((c) => !Content.JOURNEY.includes(c))];
interface RaceSeat { state: State; result: ResultRow | null; trace: TracePoint[]; since: number }
interface Hosted {
  room: Room | null; socket: RoomSocket | null; myPid: string | null; hostPid: string | null; isHost: boolean;
  participants: Participant[]; started: boolean; course: Course | null; players: string[];
  cmdSeq: number; applied: Record<string, true>; pending: Record<string, Command>;
  status: string; failed: boolean;
  kind: LobbyKind; selection: number; race: Map<string, RaceSeat>; startedAt: number; connected: Set<string>;
}
let H: Hosted | null = null;
let stop: Stop = null;
const enc = new TextEncoder();
const dec = new TextDecoder();

export function available(): boolean { return platform.signedIn(); }
export function state(): Readonly<Hosted> | null { return H; }
export function stopReason(): Stop { return stop; }
export function myId(): string | null { return H?.myPid ?? null; }
export function racing(): boolean { return !!H?.started && H.kind !== "daily"; }
export function raceResults(): ResultRow[] | null {
  const seats = H && [...H.race.values()];
  if (!seats?.length || seats.some((seat) => !seat.result)) return null;
  return seats.map((seat) => seat.result!).sort((a, b) => Number(!!b.holed) - Number(!!a.holed)
    || (a.holed ? a.elapsedMs! - b.elapsedMs! : a.total - b.total) || a.total - b.total || a.id.localeCompare(b.id));
}
export function nameOf(id: string): string {
  const p = H?.participants.find((x) => x.id === id);
  return p ? p.displayName : T("Player {id}", { id: String(id).slice(0, 8) });
}
export function stopText(kind: Stop): string {
  return kind === "terms" ? T("Accept the updated StarHermit terms to keep playing online — reopen the game from StarHermit.")
    : kind === "expired" ? T("Your StarHermit session expired — reopen the game from StarHermit to play online.")
    : kind === "unavailable" ? T("This table is no longer available — leave the round to play solo or start a new match.") : "";
}

function errKind(e: unknown): string { return (e && typeof e === "object" && "kind" in e ? String((e as { kind: string }).kind) : "error"); }

/** Title → Hosted Play: join an open table or host one. */
export function openLobby(kind: LobbyKind = "daily", code = ""): void {
  if (!available()) return;
  if (stop !== "terms" && stop !== "expired") stop = null;
  H = {
    room: null, socket: null, myPid: null, hostPid: null, isHost: false, participants: [], started: false, course: null, players: [],
    cmdSeq: 0, applied: {}, pending: {}, status: T("Connecting…"), failed: false,
    kind, selection: 0, race: new Map(), startedAt: 0, connected: new Set(),
  };
  const h = H;
  showScreen("lobby");
  void (async () => {
    let room: Room | null = null;
    try {
      if (code) room = await rooms.joinByCode(code);
      else if (kind !== "private") room = await rooms.quickJoin({ teamCount: 1, seatsPerTeam: 2, metadata: { pocketGreensQueue: kind } });
    }
    catch (e) { return fail(h, e, "Hosted play is unavailable right now ({error})."); }
    if (!room) {
      try {
        room = await rooms.create({ teamCount: 1, seatsPerTeam: kind === "private" ? 4 : 2, isVisible: kind !== "private", joinInProgress: false, aiPlayers: 0, backfillAiPlayers: false, metadata: { pocketGreensQueue: kind } });
        const created = room;
        try { room = await rooms.open(created.id); }
        catch (e) { void rooms.leave(created.id).catch(() => undefined); throw e; }
      } catch (e) { return fail(h, e, "Could not create a room ({error})."); }
    }
    if (H !== h) { void rooms.leave(room.id).catch(() => undefined); return; }
    h.room = room;
    const metadata = room.metadata;
    if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
      const queue = (metadata as Record<string, unknown>).pocketGreensQueue;
      if (queue === "private" || queue === "quick" || queue === "daily") h.kind = queue;
    }
    adoptRoster(h, room);
    const socket = rooms.connect(room.id);
    h.socket = socket;
    socket.on("roster", (r) => { if (H === h) adoptRoster(h, r); });
    socket.on("open", () => {
      if (H !== h || h.kind === "daily") return;
      if (h.started) { onStopped(h, "ended"); return; }
      if (h.isHost) maybeStart(h);
      else send(h, { k: "ready" });
    });
    socket.on("data", (from, payload) => { if (H === h) onData(h, from, payload); });
    socket.on("stopped", (reason) => { if (H === h) onStopped(h, reason); });
  })();
}
function fail(h: Hosted, e: unknown, msg: string): void {
  if (H !== h) return;
  if (errKind(e) === "terms-required") { stop = "terms"; h.status = stopText("terms"); h.failed = true; return; }
  h.status = T(msg, { error: errKind(e) }) + " " + T("Practice against the deterministic AI instead — it is always available.");
  h.failed = true;
}
function adoptRoster(h: Hosted, room: Room): void {
  h.room = room;
  h.participants = room.participants.filter((p) => !p.isAi);
  const me = platform.userId();
  const mine = h.participants.find((p) => p.userId === me);
  if (mine) h.myPid = mine.id;
  const host = h.participants.find((p) => p.isHost);
  if (host) h.hostPid = host.id;
  h.isHost = !!mine && !!host && mine.id === host.id;
  if (h.started) {
    if (h.kind !== "daily" && h.players.some((id) => !h.participants.some((p) => p.id === id))) onStopped(h, "ended");
    return;
  }
  h.status = h.participants.length < 2 ? T("Waiting for an opponent to join this room…")
    : h.isHost ? T("Opponent found — start when ready.") : T("Opponent found — waiting for the host to start.");
  maybeStart(h);
}

export function pickCourse(index: number): void { if (H?.isHost && !H.started && courseChoices[index]) H.selection = index; }
export function readyToStart(): boolean {
  const h = H;
  return !!h?.isHost && !h.started && h.participants.length >= 2 && h.socket?.state === "open"
    && (h.kind === "daily" || h.participants.every((p) => p.id === h.myPid || h.connected.has(p.id)));
}

function maybeStart(h: Hosted): void {
  if (h.kind === "quick" && readyToStart()) hostStart();
}

function send(h: Hosted, msg: Record<string, unknown>): boolean {
  if (!h.socket) return false;
  const bytes = enc.encode(JSON.stringify(msg));
  if (bytes.length > MAX_FRAME) return false;
  return h.socket.sendData(bytes);
}

/** Host: start the match on today's daily course. */
export function hostStart(): void {
  const h = H;
  if (!h || !readyToStart()) return;
  const ids = h.participants.map((p) => p.id);
  if (ids.length < 2 || !h.myPid) { toast(() => T("Still waiting for an opponent")); return; }
  h.players = [h.myPid, ...ids.filter((id) => id !== h.myPid)];
  h.course = h.kind === "private" ? courseChoices[h.selection]! : h.kind === "quick" ? Content.AUTHORED[0]! : Content.dailyCourse(platform.nowMs());
  if (!send(h, { k: "start", course: h.course, players: h.players })) { toast(() => T("Could not reach the room")); return; }
  begin(h);
}
function begin(h: Hosted): void {
  h.started = true;
  h.startedAt = frame().time;
  const racing = h.kind !== "daily";
  startRound("hosted", [h.course!], { players: racing ? [h.myPid!] : h.players, seed: h.room!.id });
  if (racing) for (const id of h.players) {
    h.race.set(id, { state: Rules.makeState(h.room!.id, h.course!, [id]), result: null, trace: [], since: 0 });
  }
}

function raceData(h: Hosted, from: string, msg: Record<string, unknown>): void {
  if (h.isHost && msg.k === "cmd" && typeof msg.id === "string" && msg.cmd && typeof msg.cmd === "object") {
    raceStrike(h, from, msg.id, msg.cmd as Command);
  } else if (from === h.hostPid && msg.k === "race" && typeof msg.by === "string" && h.race.has(msg.by)) {
    adoptRaceStroke(h, msg.by, String(msg.id), msg.state as State, msg.result as ResultRow | null,
      (msg.events ?? []) as GameEvent[], (msg.trace ?? []) as TracePoint[]);
  } else if (from === h.hostPid && msg.k === "rej" && msg.by === h.myPid && typeof msg.id === "string" && h.pending[msg.id]) {
    delete h.pending[msg.id];
    handleResult({ events: [], error: String(msg.error) });
  }
}

function raceStrike(h: Hosted, by: string, id: string, cmd: Command): void {
  const seat = h.race.get(by);
  if (!seat || stop || !h.course || !id.startsWith(h.room!.id + "-") || id.length > 100 || !h.participants.some((p) => p.id === by)) return;
  const commandKey = by + "/" + id;
  if (h.applied[commandKey]) return;
  const full: Command = { type: "strike", angle: cmd.angle, power: cmd.power, by };
  const out = Rules.step(seat.state, h.course, full);
  if (out.error) {
    if (by === h.myPid) handleResult({ events: [], error: out.error });
    else send(h, { k: "rej", by, id, error: out.error });
    return;
  }
  const row = out.state.terminal?.results[0];
  const result = row ? { ...row, holes: 1, elapsedMs: Math.round((frame().time - h.startedAt) * 1000 + out.trace.length * Rules.DT * 1000) } : null;
  const interval = Math.max(1, Math.ceil(out.trace.length / 36));
  const sample = out.trace.filter((_, i) => i % interval === 0 || i === out.trace.length - 1);
  const events = out.events.filter((e) => e.type === "strike" || e.type === "holed" || e.type === "capped" || e.type === "splash");
  if (!send(h, { k: "race", by, id, state: out.state, result, trace: sample, events })) {
    onStopped(h, "unavailable");
    return;
  }
  h.applied[commandKey] = true;
  adoptRaceStroke(h, by, id, out.state, result, out.events, out.trace);
}

function adoptRaceStroke(h: Hosted, by: string, id: string, state: State, result: ResultRow | null, events: GameEvent[], trace: TracePoint[]): void {
  const seat = h.race.get(by);
  if (!seat || !state?.players[0] || state.players[0].id !== by || state.tick <= seat.state.tick) return;
  seat.state = state;
  seat.result = result;
  seat.trace = trace;
  seat.since = frame().time;
  if (by === h.myPid && G.session) {
    delete h.pending[id];
    G.session.state = state;
    // Traces sent over the network are sampled. Restore their fixed-tick spacing before local playback.
    const points: TracePoint[] = [];
    for (let i = 0; i + 1 < trace.length; i++) {
      const a = trace[i]!, b = trace[i + 1]!;
      for (let t = a.t; t < b.t; t++) {
        const f = (t - a.t) / (b.t - a.t);
        const z = a.z === undefined ? undefined : a.z + ((b.z ?? a.z) - a.z) * f;
        points.push({ t, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z });
      }
    }
    if (trace.length) points.push(trace[trace.length - 1]!);
    handleResult({ events, error: null, trace: points });
  } else finishRaceIfReady();
}

function onData(h: Hosted, from: string, payload: Uint8Array): void {
  let msg: Record<string, unknown>;
  try { msg = JSON.parse(dec.decode(payload)) as Record<string, unknown>; } catch { return; }
  if (!msg || typeof msg !== "object") return;
  if (msg.k === "ready" && h.isHost && !h.started) {
    h.connected.add(from);
    maybeStart(h);
    return;
  }
  if (msg.k === "start") {
    if (h.isHost || h.started || from !== h.hostPid) return;
    if (!h.myPid) { toast(() => T("Could not confirm your seat — please rejoin")); leave(); return; }
    const players = Array.isArray(msg.players) ? msg.players.map(String) : [];
    if (players.length < 2 || players.length > 4 || new Set(players).size !== players.length || !players.includes(h.myPid) || !players.includes(from)) return;
    if (!msg.course || typeof msg.course !== "object") return;
    h.course = msg.course as Course;
    h.players = players;
    begin(h);
    return;
  }
  if (h.kind !== "daily" && h.started) { raceData(h, from, msg); return; }
  if (msg.k === "cmd" && h.isHost) { hostCommand(h, from, msg); return; }
  if (from !== h.hostPid) return; // results and rejections come only from the host
  if (msg.k === "res") { adoptResult(h, msg); return; }
  if (msg.k === "rej") {
    const id = String(msg.id);
    if (!h.pending[id]) return;
    delete h.pending[id];
    audio.event({ type: "invalid", reason: String(msg.error) });
    announce(T("Rejected: {reason}", { reason: audio.reasonText(String(msg.error)) }), true);
    G.machine = "active";
  }
}

/** Host-side authoritative apply: membership, turn, legality; idempotent by command id. */
function hostApply(h: Hosted, cmd: Command): { error?: string; duplicate?: boolean; state?: State; events?: GameEvent[]; trace?: TracePoint[] } {
  const sess = G.session;
  if (!cmd || typeof cmd !== "object") return { error: "malformed-command" };
  if (cmd.id && h.applied[cmd.id]) return { duplicate: true };
  if (!sess || sess.state.terminal) return { error: "session-expired" };
  const err = Rules.invalidReason(sess.state, cmd);
  if (err) return { error: err };
  const res = Rules.step(sess.state, sess.holes[sess.holeIndex]!, cmd);
  if (res.error) return { error: res.error };
  if (cmd.id) h.applied[cmd.id] = true;
  return { state: res.state, events: res.events, trace: res.trace };
}
function hostCommand(h: Hosted, from: string, msg: Record<string, unknown>): void {
  if (!G.session || !msg.cmd || typeof msg.cmd !== "object") return;
  // the seat is the sender's participant id, never one named in the payload
  const cmd = { ...(msg.cmd as Command), by: from };
  const out = hostApply(h, cmd);
  if (out.duplicate) { send(h, { k: "res", id: msg.id, by: from, state: G.session.state, events: [], trace: [] }); return; }
  if (out.error) { send(h, { k: "rej", id: msg.id, by: from, error: out.error }); return; }
  broadcast(h, String(msg.id), from, out);
  G.machine = "resolving";
  G.session.state = out.state!;
  handleResult({ events: out.events!, error: null, trace: out.trace! });
}
function broadcast(h: Hosted, id: string, by: string, out: { state?: State; events?: GameEvent[]; trace?: TracePoint[] }): void {
  if (send(h, { k: "res", id, by, state: out.state, events: out.events, trace: out.trace })) return;
  // over the frame cap: drop the roll trace; guests settle at once
  send(h, { k: "res", id, by, state: out.state, events: out.events, trace: null, lite: true });
}
function adoptResult(h: Hosted, msg: Record<string, unknown>): void {
  const sess = G.session;
  if (!sess) return;
  const id = String(msg.id);
  if (h.pending[id]) delete h.pending[id];
  else if (G.machine === "resolving") return; // never swap state out from under a roll in flight
  G.machine = "resolving";
  sess.state = msg.state as State;
  handleResult({ events: (msg.events as GameEvent[]) ?? [], error: null, trace: msg.lite ? [] : ((msg.trace as TracePoint[]) ?? []) });
}

/** The local player's stroke at a hosted table. */
export function submit(cmd: Command): void {
  const h = H;
  if (!h || !h.room) return;
  const full: Command = { ...cmd, id: h.room.id + "-" + (++h.cmdSeq) };
  if (h.isHost) {
    if (h.kind !== "daily") { raceStrike(h, h.myPid!, full.id!, full); return; }
    const out = hostApply(h, full);
    if (out.error) {
      audio.event({ type: "invalid", reason: out.error });
      announce(T("Rejected: {reason}", { reason: audio.reasonText(out.error) }), true);
      G.machine = "active";
      return;
    }
    broadcast(h, full.id!, full.by!, out);
    G.session!.state = out.state!;
    handleResult({ events: out.events!, error: null, trace: out.trace! });
    return;
  }
  h.pending[full.id!] = full;
  if (!send(h, { k: "cmd", id: full.id, cmd: full })) {
    delete h.pending[full.id!];
    toast(() => T("Connection issue — move not sent"));
    G.machine = "active";
  }
}

function onStopped(h: Hosted, reason: string): void {
  stop = reason === "terms-required" ? "terms" : reason === "signed-out" || reason === "forbidden" ? "expired" : "unavailable";
  for (const k of Object.keys(h.pending)) delete h.pending[k];
  if (!h.started) { h.status = T("The room connection was lost.") + (stop !== "unavailable" ? " " + stopText(stop) : ""); h.failed = true; return; }
  if (G.session && !G.session.state.terminal) {
    toast(() => T("Connection to the match was lost"));
    if (G.machine === "resolving") G.machine = "active";
  }
}

/** Leaves the table (the round, the lobby). */
export function leave(): void {
  const h = H;
  H = null;
  if (stop === "unavailable") stop = null;
  if (!h) return;
  try { h.socket?.close(); } catch { /* closed */ }
  if (h.room) void rooms.leave(h.room.id).catch(() => undefined);
}
export function leaveLobby(): void { leave(); showTitle(); }
/** The lobby's fallback: practice against the AI. */
export function practiceInstead(): void {
  leave();
  startRound("practice", [Content.AUTHORED[0]!], { players: ["you", "ai"] });
}
export function update(): void {
  const h = H;
  if (!h || !racing()) return;
  for (const [id, seat] of h.race) {
    if (id === h.myPid) continue;
    const player = seat.state.players[0]!;
    const trace = seat.trace;
    const t = (frame().time - seat.since) / Rules.DT + (trace[0]?.t ?? 0);
    const i = trace.findIndex((point) => point.t > t);
    if (i <= 0) { render.placePeer(id, h.players.indexOf(id) + 1, player.ball.x, player.ball.y, !player.holed); continue; }
    const a = trace[i - 1]!, b = trace[i]!;
    const mix = (t - a.t) / (b.t - a.t);
    const z = a.z === undefined ? undefined : a.z + ((b.z ?? a.z) - a.z) * mix;
    render.placePeer(id, h.players.indexOf(id) + 1, a.x + (b.x - a.x) * mix, a.y + (b.y - a.y) * mix, true, z);
  }
}
