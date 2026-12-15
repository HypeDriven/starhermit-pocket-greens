import { localizedStyle as __l10nStyle } from "./l10n/font.ts";
// localization-runtime:attached
import { openLocalizedOptions as __l10nOptions } from "./l10n/menu.ts";
// The browser build's DOM shell (index.html + ui.js) as starhermit:ui, built
// every frame over the course view: the title card over a live garden hole
// (menu with its subtitles, progress, the account line, sign-in / invite,
// Hosted Play when signed in), the mode setup card (Journey stage select,
// Daily, Practice holes with the optional AI, Challenges), the hosted lobby,
// and the game screen — the status bar (objective, hole, par, strokes,
// total, cloud-save status, Pause), the Progress and Status rails over the
// course, the stroke tray (power slider, Strike, Undo, Hint), sound
// captions and the toast — with the Pause, Settings, Help and Results
// cards. The old media queries are layouts picked by the window's logical
// size: phone (≤ 700 px wide: the rails at the top, each under half the
// width and at most 38 % of the course's height, scrolling; the tray
// wrapping across the bottom) and short landscape (≤ 500 px tall: a
// slimmer status bar, rails up to 60 %). The course view takes the
// pull-back drag; the rails and tray take the pointer above it.
// The browser build's DOM shell (index.html + ui.js) as starhermit:ui, built
// every frame over the course view: the title card over a live garden hole
// (menu with its subtitles, progress, the account line, sign-in / invite,
// Hosted Play when signed in), the mode setup card (Journey stage select,
// Daily, Practice holes with the optional AI, Challenges), the hosted lobby,
// and the game screen — the status bar (objective, hole, par, strokes,
// total, cloud-save status, Pause), the Progress and Status rails over the
// course, the stroke tray (power slider, Strike, Undo, Hint), sound
// captions and the toast — with the Pause, Settings, Help and Results
// cards. The old media queries are layouts picked by the window's logical
// size: phone (≤ 700 px wide: the rails at the top, each under half the
// width and at most 38 % of the course's height, scrolling; the tray
// wrapping across the bottom) and short landscape (≤ 500 px tall: a
// slimmer status bar, rails up to 60 %). The course view takes the
// pull-back drag; the rails and tray take the pointer above it.
import { clipboard, frame, quit } from "starhermit:engine";
import { bindings, primaryPointer } from "starhermit:input";
import * as draw from "starhermit:draw";
import * as ui from "starhermit:ui";
import { requestSignIn } from "starhermit:platform";
import * as audio from "./audio.ts";
import { Content, ProgressDoc } from "./classic.ts";
import { S, T } from "./i18n.ts";
import {
  G, app, canAim, canUndo, closeOverlay, coursePointer, currentCourse, doHint, doUndo, isOpponent, keeps, leave, localPlayerId, loftUnlocked,
  modeLabel, nextAction, objectiveText, openEditor, openOverlay, openSetup, pause, playerLabel, previewCustom, replaying, restartHole, resultsNext,
  resultsRetry, resume, setPower, settings, settingsChanged, setup, setupBack, setupStart, startLearnNext, startRound, strike, toast, topOverlay, utcNowMs,
} from "./main.ts";
import * as platform from "./platform.ts";
import * as render from "./render.ts";
import * as rooms from "./rooms.ts";
import { COLORS, COLORS_HC } from "./style.ts";

// ------------------------------------------------------------------ layout
interface Layout { lw: number; lh: number; sc: number; ox: number; oy: number; phone: boolean; shortLand: boolean; mid: boolean }
function layoutNow(): Layout {
  const v = ui.viewport!();
  const sc = v.scale, lw = Math.max(1, v.width), lh = Math.max(1, v.height);
  return { lw, lh, sc, ox: v.x * sc, oy: v.y * sc, phone: lw <= 700, shortLand: lw > lh && lh <= 500, mid: lw <= 1023 };
}
const colors = (): typeof COLORS => (ui.preferences().highContrast ? COLORS_HC : COLORS);
const lastHeight = new Map<string, number>();
const remember = (key: string, r: { height: number }, sc: number): void => { lastHeight.set(key, r.height / sc); };
function textWidth(text: string, style: string | readonly string[], kind?: "button"): number {
  return ui.measureText(text, { ...(kind ? { kind } : {}), style: typeof style === "string" ? [style] : [...style] }).width / ui.preferences().scale;
}
/** Text up to `width` wide: one label when it fits, else a wrapped paragraph. */
function para(text: string, width: number, cls: string | readonly string[] = "body", id?: string): void {
  if (!text) return;
  const styles = typeof cls === "string" ? [cls] : [...cls];
  let u = ui.style(...__l10nStyle(styles));
  if (id) u = u.id(id);
  if (textWidth(text, styles) <= width) u.label(text);
  else u.paragraph(text, width);
}
interface Btn { id: string; text: string; style?: string[]; disabled?: boolean; selected?: boolean; act: () => void; sub?: string; silent?: boolean }
function buttonWidth(b: Btn): number {
  const style = b.style ?? ["btn"];
  if (b.sub) return Math.max(textWidth(b.text, faceStyle(style)), textWidth(b.sub, "btn-sub")) + 40;
  return textWidth(b.text, style, "button") + 4;
}
function faceStyle(style: readonly string[]): string[] { return [style.includes("btn-primary") ? "btn-label-primary" : "btn-label"]; }
/** A button `width` wide (null: its text's); a label too long for it wraps; `sub` adds the old <small> line. */
function button(b: Btn, width: number | null = null): boolean {
  const style = b.style ?? ["btn"];
  const opts: ui.ButtonOptions = {};
  if (b.disabled) opts.disabled = true;
  if (b.selected !== undefined) opts.selected = b.selected;
  const s: ui.Style = width != null ? { width } : {};
  const inner = (width ?? buttonWidth(b)) - 36;
  if (b.sub) {
    const primary = style.includes("btn-primary");
    opts.content = () => {
      ui.column(`${b.id}-face`, () => {
        para(b.text, inner, faceStyle(style));
        para(b.sub!, inner, primary ? "btn-sub-primary" : "btn-sub");
      }, { spacing: 0, width: inner });
    };
  } else if (width != null && buttonWidth(b) > width) {
    opts.content = () => { ui.style(...__l10nStyle(faceStyle(style)), __l10nStyle({ text: { align: "center" } })).paragraph(b.text, inner); };
  }
  if (ui.style(...__l10nStyle(style), __l10nStyle(s)).id(b.id).button(b.sub ? `${b.text}. ${b.sub}` : b.text, opts)) {
    if (!b.silent) audio.event({ type: "ui" });
    b.act();
    return true;
  }
  return false;
}
/** Buttons at their own widths in rows wrapping at `width` (CSS flex-wrap). */
function flow(label: string, list: Btn[], width: number, gap = 8): void {
  ui.row(label, () => {
    for (const b of list) button(b, buttonWidth(b) > width ? width : null);
  }, { wrap: true, width, gap, align: "center" });
}
const keysFor = (action: string): string => {
  const named: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Escape: "Esc" };
  return bindings(action).filter((b) => b.device === "keyboard").map((b) => named[b.code ?? ""] ?? b.label).join(" / ") || "—";
};
const padFor = (action: string): string => bindings(action).filter((b) => b.device === "gamepad").map((b) => b.label)[0] ?? "—";

