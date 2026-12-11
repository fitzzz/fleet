// The run's plan of agent-accounts accounts: checking it, choosing from it, and what is known
// about which ones have hit a limit. fleet only calls the agent-accounts CLI. On the proxy's pool (D66) there is
// no plan: each provider's pool is its one account, and its status command says when it serves again.
import { execFile } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { CONTROL_LIMIT_MS } from './hc.mjs';

const SCHEMA = 'bahamut.agent-accounts/1';
export const PROVIDERS = ['claude', 'codex'];
const NEAR_LIMIT = 95;
const DAY_MS = 86400000;
const MAX_WAITS = 2;
const CATALOG_MEMO_MS = 30000;
const LOCK_CLEAN_READS = 10;

export class PlanError extends Error {}

// --accounts claude=<id>,<id> --accounts codex=<id>
export function parsePlanFlags(values = []) {
  const plan = {};
  for (const value of values) {
    const at = value.indexOf('=');
    const provider = value.slice(0, at);
    const ids = value.slice(at + 1).split(',').filter(Boolean);
    if (at < 0 || !provider || !ids.length) throw new PlanError(`--accounts must look like claude=<id>,<id>; got "${value}"`);
    plan[provider] = ids;
  }
  return plan;
}

// The accounts, and the default agent-accounts names for each provider.
export function readCatalog(bin, { limitMs = CONTROL_LIMIT_MS, signal } = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, ['list', '--json'], { maxBuffer: 64 * 1024 * 1024, timeout: limitMs, killSignal: 'SIGKILL', signal }, (err, stdout, stderr) => {
      if (err?.killed && !signal?.aborted) return reject(new PlanError(`${bin} list --json did not answer within ${limitMs} ms`));
      if (err) return reject(new PlanError(`${bin} list --json failed: ${stderr.trim() || err.message}`));
      let doc;
      try {
        doc = JSON.parse(stdout);
      } catch (e) {
        return reject(new PlanError(`${bin} list --json did not print JSON: ${e.message}`));
      }
      if (doc?.schema !== SCHEMA) return reject(new PlanError(`${bin} list --json has schema ${doc?.schema}, expected ${SCHEMA}`));
      if (!Array.isArray(doc.accounts) || !doc.accounts.every((a) => a && typeof a === 'object')) return reject(new PlanError(`${bin} list --json has no list of accounts`));
      resolve({ accounts: doc.accounts, defaults: doc.defaults && typeof doc.defaults === 'object' ? doc.defaults : {} });
    });
  });
}

const whyNotStartable = (account) => {
  if (!account) return 'it is no longer listed';
  if (account.spawnable === false) return 'spawnable is false';
  if (account.login === 'needs_reauth') return 'its login needs reauth';
  return null;
};

// agent-accounts' own choice for a provider nobody named: its default first, then its other accounts
// that may start, in its order. Empty when it offers none.
export function defaultPlan(provider, { accounts, defaults }) {
  const ids = accounts.filter((a) => a.provider === provider && !a.id.endsWith(':main') && !whyNotStartable(a)).map((a) => a.id);
  const first = defaults[provider];
  return ids.includes(first) ? [first, ...ids.filter((id) => id !== first)] : ids;
}

// An id may leave out its provider where the provider is already said: codex=a@x.com is codex:a@x.com.
export const qualify = (provider, id) => (typeof id === 'string' && id && !id.includes(':') ? `${provider}:${id}` : id);
export const qualifyPlan = (plan) => Object.fromEntries(Object.entries(plan).map(([provider, ids]) => [provider, Array.isArray(ids) ? ids.map((id) => qualify(provider, id)) : ids]));

