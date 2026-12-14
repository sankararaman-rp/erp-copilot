import type { Page } from '@playwright/test';
import { STORAGE } from './agents-config';

/**
 * The browser workspace (localStorage "erp-copilot-v2") that agents, documents and chats live in.
 * Tests read it to know what the page should show, and change it to set up preconditions
 * (no agents, 200 agents, long names, chats owned by the admin, ...).
 */

export interface WsAgent {
  id: string;
  name: string;
  client: string;
  source: string;
  target: string;
  color: string;
  description: string;
  instructions: string;
  tone: 'concise' | 'detailed';
  creativity: number;
  kbOnly: boolean;
  citations: boolean;
  followups: boolean;
  pinned: boolean;
  createdAt: number;
  ownerId?: string;
  starters: string[];
}

export interface WsDoc {
  id: string;
  agentId: string;
  name: string;
  type: string;
  size: number;
  content: string;
  uploadedAt: number;
}

export interface WsMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  ts: number;
  status?: string;
  model?: string;
  kind?: string;
  excerpts?: { doc: string }[];
  feedback?: 'up' | 'down' | null;
}

export interface WsChat {
  id: string;
  agentId: string | null;
  title: string;
  ownerId: string;
  temp: boolean;
  pinned: boolean;
  messages: WsMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface Workspace {
  v: number;
  settings: Record<string, unknown> & { theme?: string };
  agents: WsAgent[];
  docs: WsDoc[];
  chats: WsChat[];
  schedules: { agentId: string }[];
  [key: string]: unknown;
}

const DAY = 864e5;

/** Reads the workspace as the page has saved it. */
export async function readWorkspace(page: Page): Promise<Workspace> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}'), STORAGE.workspace);
}

export async function agentState(page: Page, id: string): Promise<WsAgent | undefined> {
  return (await readWorkspace(page)).agents.find((a) => a.id === id);
}

/**
 * Whether the signed-in user has `agentId` pinned, as saved. Pins are per user: `pins[userId]` is that
 * user's list; a user who has never pinned anything sees the sample defaults (`agent.pinned`), as in the app.
 */
export async function savedPinned(page: Page, agentId: string): Promise<boolean> {
  return page.evaluate(
    ({ key, sessionKey, agentId }) => {
      const ws = JSON.parse(localStorage.getItem(key) || '{}');
      const session = JSON.parse(localStorage.getItem(sessionKey) || sessionStorage.getItem(sessionKey) || '{}');
      const own = session.userId && ws.pins ? ws.pins[session.userId] : undefined;
      if (Array.isArray(own)) return own.includes(agentId);
      return !!(ws.agents || []).find((a: { id: string; pinned?: boolean }) => a.id === agentId)?.pinned;
    },
    { key: STORAGE.workspace, sessionKey: STORAGE.session, agentId },
  );
}

/** Documents, chats and schedules of one agent, from the workspace. */
export async function agentCounts(page: Page, id: string): Promise<{ docs: number; chats: number; schedules: number }> {
  const ws = await readWorkspace(page);
  return {
    docs: ws.docs.filter((d) => d.agentId === id).length,
    chats: ws.chats.filter((c) => c.agentId === id).length,
    schedules: (ws.schedules ?? []).filter((s) => s.agentId === id).length,
  };
}

/**
 * Changes the saved workspace and reloads the page so the app reads it.
 * `mutate` runs IN THE BROWSER: it may only use its two arguments (no outer variables).
 */
export async function updateWorkspace<A>(
  page: Page,
  mutate: (state: Workspace, arg: A) => void,
  arg?: A,
  options: { reload?: boolean } = {},
): Promise<void> {
  await page.evaluate(
    ({ key, fn, arg }) => {
      const state = JSON.parse(localStorage.getItem(key) || '{}');
      // eslint-disable-next-line no-eval
      (0, eval)(`(${fn})`)(state, arg);
      localStorage.setItem(key, JSON.stringify(state));
    },
    { key: STORAGE.workspace, fn: mutate.toString(), arg },
  );
  if (options.reload !== false) await page.reload();
}

/** A complete agent object, like the builder creates. */
export function makeAgent(fields: Partial<WsAgent> & { name: string }): WsAgent {
  return {
    id: `pw${Math.random().toString(36).slice(2, 9)}`,
    client: `${fields.name} Client`,
    source: 'Zoho Books',
    target: 'NetSuite',
    color: 'sky',
    description: 'Created by the automated tests.',
    instructions: 'Answer only from this client’s documents. Say clearly when nothing is available.',
    tone: 'concise',
    creativity: 20,
    kbOnly: true,
    citations: true,
    followups: true,
    pinned: false,
    createdAt: Date.now(),
    starters: [],
    ...fields,
  };
}