// ------------------------------------------------------------------ the frame
function firstFocus(): string | null {
  const top = topOverlay();
  if (top === "pause") return "p-resume";
  if (top === "results") return nextAction().label ? "r-next" : "r-retry";
  if (top === "settings") return "set-captions";
  if (top === "help") return "help-close";
  if (app.screen === "title") return "m-play";
  if (app.screen === "setup") return "setup-start";
  if (app.screen === "lobby") return "lobby-back";
  if (app.screen === "editor") return "editor-play";
  return null;
}
function drawScreensImmediate(): void {
  const L = layoutNow();
  if (app.focusNext && frame().frame - app.openedFrame >= 2) {
    const first = firstFocus();
    if (first && primaryPointer() !== "coarse") ui.setFocus(first);
    app.focusNext = false;
  }
  const f = frame();
  if (app.screen === "game" && G.session) gameScreen(L);
  else {
    render.setView({ x: 0, y: 0, w: f.width, h: f.height }, f.width, f.height);
    if (app.screen === "setup") setupScreen(L);
    else if (app.screen === "lobby") lobbyScreen(L);
    else if (app.screen === "editor") editorScreen(L);
    else titleScreen(L);
  }
  const top = topOverlay();
  if (top === "pause") pauseCard(L);
  else if (top === "settings") settingsCard(L);
  else if (top === "help") helpCard(L);
  else if (top === "results") resultsCard(L);
  captions(L);
}

// ------------------------------------------------------------------ cards on a dimmed screen
/** A screen: a card up to `maxW` wide centred on the dim, its body scrolling when taller than the window; `footer` stays below. */
function screenCard(key: string, L: Layout, dim: string, maxW: number, body: (w: number) => void, footer?: (w: number) => void): void {
  const padOut = L.phone || L.shortLand ? 12 : 16;
  const cw = Math.max(220, Math.min(maxW, L.lw - padOut * 2));
  const padIn = L.phone ? 16 : 24;
  const inner = cw - padIn * 2;
  const fH = footer ? (lastHeight.get(`${key}:f`) ?? 50) + 12 : 0;
  const room = Math.max(80, L.lh - padOut * 2 - padIn * 2 - fH);
  const bh = lastHeight.get(`${key}:b`) ?? 0;
  ui.place(`scr-${key}`, { anchor: "top-start", x: 0, y: 0 }, () => {
    ui.column(`${key}-card`, () => {
      const inside = (w: number): void => { remember(`${key}:b`, ui.column(`${key}-body`, () => body(w), { width: w, spacing: 10 }), L.sc); };
      if (bh > room + 1) ui.scrollArea(`${key}-scroll`, { width: inner, height: room }, () => inside(inner - 14), { padding: { end: 12 } });
      else inside(inner);
      if (footer) remember(`${key}:f`, ui.column(`${key}-foot`, () => footer(inner), { width: inner, spacing: 8 }), L.sc);
    }, { style: "card", width: cw, spacing: 12 });
  }, { style: dim, width: L.lw, height: L.lh, align: "center", justify: "center", padding: padOut });
}