// A run on named accounts (D119) never shows a lead the launcher's own name (D93): its program, its path, its prefix,
// in any spelling and case. A phrase naming it, with its article and a following "launcher", is one launcher; a path
// that holds it goes whole; a colon or quote after it stays.
const LAUNCHER_NAME = /(?:\b(?:an?|the) )?[^\s:"'`,()]*agent[-_ ]accounts[^\s:"'`,()]*(?: launcher\b)?/gi;
export const neutralText = (text) => String(text).replace(LAUNCHER_NAME, 'the account launcher');
// How the launcher refuses a run: it exits 2 with a line on stderr that starts with its name (its cli.py, UsageError and
// ReadError). Anything else is the program it started, which it execs (D119).
export const launcherRefusal = (code, output) => code === 2 && /^\s*agent-accounts: /m.test(String(output));

// readCatalog's error, for a run on named accounts: the program's path and its list command left out.
export const launcherListFailure = (message, bin) =>
  `the account launcher's list could not be read: ${neutralText(String(message).split(bin).join('the account launcher').replace(/^the account launcher list --json /, ''))}`;

// Throws on what can never work. An account that cannot start today is left to pick(), which skips it; with startable,
// as in a run on named accounts (D119), it is refused here, so no other account ever takes its place. neutral words
// the errors for a run on named accounts.
export function checkPlan(plan, accounts, { startable = false, neutral = startable } = {}) {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  for (const [provider, ids] of Object.entries(plan)) {
    if (!PROVIDERS.includes(provider)) throw new PlanError(`accounts: unknown provider "${provider}"; use ${PROVIDERS.join(' or ')}`);
    if (!Array.isArray(ids) || !ids.length) throw new PlanError(`accounts: ${provider} names no account`);
    for (const id of ids) {
      if (id.endsWith(':main')) throw new PlanError(`accounts: ${id} is a mutable alias; name the concrete account`);
      const known = byId.get(id);
      if (!known) throw new PlanError(neutral ? `accounts: unknown account ${id}: the account launcher does not list it` : `accounts: unknown account ${id}. See: agent-accounts list`);
      if (known.provider !== provider) throw new PlanError(`accounts: ${id} is a ${known.provider} account, not ${provider}`);
      const why = startable ? whyNotStartable(known) : null;
      if (why) throw new PlanError(`accounts: ${id} cannot start (${why}); a run on named accounts does not put another in its place`);
    }
  }
}

// The proxy's own report on its accounts (D66), schema 1. It holds no key and chooses nothing. Read with no
// --model: then `providers` holds only what stops a whole account and `models` each model with cooldowns of its
// own, so one read tells a model's limit from the account's. With --model, `models` is empty (pool_status.py).
export function readPoolStatus(command, { limitMs = CONTROL_LIMIT_MS, signal } = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, ['--json'], { maxBuffer: 16 * 1024 * 1024, timeout: limitMs, killSignal: 'SIGKILL', signal }, (err, stdout, stderr) => {
      if (err?.killed && !signal?.aborted) return reject(new Error(`${command} --json did not answer within ${limitMs} ms`));
      if (err) return reject(new Error(`${command} --json failed: ${stderr.trim() || err.message}`));
      let doc;
      try {
        doc = JSON.parse(stdout);
      } catch (e) {
        return reject(new Error(`${command} --json did not print JSON: ${e.message}`));
      }
      if (doc?.schema_version !== 1) return reject(new Error(`${command} --json has schema_version ${doc?.schema_version}, expected 1`));
      resolve(doc);
    });
  });
}

// When the pool can serve this provider and model again, from one status read. `until` with `model` null is the
// whole provider's, with a model that model's alone. `usable` when the status says an account can serve now,
// though the agent was just refused. `why` when the status gives no time to wait for, with `retryMs` when it is
// not live: the proxy could not be reached (error pool_status_unavailable) or its quota readings are stale. Then
// nothing it says is taken as used up, only its hint for when to look again.
// A vendor's name in the pool's status: fleet's agy is the proxy's antigravity (D155).
export const POOL_NAMES = { agy: 'antigravity' };

export function poolReset(doc, vendor, model) {
  const provider = POOL_NAMES[vendor] ?? vendor;
  if (doc?.live === false) {
    const reason = doc.error ?? (doc.management_reachable === false ? 'pool_status_unavailable' : 'stale');
    const seconds = Number(doc.retry_after_seconds);
    return { why: `the pool status is not live (${reason})`, retryMs: seconds > 0 ? seconds * 1000 : null };
  }
  const whole = doc?.providers?.[provider];
  if (!whole) return { why: `the pool status lists no ${provider} accounts` };
  const own = model ? doc.models?.[model]?.providers?.[provider] : null;
  for (const [entry, scope] of [[whole, null], [own, model]]) {
    if (!entry?.exhausted) continue;
    const at = Date.parse(entry.earliest_reset);
    if (Number.isFinite(at)) return { until: at, model: scope };
    return { why: `the pool status says its ${provider} accounts are used up${scope ? ` for ${scope}` : ''} and gives no reset` };
  }
  const now = own ?? whole;
  if (now.accounts_usable > 0) return { usable: true, why: `the pool status says ${now.accounts_usable} of ${now.accounts_total} ${provider} accounts can serve ${model ?? 'it'}` };
  return { why: `the pool status says no ${provider} account can serve ${model ?? 'it'} (${now.reason ?? 'no reason given'}) and gives no reset` };
}