/** Adds agents (and optionally their documents) to the workspace; reloads. */
export async function addAgents(page: Page, agents: WsAgent[], docs: WsDoc[] = []): Promise<void> {
  await updateWorkspace(
    page,
    (s, a) => {
      s.agents.push(...a.agents);
      s.docs.push(...a.docs);
    },
    { agents, docs },
  );
}

/** Replaces all agents (and drops documents / chats / schedules of agents that are gone); reloads. */
export async function setAgents(page: Page, agents: WsAgent[]): Promise<void> {
  await updateWorkspace(
    page,
    (s, list) => {
      const ids = new Set(list.map((a) => a.id));
      s.agents = list;
      s.docs = s.docs.filter((d) => ids.has(d.agentId));
      s.chats = s.chats.filter((c) => !c.agentId || ids.has(c.agentId));
      s.schedules = (s.schedules || []).filter((x) => ids.has(x.agentId));
    },
    agents,
  );
}

/** Keeps only the seed agents with these ids; reloads. */
export async function keepAgents(page: Page, ids: string[]): Promise<void> {
  await updateWorkspace(
    page,
    (s, keep) => {
      s.agents = s.agents.filter((a) => keep.includes(a.id));
      s.docs = s.docs.filter((d) => keep.includes(d.agentId));
      s.chats = s.chats.filter((c) => !c.agentId || keep.includes(c.agentId));
      s.schedules = (s.schedules || []).filter((x) => keep.includes(x.agentId));
    },
    ids,
  );
}

/** Changes fields of one agent; reloads. */
export async function patchAgent(page: Page, id: string, fields: Partial<WsAgent>): Promise<void> {
  await updateWorkspace(
    page,
    (s, a) => {
      const agent = s.agents.find((x) => x.id === a.id);
      if (agent) Object.assign(agent, a.fields);
    },
    { id, fields },
  );
}

export function makeDoc(agentId: string, name: string, content: string): WsDoc {
  return {
    id: `d${Math.random().toString(36).slice(2, 9)}`,
    agentId,
    name,
    type: name.split('.').pop()!.toLowerCase(),
    size: Buffer.byteLength(content, 'utf8'),
    content,
    uploadedAt: Date.now(),
  };
}

export interface ChatSpec {
  question: string;
  answer?: string;
  /** Feedback on each answer, in order (missing = no rating). */
  feedback?: ('up' | 'down' | null)[];
  /** How long ago the chat was last updated. */
  ageMs?: number;
  /** Number of question / answer pairs (default 1). */
  pairs?: number;
}

/** A finished chat with one or more question / answer pairs. */
export function makeChat(agentId: string | null, ownerId: string, spec: ChatSpec): WsChat {
  const ts = Date.now() - (spec.ageMs ?? 0);
  const id = `c${Math.random().toString(36).slice(2, 9)}`;
  const messages: WsMessage[] = [];
  for (let i = 0; i < (spec.pairs ?? 1); i++) {
    const q = i === 0 ? spec.question : `${spec.question} (${i + 1})`;
    messages.push({ id: `m${id}u${i}`, role: 'user', text: q, ts });
    messages.push({
      id: `m${id}a${i}`,
      role: 'assistant',
      text: spec.answer ?? 'Answer prepared by the automated tests.',
      ts,
      status: 'done',
      model: 'local',
      kind: 'answer',
      excerpts: [],
      feedback: spec.feedback?.[i] ?? null,
    });
  }
  return { id, agentId, title: spec.question.slice(0, 60), ownerId, temp: false, pinned: false, messages, createdAt: ts, updatedAt: ts };
}

/** Adds chats to the workspace; reloads. Returns them (with their ids). */
export async function addChats(page: Page, chats: WsChat[]): Promise<WsChat[]> {
  await updateWorkspace(page, (s, list) => void s.chats.push(...list), chats);
  return chats;
}

/** Text of exactly `length` characters built from `seed`. */
export function longText(length: number, seed = 'Long agent name for layout checks '): string {
  return seed.repeat(Math.ceil(length / seed.length)).slice(0, length);
}

/** createdAt N days ago. */
export const daysAgo = (n: number) => Date.now() - n * DAY;