// ------------------------------------------------------------------ title
let roomCode = "";
function titleScreen(L: Layout): void {
  const p = platform.progress();
  screenCard("title", L, "screen-title", 544, (w) => {
    ui.style(__l10nStyle("h1")).id("title-h").heading("Pocket Greens");
    para(T("A whimsical garden of miniature courses. Aim, set power, and hole out in the fewest strokes."), w, "body", "tagline");
    const items: Btn[] = [
      { id: "m-play", text: T("Play — continue Journey"), sub: T("Reach the green in two actions"), style: ["btn", "btn-primary", "btn-menu"], act: () => openSetup("journey") },
      { id: "m-learn", text: T("Learn"), sub: T("Interactive lessons, one rule at a time"), style: ["btn", "btn-menu"], act: startLearnNext },
      { id: "m-journey", text: T("Journey"), sub: T("44 authored and seeded stages"), style: ["btn", "btn-menu"], act: () => openSetup("journey") },
      { id: "m-daily", text: T("Daily Challenge"), sub: T("One shared course per UTC day"), style: ["btn", "btn-menu"], act: () => openSetup("daily") },
      { id: "m-practice", text: T("Practice"), sub: T("Any hole, undo allowed, unranked"), style: ["btn", "btn-menu"], act: () => openSetup("practice") },
      { id: "m-challenge", text: T("Challenges"), sub: T("Constrained goals for mastery"), style: ["btn", "btn-menu"], act: () => openSetup("challenge") },
      { id: "m-garden-round", text: T("18-hole round"), style: ["btn", "btn-menu"], act: () => openSetup("garden-round") },
      { id: "m-editor", text: T("Course editor"), style: ["btn", "btn-menu"], act: openEditor },
      { id: "m-settings", text: T("Settings"), style: ["btn", "btn-menu"], act: () => openOverlay("settings") },
    ];
    if (rooms.available()) items.push(
      { id: "m-hosted", text: T("Hosted Play"), style: ["btn", "btn-menu"], act: () => rooms.openLobby() },
      { id: "m-private", text: T("Private course room"), style: ["btn", "btn-menu"], act: () => rooms.openLobby("private") },
      { id: "m-quick", text: T("Quick 1v1"), style: ["btn", "btn-menu"], act: () => rooms.openLobby("quick") },
    );
    if (w >= 420) {
      const cw = (w - 8) / 2;
      for (let i = 0; i < items.length; i += 2) ui.row(`menu-${i}`, () => { for (const b of items.slice(i, i + 2)) button(b, cw); }, { spacing: 8 });
    } else ui.column("menu", () => { for (const b of items) button(b, w); }, { spacing: 8, width: w });
    const done = Object.keys(p.journey.stars).length;
    para(T("Journey: {done}/{total} stages • Holes completed: {holes}", { done, total: Content.JOURNEY.length, holes: p.mastery.holesCompleted }) +
      (p.mastery.bestDaily ? " • " + T("Best daily: {n}", { n: p.mastery.bestDaily }) : ""), w, "body", "title-progress");
    if (platform.signedIn()) para(T("Playing as {name} — progress syncs to your account", { name: platform.displayName() || "…" }), w, "muted", "title-account");
    const acct: Btn[] = [];
    if (rooms.available()) {
      roomCode = ui.textField("join-code", roomCode, { maxChars: 24, width: Math.min(w, 220), placeholder: T("Room code") });
      acct.push({ id: "m-join-room", text: T("Join private room"), disabled: !roomCode.trim(), act: () => rooms.openLobby("private", roomCode.trim()) });
    }
    if (!platform.signedIn()) acct.push({ id: "m-signin", text: S("signIn"), act: () => { void requestSignIn().catch(() => undefined); } });
    const link = platform.inviteLink();
    if (link) {
      acct.push({
        id: "m-invite", text: S("invite"),
        act: () => {
          try { clipboard.writeText(link); toast(() => S("inviteCopied")); }
          catch { toast(() => S("inviteLink", { link })); }
        },
      });
    }
    if (acct.length) flow("account", acct, w);
  }, (w) => {
    button({ id: "m-quit", text: T("Back to StarHermit"), act: quit }, Math.min(w, 220));
  });
}

const editorTiles = ["b", "s", "w", "k", "."] as const;
type EditorTile = typeof editorTiles[number];
let editorTile: EditorTile = "b";
let shareCode = "";
// i18n: Bank | Sand | Water | Keeper | Empty
const tileLabels: Record<EditorTile, string> = { b: "Bank", s: "Sand", w: "Water", k: "Keeper", ".": "Empty" };
const CODE_PREFIX = "PG1-";
function editorScreen(L: Layout): void {
  const layout = settings.courseDraft || Content.EMPTY_LAYOUT;
  const update = (next: string): void => {
    const course = Content.customCourse(next);
    if (!course) { toast(() => T("Invalid course code")); return; }
    platform.setSetting("courseDraft", next);
    previewCustom(course);
  };
  screenCard("editor", L, "screen", 650, (w) => {
    ui.style(__l10nStyle("h2")).id("editor-h").heading(T("Course editor"));
    para(T("Pick a piece and place it on the grid. The tee is on the left and the cup is on the right."), w);
    const pick = ui.id("editor-piece").select(T("Course piece"), editorTiles.indexOf(editorTile), editorTiles.map((tile) => T(tileLabels[tile])));
    editorTile = editorTiles[pick] ?? editorTile;
    for (let row = 0; row < 4; row++) {
      ui.row(`editor-row-${row}`, () => {
        for (let col = 0; col < 5; col++) {
          const i = row * 5 + col;
          const current = layout[i] as EditorTile;
          const tile = T(tileLabels[current]);
          button({ id: `editor-tile-${i}`, text: tile, act: () => update(layout.slice(0, i) + editorTile + layout.slice(i + 1)), selected: current === editorTile }, (w - 16) / 5);
        }
      }, { spacing: 4, width: w });
    }
    shareCode = ui.textField("editor-code", shareCode, { placeholder: T("Course code"), maxChars: 28, width: Math.min(w, 300) });
    flow("editor-sharing", [
      { id: "editor-load", text: T("Load course"), disabled: !shareCode.trim(), act: () => {
        const code = shareCode.trim();
        if (code.startsWith(CODE_PREFIX)) update(code.slice(CODE_PREFIX.length));
        else toast(() => T("Invalid course code"));
      } },
      { id: "editor-copy", text: T("Copy course code"), act: () => {
        shareCode = CODE_PREFIX + layout;
        try { clipboard.writeText(shareCode); } catch { ui.setFocus("editor-code"); }
      } },
    ], w);
  }, (w) => flow("editor-actions", [
    { id: "editor-play", text: T("Play course"), style: ["btn", "btn-primary"], act: () => startRound("custom", [Content.customCourse(layout)!]) },
    { id: "editor-back", text: T("Back"), act: setupBack },
  ], w));
}