export const accountArgv = (bin, provider, id, nativeArgv) => [bin, 'run', provider, '--account', id, '--', ...nativeArgv.slice(1)];
export const accountEnv = (id) => [`AGENT_ACCOUNTS_ID=${id}`, 'AGENT_ACCOUNTS_REQUIRED=1'];

// The devices a lock on this file can be listed under in /proc/locks, which prints them in hex: the
// file's own, and its mount's. They differ on btrfs, where /proc/locks names the filesystem's device
// (measured here: 00:1d, which is the mount's 0:29 in mountinfo) and stat a subvolume's (0:52).
function lockDevices(path, dev, mountinfo) {
  const devices = new Set([`${(dev >> 8n) & 0xfffn | (dev >> 32n) & ~0xfffn}:${dev & 0xffn | (dev >> 12n) & ~0xffn}`]);
  const real = realpathSync(path);
  let best = null;
  for (const line of mountinfo.split('\n')) {
    const fields = line.split(' ');
    if (fields.length < 5) continue;
    const point = fields[4].replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
    const under = point === '/' || real === point || real.startsWith(`${point}/`);
    // The longest mount point holds the file; of two on one point, the later is on top.
    if (under && (!best || point.length >= best.point.length)) best = { point, device: fields[2] };
  }
  if (best) devices.add(best.device);
  return devices;
}

// Held if a process in /proc/locks holds the file: its inode, on its own device or its mount's. A
// missing file has no holder. If the mounts cannot be read, the inode alone decides, as held is the
// safe side. A line marked -> is a process waiting for a lock, not one holding it.
export function writerLockHeld(path, { locks = () => readFileSync('/proc/locks', 'utf8'), mountinfo = () => readFileSync('/proc/self/mountinfo', 'utf8') } = {}) {
  let st;
  try {
    st = statSync(path, { bigint: true });
  } catch {
    return false;
  }
  const inode = String(st.ino);
  let devices = null;
  try {
    devices = lockDevices(path, st.dev, mountinfo());
  } catch {}
  return locks().split('\n').some((line) => {
    const fields = line.trim().split(/\s+/);
    if (fields[1] === '->') return false;
    const [major, minor, ino] = fields[5]?.split(':') ?? [];
    if (ino !== inode) return false;
    return !devices || devices.has(`${parseInt(major, 16)}:${parseInt(minor, 16)}`);
  });
}

// Waits for the lock to be free, and says what to flag if it cannot tell. One read of /proc/locks can
// miss a lock that is held, because the kernel builds the file by position across several reads, so
// free means several clean reads in a row. An agent that is no longer waiting stops looking.
export async function writerLockClear(path, { held = writerLockHeld, stillWanted = () => true, limitMs = CONTROL_LIMIT_MS, everyMs = 100 } = {}) {
  let clean = 0;
  try {
    for (let waited = 0; waited < limitMs; waited += everyMs) {
      if (!stillWanted()) return null;
      clean = held(path) ? 0 : clean + 1;
      if (clean >= LOCK_CLEAN_READS) return null;
      await new Promise((done) => setTimeout(done, everyMs));
    }
  } catch (e) {
    return `${path} could not be checked: ${e.message}`;
  }
  return `${path} is still held after ${limitMs} ms`;
}

const compact = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

// A window naming models limits only those. Anything else limits the whole account.
const modelWindow = (window) => Boolean(window.models?.length || window.model_label);
function appliesTo(window, model) {
  if (!modelWindow(window)) return true;
  if (!model) return false;
  return Boolean(window.models?.includes(model) || (window.model_label && compact(model).includes(compact(window.model_label))));
}

// A usage reading fleet acts on is one it can trust to be recent. agent-accounts' own stale flag is set only for a
// missing or failed read, never for age (cache.py is_stale), and since Bahamut 2e21e16 nothing refreshes it on a timer,
// so a reading that succeeded hours ago still says stale: false with its old figures. One with no read time, or read
// more than USAGE_FRESH_MS ago (the old timer's cadence), is old (oldUsage), and old counts as stale too (D119).
export const USAGE_FRESH_MS = 30 * 60 * 1000;
export const oldUsage = (usage, now = Date.now()) => {
  const readAt = Date.parse(usage?.observed_at ?? '');
  return !Number.isFinite(readAt) || now - readAt > USAGE_FRESH_MS;
};
export const staleUsage = (usage, now = Date.now()) => !usage || Boolean(usage.stale) || oldUsage(usage, now);

// Stale figures count as below, since they may be old either way: they neither pass an account over nor set a wait.
const belowLimit = (account, model) =>
  staleUsage(account.usage) || !(account.usage?.windows ?? []).some((w) => appliesTo(w, model) && w.used_percent >= NEAR_LIMIT);

// What an account is marked exhausted under: the account, or one model on it.
const markKey = (id, model) => (model ? `${id}\n${model}` : id);

export class AccountPool {
  #exhausted = new Map();
  #rejected = new Set();
  #waits = new Map();
  // The mark keys whose mark in force is a brief one (see exhaust).
  #brief = new Set();
  #catalog = null;
  #readAt = 0;
  #reading = null;
  #skipLogged = new Set();
  #stopper = new AbortController();
  #own = new Map();

  // list is what the launch read, so the first look needs no second chance at the CLI.
  // statusCommand: the pool's status command, on a run whose accounts are the proxy's pool (D66).
  // strict: a run on named accounts (D119). An account in a list that cannot start, now or later (its login rejected
  // included), is refused, never passed over for another; a Claude or Codex agent with no account named does not
  // start; and an agent whose list is one account waits for each of that account's known resets ahead under 24 h,
  // with no count of those waits.
  constructor({ plan = {}, bin = null, log = () => {}, marginMs = 30000, list = null, memoMs = CATALOG_MEMO_MS, limitMs = CONTROL_LIMIT_MS, statusCommand = null, strict = false }) {
    Object.assign(this, { plan, bin, log, marginMs, memoMs, limitMs, statusCommand, strict });
    this.#catalog = list?.accounts ?? null;
    this.#readAt = list?.readAt ?? 0;
  }

  // The run is ending: no read of the list stays behind it.
  stop() {
    this.#stopper.abort();
  }