// ------------------------------------------------------------------ setup
function courseName(c: typeof Content.PRACTICE[number]): string {
  if (c.wind) return T("Crosswind");
  if (c.terrain) return T("Frost Terrace");
  if (c.hoop) return T("Hoop Green");
  if (c.lucky) return T("Clover Green");
  return c.id;
}
function bullet(text: string, w: number, id: string, cls = "body"): void {
  ui.row(`${id}-li`, () => { ui.style(__l10nStyle("body")).label("•"); para(text, w - 22, cls, id); }, { spacing: 8, align: "start" });
}
function setupScreen(L: Layout): void {
  const p = platform.progress();
  const mode = setup.mode;
  const titles = { journey: T("Journey"), daily: T("Daily Challenge"), practice: T("Practice"), challenge: T("Challenges"), "garden-round": T("18-hole round") };
  screenCard("setup", L, "screen", 544, (w) => {
    ui.style(__l10nStyle("h2")).id("setup-h").heading(titles[mode]);
    let desc = "", duration = "", players = "1", assists = "", extra = "";
    if (mode === "journey") {
      desc = T("44 stages that introduce one concept at a time, then combine them. Mastery stages every chapter.");
      duration = T("~2 minutes per stage"); assists = T("Hints available");
      extra = T("Unlocked: {n} / {total}", { n: p.journey.unlocked, total: Content.JOURNEY.length });
    } else if (mode === "daily") {
      desc = T("One shared seed and ruleset per UTC day. Everyone plays the same green.");
      duration = T("~2 minutes");
      assists = platform.signedIn() ? T("No undo • best recorded to your account") : T("No undo");
      extra = T("Seed: {seed} (local clock)", { seed: Content.dailySeed(utcNowMs()) }) + (platform.signedIn() ? " • " + T("Platform boards are read-only") : "");
    } else if (mode === "practice") {
      desc = T("Any hole, restart and undo freely, deterministic AI opponent optional. Never affects rating.");
      duration = T("As long as you like"); players = T("1 (AI optional)"); assists = T("Undo + hints");
    } else if (mode === "garden-round") {
      desc = T("Play eighteen consecutive holes for one score against par.");
      duration = T("~2 minutes per stage"); assists = T("Hints available");
      extra = T("par {par}", { par: Content.GARDEN_ROUND.reduce((sum, hole) => sum + hole.par, 0) });
    } else {
      desc = T("Constrained goals: move limits, speed targets, restricted power.");
      duration = T("~1 minute each"); assists = T("None");
    }
    para(desc, w, "body", "setup-desc");
    ui.column("setup-facts", () => {
      bullet(T("Duration: {v}", { v: duration }), w, "fact-duration");
      bullet(T("Players: {v}", { v: players }), w, "fact-players");
      bullet(T("Assists: {v}", { v: assists }), w, "fact-assists");
      bullet(T("Unranked — does not affect rating"), w, "fact-ranked");
      if (extra) bullet(extra, w, "fact-extra");
    }, { spacing: 4, width: w });
    if (mode === "journey") {
      const unlocked = p.journey.unlocked;
      const options = Content.JOURNEY.map((c, i) => {
        const locked = i >= unlocked;
        const best = p.journey.stars[c.id];
        return { text: `${i + 1}. ${T("par {par}", { par: c.par })}${best ? " ★" + best : ""}${locked ? " — " + T("locked") : ""}`, disabled: locked };
      });
      ui.row("stage-row", () => {
        ui.style(__l10nStyle("body")).label(T("Stage"));
        ui.spacer();
        const next = ui.id("setup-stage").select(T("Stages"), setup.index, options);
        if (next !== setup.index && !options[next]!.disabled) { setup.index = next; toast(() => T("Stage {n} selected", { n: next + 1 })); }
      }, { style: "setting-row", width: w, align: "center", spacing: 10 });
    } else if (mode === "practice") {
      const ai = ui.id("setup-ai").checkbox(T("AI opponent"), setup.ai);
      if (ai !== setup.ai) { setup.ai = ai; audio.event({ type: "ui" }); }
      const all = ui.id("setup-all-holes").checkbox(T("Include seeded Journey holes"), setup.allHoles);
      if (all !== setup.allHoles) { setup.allHoles = all; if (!all && setup.index >= Content.PRACTICE.length) setup.index = 0; }
      if (p.journey.stars[Content.ALL_PRACTICE[setup.index]!.id]) setup.hard = ui.id("setup-hard").checkbox(T("Hard layout"), setup.hard);
      grid("practice-holes", (setup.allHoles ? Content.ALL_PRACTICE : Content.PRACTICE).map((c, i) => ({
        id: `hole-${c.id}`, text: `${courseName(c)} ${T("par {par}", { par: c.par })}`, style: ["btn-grid"], selected: setup.index === i, act: () => { setup.index = i; },
      })), w, 136);
    } else if (mode === "challenge") {
      grid("challenges", Content.CHALLENGES.map((ch, i) => ({
        id: `ch-${ch.id}`, text: T(ch.name), sub: T(ch.desc), style: ["btn-grid"], selected: setup.index === i, act: () => { setup.index = i; },
      })), w, 200);
    }
  }, (w) => {
    flow("setup-actions", [
      { id: "setup-start", text: T("Start"), style: ["btn", "btn-primary"], act: setupStart },
      { id: "setup-back", text: T("Back"), act: setupBack },
    ], w);
  });
}
/** CSS grid auto-fill minmax(min, 1fr): equal columns, buttons stretched. */
function grid(label: string, list: Btn[], w: number, min: number): void {
  const cols = Math.max(1, Math.floor((w + 8) / (min + 8)));
  const cw = (w - 8 * (cols - 1)) / cols;
  ui.column(label, () => {
    for (let i = 0; i < list.length; i += cols) {
      ui.row(`${label}-${i}`, () => { for (const b of list.slice(i, i + cols)) button(b, cw); }, { spacing: 8, align: "stretch" });
    }
  }, { spacing: 8, width: w });
}

// ------------------------------------------------------------------ hosted lobby
function lobbyScreen(L: Layout): void {
  const h = rooms.state();
  screenCard("lobby", L, "screen", 544, (w) => {
    ui.style(__l10nStyle("h2")).id("lobby-h").heading(h?.kind === "private" ? T("Private course room") : h?.kind === "quick" ? T("Quick 1v1") : T("Hosted Match"));
    if (!h) return;
    if (h.room) para(T("Room {id}", { id: h.room.id }), w, "muted", "lobby-room");
    if (h.kind === "private" && h.room?.joinCode) {
      const code = h.room.joinCode;
      para(T("Room code: {code}", { code }), w, "bold", "lobby-code");
      button({ id: "lobby-copy", text: T("Copy room code"), act: () => clipboard.writeText(code) });
    }
    if (h.kind === "private" && h.isHost && !h.started) {
      const choices = rooms.courseChoices.map((c) => `${courseName(c)} · ${T("par {par}", { par: c.par })}`);
      const index = ui.id("room-course").select(T("Course"), h.selection, choices);
      if (index !== h.selection) rooms.pickCourse(index);
    }
    for (const pp of h.participants) bullet(pp.displayName + (pp.id === h.myPid ? " " + T("(you)") : ""), w, `lobby-p-${pp.id}`);
    para(h.status, w, "body", "lobby-status");
    const list: Btn[] = [];
    if (h.kind !== "quick" && h.isHost && h.participants.length >= 2 && !h.started) list.push({ id: "lobby-start", text: T("Start match"), style: ["btn", "btn-primary"], act: rooms.hostStart, disabled: !rooms.readyToStart() });
    list.push({ id: "lobby-practice", text: T("Practice vs AI"), style: h.failed ? ["btn", "btn-primary"] : ["btn"], act: rooms.practiceInstead });
    flow("lobby-actions", list, w);
  }, (w) => { button({ id: "lobby-back", text: T("Leave lobby"), act: rooms.leaveLobby }, Math.min(w, 220)); });
}