  poolStatus() {
    return readPoolStatus(this.statusCommand, { limitMs: this.limitMs, signal: this.#stopper.signal });
  }

  // key is a provider, or an agent's own list (see own()).
  planned(key) {
    return this.#own.get(key) ?? this.plan[key] ?? [];
  }

  // An agent that names its own accounts gets a plan of its own under key. Marks stay per account, so
  // a limit one agent hits holds back every agent on that account.
  own(key, ids) {
    this.#own.set(key, ids);
  }

  // The list as agent-accounts last published it, read again at most every memoMs. Its usage figures move only when
  // something reads them (no refresh timer since Bahamut 2e21e16), so each use checks their age (staleUsage).
  async #accounts() {
    if (this.#catalog && Date.now() - this.#readAt < this.memoMs) return this.#catalog;
    this.#reading ??= readCatalog(this.bin, { limitMs: this.limitMs, signal: this.#stopper.signal }).then(({ accounts }) => {
      this.#catalog = accounts;
      this.#readAt = Date.now();
    }).catch((e) => {
      if (!this.#catalog) throw e;
      this.log(`accounts: keeping the last list: ${this.strict ? launcherListFailure(e.message, this.bin) : e.message}`);
      this.#readAt = Date.now();
    }).finally(() => {
      this.#reading = null;
    });
    await this.#reading;
    return this.#catalog;
  }

  // The first account in plan order that is usable: not exhausted, not left, not over the line.
  // If every one is over the line, the first of them anyway, since the numbers can be old.
  // Null means none is left. A provider the plan does not name has its native login as its one account.
  async pick(provider, model, left) {
    const free = (id) => !left.has(id) && !(this.#markedUntil(id, model) > Date.now());
    const ids = this.planned(provider);
    if (!ids.length && this.strict && PROVIDERS.includes(provider)) {
      throw new PlanError(`no ${provider} account is named for this run: a run on named accounts starts ${provider} agents only on accounts named with --accounts`);
    }
    if (!ids.length) return free(`${provider}:native`) ? `${provider}:native` : null;
    const accounts = new Map((await this.#accounts()).map((a) => [a.id, a]));
    // On named accounts only the account it would start is asked whether it can: the first free one under the line in
    // plan order, else the first free one, as below. One that cannot, or whose login the vendor rejected, is refused,
    // never passed over for another (D119). The rejection plays no part in the choice: it matters only for the account
    // the rule picks. Another in the list that cannot start does not matter until a move within the list comes to it.
    if (this.strict) {
      const open = ids.filter(free);
      const id = open.find((x) => belowLimit(accounts.get(x) ?? {}, model)) ?? open[0] ?? null;
      const why = id === null ? null : whyNotStartable(accounts.get(id)) ?? (this.#rejected.has(id) ? 'its login was rejected' : null);
      if (why) throw new PlanError(`accounts: ${id} cannot start (${why}); a run on named accounts does not put another in its place`);
      return id;
    }
    const startable = ids.filter((id) => {
      const why = whyNotStartable(accounts.get(id));
      if (why && !this.#skipLogged.has(id)) {
        this.#skipLogged.add(id);
        this.log(`accounts: skipping ${id}: ${why}`);
      }
      return !why;
    });
    if (!startable.length) throw new PlanError(`no account in the plan for ${provider} can start`);
    const open = startable.filter(free);
    return open.find((id) => belowLimit(accounts.get(id), model)) ?? open[0] ?? null;
  }

  // How long the account is marked for this model, by its own mark or the model's; undefined if neither.
  #markedUntil(id, model) {
    const marks = [this.#exhausted.get(id), model ? this.#exhausted.get(markKey(id, model)) : undefined].filter((at) => at !== undefined);
    return marks.length ? Math.max(...marks) : undefined;
  }

  // The model a limit holds back, when it is that model's alone; null when it is the whole account's.
  // A limit the vendor names (Claude: "You've reached your Fable limit", "your weekly limit") is that
  // model's when the name is part of the model's id. One it does not name is the model's when every
  // window that holds the account at its limit for this model is a model's window.
  async limitScope(id, model, name = null) {
    if (!model) return null;
    if (name) return compact(model).includes(compact(name)) ? model : null;
    if (id.endsWith(':native')) return null;
    const account = (await this.#accounts().catch(() => [])).find((a) => a.id === id);
    if (staleUsage(account?.usage)) return null;
    const full = (account?.usage?.windows ?? []).filter((w) => appliesTo(w, model) && w.used_percent >= NEAR_LIMIT);
    return full.length && full.every(modelWindow) ? model : null;
  }

  // The latest reset among the windows that hold this account at its limit, only the model's own for
  // a limit that is the model's alone.
  async knownReset(id, model, modelOnly = false) {
    if (id.endsWith(':native')) return null;
    const account = (await this.#accounts().catch(() => [])).find((a) => a.id === id);
    // An old reading's reset may have passed, or moved: it is not waited for. Only its age counts here: a recent reading
    // flagged stale (a later read failed) still gives the reset it read, as before (D119).
    if (oldUsage(account?.usage)) return null;
    const resets = (account?.usage?.windows ?? [])
      .filter((w) => appliesTo(w, model) && w.used_percent >= NEAR_LIMIT && (!modelOnly || modelWindow(w)))
      .map((w) => Date.parse(w.resets_at))
      .filter(Number.isFinite);
    return resets.length ? Math.max(...resets) : null;
  }

  // Until its reset, or for the rest of the run when none is known. Agents can hit different limits
  // on one account, so a later row never shortens what is known, and not knowing replaces nothing
  // that still stands. A rejected login has no reset to wait for. With a model, only that model is
  // held back on the account (see limitScope), and a mark on the whole account that still stands, which
  // holds the model too, is one that not knowing does not replace. brief is the pool's own short mark, set when its
  // status says an account can serve (until now + limitMarginMs): waitFor judges it by when its limit was seen. The key
  // counts as brief only while that mark is the one in force: set when it is strictly later than what stood (or replaces
  // an unknown reset), and cleared by any other limit that sets or ties the key's mark, so on a tie the real reset wins.
  exhaust(id, until, login = false, model = null, brief = false) {
    // On named accounts a rejected login is kept apart from the usage marks, which stand as they are: pick refuses it
    // only when its rule picks that account (D119).
    // An own login (agy's, muse's, a provider with none named) keeps the mark it always had, which no pick looks past.
    const named = this.strict && !id.endsWith(':native');
    if (login && named) {
      this.#rejected.add(id);
      return;
    }
    if (login) this.#rejected.add(id);
    const rejected = !named && this.#rejected.has(id);
    const key = rejected ? id : markKey(id, model);
    const known = this.#exhausted.get(key) ?? 0;
    const standing = Math.max(known, key === id ? 0 : this.#exhausted.get(id) ?? 0);
    let mark = null;
    if (rejected) mark = Infinity;
    else if (Number.isFinite(until)) mark = known === Infinity || until >= known ? until : null;
    else if (standing <= Date.now()) mark = Infinity;
    if (mark === null) return;
    this.#exhausted.set(key, mark);
    if (!brief || mark === Infinity) this.#brief.delete(key);
    else if (mark !== known) this.#brief.add(key);
  }

  // By the list last read: an account that has gone from it, or that it says cannot start, cannot.
  canStart(id) {
    return !this.#catalog || !whyNotStartable(this.#catalog.find((a) => a.id === id));
  }

  // Claude Code's rule for when none is left: the earliest known reset under 24 h, at most two
  // waits for resets ahead and two for resets already past. Waiters of a provider and model share one wait.
  // With peek, only when that would be: nothing is counted or shared (a helper never waits, D54). A reset is ahead or
  // past by when the wait is asked for, except the pool's brief mark (see exhaust), when it is the one waited for: that
  // one by seenAt, when its limit was seen. It is just ahead then, and the agent's terminal is ended before the ask, so
  // a teardown longer than the margin would turn it past.
  waitFor(provider, model = null, { peek = false, seenAt = null } = {}) {
    const now = Date.now();
    const waitKey = markKey(provider, model);
    const shared = this.#waits.get(waitKey) ?? { until: 0, ahead: 0, past: 0 };
    if (shared.until > now) return { until: shared.until, first: false };
    // An account that can no longer start is not worth waiting for. A reset already past is: an
    // agent that left that account can go back to it.
    const ids = this.planned(provider).length ? this.planned(provider).filter((id) => this.canStart(id)) : [`${provider}:native`];
    const { id: heldBy, at } = ids.map((id) => ({ id, at: this.#markedUntil(id, model) ?? Infinity }))
      .reduce((earliest, mark) => (mark.at < earliest.at ? mark : earliest), { id: null, at: Infinity });
    if (at === Infinity) return { declined: 'no account left and no known reset' };
    if (at - now > DAY_MS) return { declined: `no account left and the earliest reset, ${new Date(at).toISOString()}, is over 24 h away` };
    if (peek) return { until: Math.max(at, now) + this.marginMs, first: false };
    // Brief only when every key that holds the account until this time is brief: a real reset that ties it wins.
    const holding = [...new Set([heldBy, markKey(heldBy, model)])].filter((key) => this.#exhausted.get(key) === at);
    const brief = holding.every((key) => this.#brief.has(key));
    const kind = at > (brief ? seenAt ?? now : now) ? 'ahead' : 'past';
    // One named account waits for each of its own resets ahead, however many: a five-hour window can come round again
    // (D119). Only an account the plan names: an agy, muse or custom runner's own login keeps the count, and so does a
    // reset already past, which is no reset to wait for.
    const single = this.strict && this.planned(provider).length === 1;
    if ((!single || kind === 'past') && shared[kind] >= MAX_WAITS) return { declined: `no account left and this run already waited for ${MAX_WAITS} resets` };
    shared[kind]++;
    shared.until = Math.max(at, now) + this.marginMs;
    this.#waits.set(waitKey, shared);
    return { until: shared.until, first: true };
  }
}