// ------------------------------------------------------------------ the game screen
let courseWasDown = false;
// i18n: Cloud save: synced | Cloud save: saving… | Cloud save: offline — will retry | Cloud save: error — will retry
function syncLabel(): string {
  if (!platform.signedIn()) return "";
  const s = platform.syncState();
  return T(({ synced: "Cloud save: synced", saving: "Cloud save: saving…", offline: "Cloud save: offline — will retry", error: "Cloud save: error — will retry" } as const)[s]);
}
function gameScreen(L: Layout): void {
  const sess = G.session!;
  const st = sess.state;
  const course = currentCourse();
  const me = st.players[st.currentPlayer]!;
  const mine = st.players.find((x) => x.id === localPlayerId()) ?? me;
  const tot = sess.totals[mine.id] ?? { strokes: 0, penalties: 0, holes: 0, bonus: 0 };
  const f = frame();
  const c = colors();
  const topH = lastHeight.get("statusbar") ?? 44;
  const pf = { x: 0, y: topH, w: L.lw, h: Math.max(40, L.lh - topH) };
  const view = { x: L.ox + pf.x * L.sc, y: L.oy + pf.y * L.sc, w: pf.w * L.sc, h: pf.h * L.sc };
  render.setView(view, f.width, f.height);
  // the page colour in the safe-area strips around the window's content
  if (L.ox || L.oy || f.safeArea.right || f.safeArea.bottom) {
    ui.place("safe-bg", { anchor: "top-start", x: 0, y: 0 }, () => {
      ui.widget("", { role: "none", size: { width: 0, height: 0 }, draw: () => {
        draw.rect(0, 0, f.width, view.y, c.bg);
        draw.rect(0, view.y + view.h, f.width, f.height - view.y - view.h, c.bg);
      } });
    }, { width: 0, height: 0 });
  }

  // ---- the course: the pull-back drag (built first: rails and tray above it take the pointer)
  const courseLabel = T("Miniature golf course view");
  keeps.course = courseLabel;
  ui.place("course-host", { anchor: "top-start", x: pf.x, y: pf.y }, () => {
    const res = ui.widget(courseLabel, { role: "region", size: { width: pf.w, height: pf.h }, description: objectiveText() });
    const p = res.pointer;
    const down = !!p && (p.buttons & 1) !== 0;
    const fresh = down && !courseWasDown && !!p && p.inside && !topOverlay();
    courseWasDown = down;
    if (p) coursePointer(p.x / L.sc, p.y / L.sc, down, fresh, pf.w, pf.h);
    else coursePointer(0, 0, false, false, pf.w, pf.h);
  });

  // ---- status bar
  const stats: [string, string][] = [
    [T("Hole"), `${sess.holeIndex + 1}/${sess.holes.length}`], [T("Par"), String(course.par)],
    [T("Strokes"), `${me.strokes}${me.penalties ? ` (+${me.penalties})` : ""}`], [T("Total"), String(tot.strokes + tot.penalties - (tot.bonus ?? 0))],
  ];
  const statItem = ([k, v]: [string, string], i: number): void => {
    ui.row(`stat-${i}`, () => { ui.style(__l10nStyle("stat")).label(k); ui.style(__l10nStyle("stat-b")).id(`stat-v-${i}`).label(v); }, { spacing: 4, align: "center" });
  };
  const pauseBtn = (): void => { button({ id: "btn-pause", text: T("⏸ Pause"), disabled: !G.session || G.machine === "results", act: pause }); };
  const sync = syncLabel();
  const objective = objectiveText();
  const sbR = ui.place("statusbar", { anchor: "top-start", x: 0, y: 0 }, () => {
    const one = textWidth(objective, "objective") + stats.reduce((a, s) => a + textWidth(s[0] + " " + s[1], "stat-b") + 20, 0) + (sync ? textWidth(sync, "stat") + 16 : 0) + 140;
    if (one <= L.lw - 24) {
      ui.row("sb-1", () => {
        ui.style(__l10nStyle("objective")).id("objective").label(objective);
        stats.forEach(statItem);
        if (sync) ui.style(__l10nStyle("stat")).id("sync").label(sync);
        ui.spacer();
        pauseBtn();
      }, { spacing: 16, align: "center", width: L.lw - 24 });
    } else {
      ui.row("sb-1", () => {
        para(objective, Math.max(80, L.lw - 24 - textWidth(stats[0]![0] + " " + stats[0]![1], "stat-b") - textWidth(stats[1]![0] + " " + stats[1]![1], "stat-b") - 40), "objective", "objective");
        statItem(stats[0]!, 0); statItem(stats[1]!, 1);
      }, { spacing: 12, align: "center", width: L.lw - 24 });
      ui.row("sb-2", () => {
        statItem(stats[2]!, 2); statItem(stats[3]!, 3);
        if (sync && L.lw > 420) ui.style(__l10nStyle("stat")).id("sync").label(sync);
        ui.spacer();
        pauseBtn();
      }, { spacing: 12, align: "center", width: L.lw - 24 });
    }
  }, { style: "statusbar", width: L.lw, spacing: 4, padding: { top: L.shortLand ? 4 : 6, bottom: L.shortLand ? 4 : 6, start: 12, end: 12 } });
  remember("statusbar", sbR, L.sc);

  // ---- rails
  const railW = L.phone ? Math.floor(L.lw / 2 - 10) : L.mid ? 208 : 272;
  const railMaxH = pf.h * (L.phone ? 0.38 : L.shortLand ? 0.6 : 0.8);
  const gap = L.phone ? 6 : 8;
  const myTurn = st.phase === "aim" && !isOpponent(me.id);
  rail("rail-left", L, { x: gap, y: pf.y + gap }, railW, railMaxH, "start", (w) => {
    ui.style(__l10nStyle("rail-h2")).label(T("Progress").toUpperCase());
    para(modeLabel(), w, "body", "rail-mode");
    if (course.wind) para(T("Wind ↑ toward the far bank"), w, "bold", "rail-wind");
    if (course.terrain) para(T("Blue ice and slides keep speed. Climb the ramp or use the purple spring."), w, "body", "rail-terrain");
    if (course.hoop) para(T("Use the purple spring to send the ball through the gold hoop."), w, "body", "rail-hoop");
    if (course.hiddenBall) para(platform.progress().achievements["hidden:" + course.id] ? T("Hidden ball found") : T("Search the far corner for a hidden ball"), w, "body", "rail-collectible");
    if (course.pickups) para(T("Roll through a colored pickup to change your ball for this hole."), w, "body", "rail-pickups");
    para(T("Seed: {seed}", { seed: sess.seed }), w, "body", "rail-seed");
    for (const id of Object.keys(sess.totals)) {
      const tt = sess.totals[id]!;
      para(T("{player}: <b>{n}</b> over {holes} hole(s)", { player: playerLabel(id), n: tt.strokes + tt.penalties, holes: tt.holes }), w, "body", `rail-total-${id}`);
    }
  });
  rail("rail-right", L, { x: L.lw - gap - railW, y: pf.y + gap }, railW, railMaxH, "end", (w) => {
    ui.style(__l10nStyle("rail-h2")).label(T("Status").toUpperCase());
    para(myTurn && !replaying() ? T("Drag back from the ball or use arrow keys. Power {n}%.", { n: Math.round(G.aim.power) })
      : isOpponent(me.id) ? T("Opponent turn") : T("Resolving…"), w, "body", "rail-status");
    const stop = rooms.stopReason();
    if (G.mode === "hosted" && stop) {
      ui.column("online-notice", () => para(rooms.stopText(stop), w - 22, "body", "online-notice-text"), { style: "online-notice", width: w });
    }
    if (G.mode === "practice" && course.lucky && !mine.luckyUsed && canAim()) {
      G.shot.lucky = ui.id("lucky-shot").checkbox(T("Lucky shot"), G.shot.lucky);
      if (G.shot.lucky) para(T("Hole out for a one-stroke bonus. A miss adds one penalty stroke."), w, "body", "lucky-rules");
    }
    if (G.mode === "practice" && course.loft && canAim()) {
      if (loftUnlocked()) G.shot.loft = ui.id("loft-club").checkbox(T("Loft club"), G.shot.loft);
      else para(T("Finish three holes to unlock the loft club."), w, "body", "loft-locked");
    }
    button({ id: "btn-help", text: T("Help"), style: ["btn", ...(L.phone ? ["btn-rail"] : [])], act: () => openOverlay("help") }, w);
    button({ id: "btn-settings", text: T("Settings"), style: ["btn", ...(L.phone ? ["btn-rail"] : [])], act: () => openOverlay("settings") }, w);
  });

  // ---- stroke tray
  const act = canAim();
  const trayW = L.phone ? L.lw - 16 : Math.min(L.lw - 16, 640);
  const sliderW = L.phone ? 104 : 144;
  const powerLabel = T("Power");
  keeps.power = powerLabel;
  const trayH = lastHeight.get("tray") ?? 52;
  const trayR = ui.place("tray", { anchor: "top-start", x: (L.lw - trayW) / 2, y: L.lh - trayH - 8 }, () => {
    const power = (): void => {
      ui.row("power-wrap", () => {
        ui.style(__l10nStyle("body")).label(powerLabel);
        const v = ui.id("power").slider(powerLabel, Math.round(G.aim.power), { min: 1, max: 100, step: 1, width: sliderW });
        if (act && v !== Math.round(G.aim.power)) setPower(v);
        ui.style(__l10nStyle("bold")).id("power-val").label(String(Math.round(G.aim.power)));
      }, { style: "power-wrap", spacing: 8, align: "center" });
    };
    const btns: Btn[] = [
      { id: "btn-strike", text: T("Strike"), style: ["btn", "btn-primary"], disabled: !act, act: () => { strike(); ui.setFocus(null); }, silent: true },
      { id: "btn-undo", text: T("Undo"), disabled: !canUndo(), act: () => { doUndo(); ui.setFocus(null); } },
      { id: "btn-hint", text: T("Hint"), disabled: !act, act: () => { doHint(); ui.setFocus(null); } },
    ];
    const powerW = textWidth(powerLabel, "body") + sliderW + 40 + 40;
    const all = powerW + btns.reduce((a, b) => a + buttonWidth(b) + 8, 0);
    if (all <= trayW) ui.row("tray-row", () => { power(); for (const b of btns) button(b); }, { spacing: 8, align: "center", justify: "center", width: trayW });
    else {
      ui.row("tray-row1", () => { power(); button(btns[0]!); }, { spacing: 8, align: "center", justify: "center", width: trayW });
      ui.row("tray-row2", () => { button(btns[1]!); button(btns[2]!); }, { spacing: 8, align: "center", justify: "center", width: trayW });
    }
  }, { width: trayW, spacing: 8 });
  remember("tray", trayR, L.sc);
}
/** A rail over the course: content-sized up to `maxH`, scrolling past it. */
function rail(key: string, L: Layout, at: { x: number; y: number }, w: number, maxH: number, _side: "start" | "end", body: (w: number) => void): void {
  const pad = L.phone ? 7 : 10;
  const inner = w - pad * 2;
  const bh = lastHeight.get(key) ?? 0;
  ui.place(key, { anchor: "top-start", x: at.x, y: at.y }, () => {
    const content = (ww: number): void => { remember(key, ui.column(`${key}-in`, () => body(ww), { width: ww, spacing: L.phone ? 4 : 8 }), L.sc); };
    if (bh + pad * 2 > maxH + 1) ui.scrollArea(`${key}-scroll`, { width: inner, height: Math.max(40, maxH - pad * 2) }, () => content(inner - 12));
    else content(inner);
  }, { style: "rail", width: w, padding: pad });
}

// ------------------------------------------------------------------ overlays
function overlayCard(key: string, L: Layout, title: string, body: (w: number) => void, footer: (w: number) => void): void {
  const width = Math.max(220, Math.min(480, L.lw - 32));
  const padX = L.phone || L.shortLand ? 16 : 24;
  const inner = width - padX * 2;
  const room = Math.min(L.lh * 0.9, L.lh - 32) - padX * 2;
  const fH = (lastHeight.get(`${key}:f`) ?? 56) + 8;
  const tH = (lastHeight.get(`${key}:t`) ?? 32) + 8;
  const bodyMax = Math.max(60, room - fH - tH);
  const bh = lastHeight.get(`${key}:b`) ?? 0;
  ui.style(__l10nStyle("overlay-card")).dialog(key, "", true, () => {
    ui.column(`${key}-card`, () => {
      remember(`${key}:t`, ui.style(__l10nStyle("h2")).id(`${key}-h`).heading(title), L.sc);
      const inside = (w: number): void => { remember(`${key}:b`, ui.column(`${key}-body`, () => body(w), { width: w, spacing: 8 }), L.sc); };
      if (bh > bodyMax + 1) ui.scrollArea(`${key}-scroll`, { width: inner, height: bodyMax }, () => inside(inner - 14), { scrollTo: frame().frame - app.openedFrame < 6 ? { top: 0 } : undefined });
      else inside(inner);
      remember(`${key}:f`, ui.column(`${key}-foot`, () => footer(inner), { width: inner, spacing: 8 }), L.sc);
    }, { width: inner, spacing: 8 });
  });
}
function pauseCard(L: Layout): void {
  overlayCard("pause", L, T("Paused"), () => undefined, (w) => {
    button({ id: "p-resume", text: T("Resume"), style: ["btn", "btn-primary"], act: resume }, w);
    button({ id: "p-settings", text: T("Settings"), act: () => openOverlay("settings") }, w);
    button({ id: "p-help", text: T("Help"), act: () => openOverlay("help") }, w);
    button({ id: "p-restart", text: T("Restart hole"), act: restartHole }, w);
    button({ id: "p-leave", text: T("Leave round"), style: ["btn", "btn-danger"], act: leave }, w);
  });
}
function settingsCard(L: Layout): void {
  overlayCard("settings", L, T("Settings"), (w) => {
    ui.style(__l10nStyle("h3")).label(T("Audio"));
    const cap = ui.id("set-captions").checkbox(T("Captions for sounds"), settings.captions);
    if (cap !== settings.captions) { platform.setSetting("captions", cap); audio.event({ type: "ui" }); }
    ui.style(__l10nStyle("h3")).label(T("Graphics"));
    const pals = ProgressDoc.PALETTES;
    const idx = Math.max(0, pals.indexOf(settings.palette));
    ui.row("pal-row", () => {
      para(T("Color-vision palette"), w - Math.min(200, w * 0.5) - 10, "body", "pal-label");
      ui.spacer();
      const next = ui.id("set-palette").select(T("Color-vision palette"), idx, pals.map((p) => T("palette." + p)));
      if (next !== idx) { platform.setSetting("palette", pals[next]!); settingsChanged(); }
    }, { style: "setting-row", width: w, align: "center", spacing: 10 });
    ui.style(__l10nStyle("h3")).label(T("Controls"));
    ui.row("lessons-row", () => {
      para(T("Replay tutorials"), w - 170, "body", "lessons-label");
      ui.spacer();
      button({ id: "set-reset-lessons", text: T("Reset lessons"), act: () => { platform.setSetting("lessons", {}); toast(() => T("Lessons reset")); } });
    }, { style: "setting-row", width: w, align: "center", spacing: 10 });
    para(T("Sound volumes, graphics quality, language, key bindings, text size, high contrast, reduced motion and vibration are in the StarHermit Options."), w, "muted", "options-note");
    button({ id: "set-options", text: T("Open Options"), act: () => __l10nOptions() });
  }, (w) => { button({ id: "settings-close", text: T("Done"), style: ["btn", "btn-primary"], act: () => closeOverlay("settings") }, w); });
}
function helpCard(L: Layout): void {
  overlayCard("help", L, T("How to play"), (w) => {
    para(T("help.goal"), w, "body", "help-goal");
    ui.style(__l10nStyle("h3")).label(T("Controls"));
    const k = keysFor;
    const rows: [string, string][] = [
      [T("Aim"), T("Drag from ball, or {left} / {right} rotate (hold Shift for fine)", { left: k("aim_left"), right: k("aim_right") })],
      [T("Power"), T("Drag distance, or {up} / {down} (slider)", { up: k("power_up"), down: k("power_down") })],
      [T("Strike"), T("Release drag, {key}, or Strike button", { key: k("strike") })],
      [T("Cancel aim"), T("{key} or release outside", { key: k("cancel") })],
      [T("Pause"), T("{key} or ⏸ button", { key: k("pause") })],
      [T("Undo (practice)"), k("undo")],
      [T("Hint"), k("hint")],
      [T("Camera reset"), k("camera")],
      [T("Fast-forward roll"), k("fast_forward")],
      [T("Gamepad"), T("{aim} aim and power, {strike} strike, {cancel} cancel, {hint} hint, {undo} undo, {ff} fast-forward, {pause} pause", {
        aim: [padFor("aim_left"), padFor("power_up")].join(" / "), strike: padFor("strike"), cancel: padFor("cancel"), hint: padFor("hint"), undo: padFor("undo"), ff: padFor("fast_forward"), pause: padFor("pause"),
      })],
    ];
    rows.forEach(([a, b], i) => bullet(`${a}: ${b}`, w, `help-c-${i}`));
    ui.style(__l10nStyle("h3")).label(T("Hazards"));
    ["help.water", "help.sand", "help.walls", "help.keepers"].forEach((key, i) => bullet(T(key), w, `help-h-${i}`));
    para(T("Fast balls can lip out of the cup — arrive softly."), w, "body", "help-lip");
  }, (w) => { button({ id: "help-close", text: T("Close"), style: ["btn", "btn-primary"], act: () => closeOverlay("help") }, w); });
}
function resultsCard(L: Layout): void {
  const lr = G.lastResults;
  if (!lr) return;
  const r = lr.r;
  overlayCard("results", L, T("Results"), (w) => {
    para(T("{headline} — {total} vs par {par}", { headline: T(lr.headline), total: lr.total, par: lr.parTotal }), w, "bold", "res-headline");
    // columns sized to their headings and values; the player's name takes the rest
    const heads = ["#", T("Player"), T("Strokes"), T("Penalties"), T("Total")];
    const cols = heads.map((h, i) => i === 1 ? 0 : Math.max(textWidth(h, "th"), ...r.results.map((x) => textWidth(String([r.results.length, 0, x.strokes, x.penalties, x.total][i]), "td-b"))) + 14);
    cols[1] = Math.max(60, w - cols.reduce((a, b) => a + b, 0));
    const cell = (text: string, i: number, cls: string, id: string): void => {
      ui.column(`${id}-c`, () => para(text, cols[i]! - 4, cls, id), { width: cols[i]! });
    };
    ui.row("res-head", () => {
      heads.forEach((h, i) => cell(h, i, "th", `res-th-${i}`));
    }, { width: w, align: "end" });
    r.results.forEach((row, ri) => {
      ui.row(`res-row-${ri}`, () => {
        cell(String(ri + 1), 0, "td", `res-${ri}-0`);
        cell(playerLabel(row.id), 1, "td", `res-${ri}-1`);
        cell(String(row.strokes), 2, "td", `res-${ri}-2`);
        cell(String(row.penalties), 3, "td", `res-${ri}-3`);
        cell(String(row.total), 4, "td-b", `res-${ri}-4`);
      }, { width: w, align: "start" });
    });
    if (r.challenge) {
      const ch = Content.CHALLENGES.find((x) => x.id === r.challenge!.id);
      const status = r.challenge.status === "passed" ? T("passed")
        : T("not met — {reason}", { reason: T("challenge." + r.challenge.status.replace("failed:", "")) });
      para(T("Challenge {name}:", { name: ch ? T(ch.name) : r.challenge.id }) + " " + status, w, "body", "res-challenge");
    }
    if (lr.unlocked.length) para(T(lr.unlocked.length > 1 ? "New achievements:" : "New achievement:") + " " + lr.unlocked.map((n) => T(n)).join(", "), w, "bold", "res-ach");
    const lb = G.vsPar;
    if (lb) {
      para(lb.state === "posting" ? S("leaderboardPosting") : lb.state === "notPosted" ? S("leaderboardNotPosted")
        : lb.state === "rank" ? S("leaderboardRank", { rank: lb.rank ?? "" }) : S("leaderboardPosted"), w, "muted", "res-lb");
    }
  }, (w) => {
    const next = nextAction();
    if (next.label) button({ id: "r-next", text: next.label, style: ["btn", "btn-primary"], act: resultsNext }, w);
    button({ id: "r-retry", text: T("Retry"), act: resultsRetry }, w);
    button({ id: "r-menu", text: T("Main menu"), act: leave }, w);
  });
}

// ------------------------------------------------------------------ captions
function chip(key: string, L: Layout, text: string, cls: string, yFromTop: number | null, yFromBottom: number | null): void {
  const maxW = Math.min(L.lw - 32, 560);
  const w = Math.min(maxW, textWidth(text, "body") + 34);
  const h = lastHeight.get(key) ?? 34;
  const y = yFromTop != null ? yFromTop : L.lh - (yFromBottom ?? 0) - h;
  ui.place(key, { anchor: "top-start", x: (L.lw - w) / 2, y }, () => {
    remember(key, ui.column(`${key}-in`, () => para(text, w - 34, "body", `${key}-text`), { style: cls, width: w }), L.sc);
  }, { width: w });
}
function captions(L: Layout): void {
  if (!app.caption) return;
  chip("captions", L, app.caption.text, "captions", null, (lastHeight.get("tray") ?? 52) + 24);
}

export function drawScreens(): void {
  if (!(topOverlay() === "help")) { drawScreensImmediate(); return; }
  const actions = ["aim_left","aim_right","power_up","power_down","strike","cancel","pause","undo","hint","camera","fast_forward"];
  const version = JSON.stringify([(app as any).settings ?? (app as any).options ?? {}, (platform as any).options ?? {}, actions.map((action) => bindings(action))]);
  ui.retain!("help-screen", version, drawScreensImmediate);
}
