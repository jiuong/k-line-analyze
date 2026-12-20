import {
  fetchAccount,
  fetchSymbolTrade,
  fetchTick,
  type Mt5Account,
  type Mt5SymbolTrade,
  type Mt5Tick,
} from "../data/fetchAccount.js";
import {
  cancelOrder,
  closePosition,
  flattenMagic,
  listDeals,
  listOrders,
  listPositions,
  modifyPosition,
  placeOrder,
  type Mt5Deal,
  type Mt5PendingOrder,
  type Mt5Position,
} from "../data/fetchTrade.js";
import type { Bar, TimeFrame } from "../types/bars.js";
import { timeframeSeconds } from "../types/bars.js";
import type { SetupReport, SetupTrade } from "../utils/setupMeasure.js";
import { toTimeString } from "../utils/time.js";
import {
  copySetupTrade,
  isContinuingArmedPullback,
  monitorTradeKey,
  sessionEquity,
  type MonitorSessionFile,
  type MonitorTradeRecord,
} from "./monitorJournal.js";
import type { ReviewRunOptions } from "./reviewModel.js";
import { lotsForRisk, maxOpenLots } from "./symbolSpec.js";
import { MONITOR_MAGIC, tradeComment } from "./mt5Demo.js";
import { decideEntry, withFillPrice } from "./confirmEntry.js";
import { armSecondEntrySetups } from "./armMonitor.js";

const DEAL_ENTRY_OUT = 1;
const FLAT = 1e-8;

export type LiveReviewFn = (
  bars: readonly Bar[],
  measureIds: readonly string[],
  options: ReviewRunOptions,
) => Promise<SetupReport[]>;

export type LiveBroker = {
  fetchAccount: () => Promise<Mt5Account>;
  fetchSymbolTrade: (symbol: string) => Promise<Mt5SymbolTrade>;
  fetchTick: (symbol: string) => Promise<Mt5Tick>;
  listOrders: typeof listOrders;
  placeOrder: typeof placeOrder;
  cancelOrder: typeof cancelOrder;
  listPositions: typeof listPositions;
  modifyPosition: typeof modifyPosition;
  closePosition: typeof closePosition;
  listDeals: typeof listDeals;
  flattenMagic: typeof flattenMagic;
};

export const defaultLiveBroker: LiveBroker = {
  fetchAccount: () => fetchAccount(),
  fetchSymbolTrade: (symbol) => fetchSymbolTrade(symbol),
  fetchTick: (symbol) => fetchTick(symbol),
  listOrders,
  placeOrder,
  cancelOrder,
  listPositions,
  modifyPosition,
  closePosition,
  listDeals,
  flattenMagic,
};

export type LiveTicket = {
  order?: number;
  position?: number;
  syncedStop?: number;
  syncedTarget?: number;
  syncedLots?: number;
};

export type ArmedSetup = {
  functionId: string;
  trade: SetupTrade;
};

/** Copy judge stop, target, and size onto filled live rows. Fills and exits stay with MT5. */
export function applyLiveJudgeScan(
  session: MonitorSessionFile,
  reports: readonly SetupReport[],
): MonitorSessionFile {
  const scanned = new Map<string, SetupTrade>();
  for (const report of reports) {
    for (const trade of report.trades) {
      scanned.set(monitorTradeKey(report.functionId, trade), trade);
    }
  }
  const trades = session.trades.map((row) => {
    if (row.trade.outcome !== "open") return row;
    const next = scanned.get(row.key);
    if (!next || next.outcome === "unfilled") return row;
    return {
      ...row,
      trade: {
        ...copySetupTrade(row.trade),
        revisions: next.revisions.map((mark) => ({ ...mark })),
        sizeMarks: next.sizeMarks.map((mark) => ({ ...mark })),
        workingOrders: next.workingOrders.map((order) => ({ ...order })),
        activeStop: next.activeStop,
        activeTarget: next.activeTarget,
        remainingSize: next.remainingSize,
      },
    };
  });
  return { ...session, trades };
}

/**
 * Setups whose signal bar is the last closed bar. A synthetic next bar that
 * breaks that signal produces the same identity the later closed scan will use.
 */
export async function detectArmedSetups(input: {
  closed: readonly Bar[];
  forming?: Bar;
  timeframe: TimeFrame;
  measureIds: readonly string[];
  options: ReviewRunOptions;
  detectFrom: string;
  currentFrom: string;
  review: LiveReviewFn;
}): Promise<ArmedSetup[]> {
  const last = input.closed[input.closed.length - 1];
  if (!last || input.measureIds.length === 0) return [];
  const nextTime = last.time + timeframeSeconds(input.timeframe);
  const entryTime = toTimeString(nextTime);
  if (entryTime < input.detectFrom || entryTime < input.currentFrom) return [];
  const found = new Map<string, ArmedSetup>();
  const reviewIds = input.measureIds.filter((id) => id !== "measureSecondEntry");
  if (input.measureIds.includes("measureSecondEntry")) {
    for (const setup of armSecondEntrySetups(input.closed, input.timeframe, input.options)) {
      const key = monitorTradeKey(setup.functionId, setup.trade);
      if (!found.has(key)) found.set(key, setup);
    }
  }
  for (const direction of ["up", "down"] as const) {
    if (reviewIds.length === 0) break;
    const bars = [...input.closed, syntheticBreak(last, nextTime, direction)];
    const reports = await input.review(bars, reviewIds, input.options);
    for (const report of reports) {
      if (!input.measureIds.includes(report.functionId)) continue;
      for (const trade of report.trades) {
        if (trade.signalTime !== entryTime) continue;
        if (trade.direction !== direction) continue;
        const key = monitorTradeKey(report.functionId, trade);
        if (found.has(key)) continue;
        found.set(key, {
          functionId: report.functionId,
          trade: pendingTrade(trade, entryTime),
        });
      }
    }
  }
  return [...found.values()];
}

export async function syncLiveSession(input: {
  session: MonitorSessionFile;
  closed: readonly Bar[];
  forming?: Bar;
  armed: readonly ArmedSetup[];
  reports?: readonly SetupReport[];
  detectFrom?: string;
  currentFrom?: string;
  tickets: Map<string, LiveTicket>;
  broker: LiveBroker;
  now: number;
}): Promise<MonitorSessionFile> {
  const account = await input.broker.fetchAccount();
  let session = await refreshLiveJournal(
    { ...input.session, liveEquity: account.equity },
    input.broker,
    input.now,
    input.tickets,
    { adoptLeftover: true },
  );
  const orders = (await input.broker.listOrders({ magic: MONITOR_MAGIC })).filter(
    (order) => order.symbol === session.symbol || order.symbol.startsWith(session.symbol),
  );
  const positions = (await input.broker.listPositions({ symbol: session.symbol })).filter(
    (row) => row.magic === MONITOR_MAGIC,
  );
  session = await expirePending(session, input.closed, orders, input.tickets, input.broker, input.armed);
  const lastClosed = input.closed[input.closed.length - 1];
  session = await placeArmed(
    session,
    input.armed,
    input.forming,
    lastClosed ? toTimeString(lastClosed.time) : undefined,
    account,
    input.tickets,
    input.broker,
  );
  if (input.reports) {
    const tick = await input.broker.fetchTick(session.symbol);
    session = await placeConfirmed(
      session,
      input.reports,
      input.closed,
      input.forming,
      tick,
      account,
      input.tickets,
      input.broker,
      input.detectFrom ?? session.detectFrom,
      input.currentFrom ?? session.detectFrom,
    );
  }
  session = await syncJudges(session, positions, input.closed, input.tickets, input.broker);
  return session;
}

export async function flattenLiveSession(
  session: MonitorSessionFile,
  tickets: Map<string, LiveTicket>,
  broker: LiveBroker = defaultLiveBroker,
): Promise<void> {
  await broker.flattenMagic(MONITOR_MAGIC);
  tickets.clear();
  void session;
}

export async function flattenLiveTrade(
  session: MonitorSessionFile,
  key: string,
  tickets: Map<string, LiveTicket>,
  broker: LiveBroker = defaultLiveBroker,
): Promise<void> {
  const comment = tradeComment(session.id, key);
  const ticket = tickets.get(key);
  const orders = await broker.listOrders({ magic: MONITOR_MAGIC });
  for (const order of orders) {
    if (order.comment === comment || order.ticket === ticket?.order) {
      await broker.cancelOrder(order.ticket);
    }
  }
  const positions = await broker.listPositions({ symbol: session.symbol });
  for (const position of positions) {
    if (position.magic !== MONITOR_MAGIC) continue;
    if (position.comment === comment || position.ticket === ticket?.position) {
      await broker.closePosition(position.ticket);
    }
  }
  tickets.delete(key);
}

export async function flattenLeftoverMagic(broker: LiveBroker = defaultLiveBroker): Promise<void> {
  await broker.flattenMagic(MONITOR_MAGIC);
}

/** Cancel this app's pending orders and leave open positions with their stops. */
export async function cancelLivePending(broker: LiveBroker = defaultLiveBroker): Promise<void> {
  const orders = await broker.listOrders({ magic: MONITOR_MAGIC });
  for (const order of orders) await broker.cancelOrder(order.ticket);
}

/** Re-read MT5 orders, positions, and deals onto a live journal. */
export async function refreshLiveJournal(
  session: MonitorSessionFile,
  broker: LiveBroker,
  now: number,
  tickets: Map<string, LiveTicket> = new Map(),
  options: { adoptLeftover?: boolean } = {},
): Promise<MonitorSessionFile> {
  const account = await broker.fetchAccount();
  const next: MonitorSessionFile = { ...session, liveEquity: account.equity };
  const orders = (await broker.listOrders({ magic: MONITOR_MAGIC })).filter(
    (order) => order.symbol === next.symbol || order.symbol.startsWith(next.symbol),
  );
  const positions = (await broker.listPositions({ symbol: next.symbol })).filter(
    (row) => row.magic === MONITOR_MAGIC,
  );
  const deals = await broker.listDeals({
    from: Math.max(0, now - 7 * 24 * 3600),
    to: now + 60,
    magic: MONITOR_MAGIC,
    symbol: next.symbol,
  });
  const reconciled = await reconcileBroker(next, orders, positions, deals, tickets, broker);
  if (options.adoptLeftover === false) return reconciled;
  return adoptLeftoverPositions(reconciled, positions, tickets);
}

function pendingTrade(trade: SetupTrade, entryTime: string): SetupTrade {
  return {
    ...copySetupTrade(trade),
    outcome: "unfilled",
    remainingSize: 0,
    range: { start: trade.range.start, end: entryTime },
    revisions: [],
    sizeMarks: [],
    workingOrders: [],
    activeStop: trade.stop,
    activeTarget: trade.target,
  };
}

function syntheticBreak(last: Bar, time: number, direction: "up" | "down"): Bar {
  const bump = Math.max(1e-8, Math.abs(direction === "up" ? last.high : last.low) * 1e-8);
  if (direction === "up") {
    const high = last.high + bump;
    return { time, open: last.close, high, low: Math.min(last.low, last.close), close: high };
  }
  const low = last.low - bump;
  return { time, open: last.close, high: Math.max(last.high, last.close), low, close: low };
}

async function reconcileBroker(
  session: MonitorSessionFile,
  orders: readonly Mt5PendingOrder[],
  positions: readonly Mt5Position[],
  deals: readonly Mt5Deal[],
  tickets: Map<string, LiveTicket>,
  broker: LiveBroker,
): Promise<MonitorSessionFile> {
  const trades = session.trades.map((row) => ({ ...row, trade: copySetupTrade(row.trade) }));
  const events = session.events.map((event) => ({ ...event }));
  for (let index = 0; index < trades.length; index += 1) {
    const row = trades[index]!;
    if (session.deleted.includes(row.key)) continue;
    const comment = tradeComment(session.id, row.key);
    const ticket = tickets.get(row.key) ?? {};
    const order = orders.find((item) => item.comment === comment || item.ticket === ticket.order);
    const position = positions.find((item) => item.comment === comment || item.ticket === ticket.position);
    if (order) ticket.order = order.ticket;
    if (position) ticket.position = position.ticket;
    tickets.set(row.key, ticket);

    if (row.trade.outcome === "win" || row.trade.outcome === "loss") {
      if (session.live === true && row.trade.exit === undefined) {
        const repaired = markClosed(row, deals, comment, ticket.position);
        if (repaired?.row.trade.exit) {
          trades[index] = repaired.row;
          if (!events.some((event) => event.kind === "exit" && event.key === row.key)) {
            events.push(...repaired.events);
          }
        }
      }
      continue;
    }

    if (row.trade.outcome === "unfilled" && position) {
      const filled = markFilled(row, position, session);
      trades[index] = filled.row;
      events.push(...filled.events);
      ticket.syncedStop = position.sl;
      ticket.syncedTarget = position.tp;
      ticket.syncedLots = position.volume;
      continue;
    }

    if (row.trade.outcome === "open" && !position) {
      const closed = markClosed(row, deals, comment, ticket.position);
      if (closed) {
        trades[index] = closed.row;
        events.push(...closed.events);
      }
      continue;
    }

    if (row.trade.outcome === "open" && position && row.positionSize) {
      const remaining = position.volume / row.positionSize;
      if (Math.abs(remaining - row.trade.remainingSize) > FLAT) {
        trades[index] = {
          ...row,
          trade: { ...row.trade, remainingSize: remaining },
        };
      }
    }
  }
  void broker;
  return { ...session, trades, events };
}

async function expirePending(
  session: MonitorSessionFile,
  closed: readonly Bar[],
  orders: readonly Mt5PendingOrder[],
  tickets: Map<string, LiveTicket>,
  broker: LiveBroker,
  armed: readonly ArmedSetup[],
): Promise<MonitorSessionFile> {
  const lastClosed = closed[closed.length - 1];
  if (!lastClosed) return session;
  const lastTime = toTimeString(lastClosed.time);
  const trades = session.trades.map((row) => ({ ...row, trade: copySetupTrade(row.trade) }));
  for (let index = 0; index < trades.length; index += 1) {
    const row = trades[index]!;
    if (row.trade.outcome !== "unfilled") continue;
    if (row.confirmedAt !== undefined && row.confirmedAt >= row.trade.signalTime) continue;
    if (row.trade.signalTime > lastTime) continue;
    if (armed.some((setup) => isContinuingArmedPullback(row, setup, lastTime))) continue;
    const comment = tradeComment(session.id, row.key);
    const ticket = tickets.get(row.key);
    const order = orders.find((item) => item.comment === comment || item.ticket === ticket?.order);
    if (!order && ticket?.order === undefined && row.trade.remainingSize === 0 && tickets.has(row.key) === false) {
      continue;
    }
    if (order) await broker.cancelOrder(order.ticket);
    trades[index] = {
      ...row,
      trade: { ...row.trade, outcome: "unfilled", remainingSize: 0 },
    };
    tickets.delete(row.key);
  }
  return { ...session, trades };
}

async function cancelLiveOrder(
  session: MonitorSessionFile,
  key: string,
  tickets: Map<string, LiveTicket>,
  broker: LiveBroker,
): Promise<void> {
  const comment = tradeComment(session.id, key);
  const ticket = tickets.get(key);
  const orders = await broker.listOrders({ magic: MONITOR_MAGIC });
  const order = orders.find((item) => item.comment === comment || item.ticket === ticket?.order);
  if (order) await broker.cancelOrder(order.ticket);
}

async function placeArmed(
  session: MonitorSessionFile,
  armed: readonly ArmedSetup[],
  forming: Bar | undefined,
  lastClosed: string | undefined,
  account: Mt5Account,
  tickets: Map<string, LiveTicket>,
  broker: LiveBroker,
): Promise<MonitorSessionFile> {
  const known = new Set(session.trades.map((row) => row.key));
  const deleted = new Set(session.deleted);
  const trades = session.trades.map((row) => ({ ...row, trade: copySetupTrade(row.trade) }));
  const armedKeys = new Set(armed.map((item) => monitorTradeKey(item.functionId, item.trade)));
  const equity = account.equity > 0 ? account.equity : sessionEquity(session);

  if (lastClosed) {
    for (const setup of armed) {
      const index = trades.findIndex((row) => isContinuingArmedPullback(row, setup, lastClosed));
      if (index < 0) continue;
      const previous = trades[index]!;
      const key = monitorTradeKey(setup.functionId, setup.trade);
      if (deleted.has(key)) continue;
      await cancelLiveOrder(session, previous.key, tickets, broker);
      tickets.delete(previous.key);
      known.delete(previous.key);
      const sized = sizeLive(session, setup.trade, equity, trades, account.leverage);
      const through =
        forming !== undefined &&
        (setup.trade.direction === "up" ? forming.high >= setup.trade.entry : forming.low <= setup.trade.entry);
      trades[index] = {
        ...previous,
        key,
        ...(sized ? { positionSize: sized.lots, quotePerPoint: sized.quotePerPoint } : {}),
        trade: pendingTrade(setup.trade, setup.trade.signalTime),
      };
      known.add(key);
      if (!sized || through) continue;
      const placed = await broker.placeOrder({
        symbol: session.symbol,
        type: setup.trade.direction === "up" ? "buy_stop" : "sell_stop",
        volume: sized.lots,
        price: setup.trade.entry,
        sl: setup.trade.stop,
        tp: setup.trade.target,
        magic: MONITOR_MAGIC,
        comment: tradeComment(session.id, key),
      });
      tickets.set(key, { order: placed.order, syncedStop: setup.trade.stop, syncedTarget: setup.trade.target });
    }
  }

  for (let index = 0; index < trades.length; index += 1) {
    const row = trades[index]!;
    if (row.trade.outcome !== "unfilled") continue;
    if (armedKeys.has(row.key)) continue;
    const formingOpen = forming ? toTimeString(forming.time) : undefined;
    if (formingOpen !== undefined && row.trade.signalTime !== formingOpen) continue;
    if (formingOpen === undefined) continue;
    await cancelLiveOrder(session, row.key, tickets, broker);
    trades.splice(index, 1);
    index -= 1;
    tickets.delete(row.key);
    known.delete(row.key);
  }

  for (const setup of armed) {
    const key = monitorTradeKey(setup.functionId, setup.trade);
    if (deleted.has(key) || known.has(key)) continue;
    const sized = sizeLive(session, setup.trade, equity, trades, account.leverage);
    if (!sized) continue;
    const comment = tradeComment(session.id, key);
    const through =
      forming !== undefined &&
      (setup.trade.direction === "up" ? forming.high >= setup.trade.entry : forming.low <= setup.trade.entry);
    if (through) continue;
    const placed = await broker.placeOrder({
      symbol: session.symbol,
      type: setup.trade.direction === "up" ? "buy_stop" : "sell_stop",
      volume: sized.lots,
      price: setup.trade.entry,
      sl: setup.trade.stop,
      tp: setup.trade.target,
      magic: MONITOR_MAGIC,
      comment,
    });
    const epoch = session.epochs[session.epochs.length - 1];
    trades.push({
      key,
      functionId: setup.functionId,
      judges: [...(epoch?.options.judges ?? [])],
      options: epoch?.options ?? {},
      positionSize: sized.lots,
      quotePerPoint: sized.quotePerPoint,
      trade: pendingTrade(setup.trade, setup.trade.signalTime),
    });
    known.add(key);
    tickets.set(key, { order: placed.order, syncedStop: setup.trade.stop, syncedTarget: setup.trade.target });
  }
  return { ...session, trades };
}

async function syncJudges(
  session: MonitorSessionFile,
  positions: readonly Mt5Position[],
  closed: readonly Bar[],
  tickets: Map<string, LiveTicket>,
  broker: LiveBroker,
): Promise<MonitorSessionFile> {
  const last = closed[closed.length - 1];
  for (const row of session.trades) {
    if (row.trade.outcome !== "open" || row.positionSize === undefined) continue;
    const comment = tradeComment(session.id, row.key);
    const ticket = tickets.get(row.key) ?? {};
    const position = positions.find((item) => item.comment === comment || item.ticket === ticket.position);
    if (!position) continue;
    ticket.position = position.ticket;
    if (ticket.syncedStop !== row.trade.activeStop || ticket.syncedTarget !== row.trade.activeTarget) {
      await broker.modifyPosition(position.ticket, { sl: row.trade.activeStop, tp: row.trade.activeTarget });
      ticket.syncedStop = row.trade.activeStop;
      ticket.syncedTarget = row.trade.activeTarget;
    }
    const wantLots = roundLots(row.positionSize * Math.max(0, row.trade.remainingSize));
    const haveLots = position.volume;
    if (wantLots + FLAT < haveLots) {
      const closeLots = roundLots(haveLots - wantLots);
      if (closeLots > 0) await broker.closePosition(position.ticket, wantLots <= FLAT ? undefined : closeLots);
      ticket.syncedLots = wantLots;
    } else if (wantLots > haveLots + FLAT) {
      const addLots = roundLots(wantLots - haveLots);
      const addPrice = row.trade.sizeMarks.filter((mark) => mark.kind === "add").at(-1)?.price;
      const market = last !== undefined && (addPrice === undefined || addPrice === last.close);
      await broker.placeOrder({
        symbol: session.symbol,
        type: market
          ? row.trade.direction === "up"
            ? "buy"
            : "sell"
          : row.trade.direction === "up"
            ? addPrice !== undefined && last !== undefined && addPrice > last.close
              ? "buy_stop"
              : "buy_limit"
            : addPrice !== undefined && last !== undefined && addPrice < last.close
              ? "sell_stop"
              : "sell_limit",
        volume: addLots,
        ...(market || addPrice === undefined ? {} : { price: addPrice }),
        sl: row.trade.activeStop,
        tp: row.trade.activeTarget,
        magic: MONITOR_MAGIC,
        comment,
      });
      ticket.syncedLots = wantLots;
    }
    tickets.set(row.key, ticket);
  }
  return session;
}

function markFilled(
  row: MonitorTradeRecord,
  position: Mt5Position,
  session: MonitorSessionFile,
): { row: MonitorTradeRecord; events: MonitorSessionFile["events"] } {
  const trade = copySetupTrade(row.trade);
  trade.outcome = "open";
  trade.entry = position.price_open;
  const filled = withFillPrice(trade, position.price_open);
  trade.risk = filled.risk;
  trade.reward = filled.reward;
  trade.rewardRisk = filled.rewardRisk;
  trade.remainingSize = 1;
  trade.activeStop = position.sl || trade.activeStop;
  trade.activeTarget = position.tp || trade.activeTarget;
  const next: MonitorTradeRecord = {
    ...row,
    trade,
    ...(row.positionSize === undefined ? {} : { positionSize: row.positionSize }),
  };
  if (row.positionSize === undefined) return { row: next, events: [] };
  return {
    row: next,
    events: [
      {
        kind: "entry",
        time: trade.signalTime,
        key: row.key,
        functionId: row.functionId,
        judges: [...(row.judges ?? [])],
        positionSize: row.positionSize,
      },
    ],
  };
}

function markClosed(
  row: MonitorTradeRecord,
  deals: readonly Mt5Deal[],
  comment: string,
  positionId: number | undefined,
): { row: MonitorTradeRecord; events: MonitorSessionFile["events"] } | undefined {
  const related = relatedDeals(deals, comment, positionId);
  const exits = related.filter((deal) => deal.entry === DEAL_ENTRY_OUT);
  if (exits.length === 0) return undefined;
  const last = exits.at(-1)!;
  const profit = exits.reduce((sum, deal) => sum + deal.profit, 0);
  const trade = copySetupTrade(row.trade);
  trade.outcome = profit >= 0 ? "win" : "loss";
  trade.remainingSize = 0;
  trade.exit = { time: toTimeString(last.time), price: last.price };
  const cash = profit;
  return {
    row: { ...row, trade, brokerPnl: cash },
    events: [
      {
        kind: "exit",
        time: trade.exit.time,
        key: row.key,
        functionId: row.functionId,
        judges: [...(row.judges ?? [])],
        outcome: trade.outcome,
        cashPnl: cash,
      },
    ],
  };
}

async function placeConfirmed(
  session: MonitorSessionFile,
  reports: readonly SetupReport[],
  closed: readonly Bar[],
  forming: Bar | undefined,
  tick: Mt5Tick,
  account: Mt5Account,
  tickets: Map<string, LiveTicket>,
  broker: LiveBroker,
  detectFrom: string,
  currentFrom: string,
): Promise<MonitorSessionFile> {
  const known = new Set(session.trades.map((row) => row.key));
  const deleted = new Set(session.deleted);
  const trades = session.trades.map((row) => ({ ...row, trade: copySetupTrade(row.trade) }));
  const bars = forming && (closed.length === 0 || forming.time > closed[closed.length - 1]!.time)
    ? [...closed, forming]
    : [...closed];
  const at = closed.length > 0 ? toTimeString(closed[closed.length - 1]!.time) : session.detectFrom;
  const equity = account.equity > 0 ? account.equity : sessionEquity(session);
  const epoch = session.epochs[session.epochs.length - 1];

  for (const report of reports) {
    for (const trade of report.trades) {
      const key = monitorTradeKey(report.functionId, trade);
      if (deleted.has(key) || known.has(key) || session.seenSignals?.includes(key)) continue;
      if (trade.signalTime < detectFrom || trade.signalTime < currentFrom) continue;
      const price = trade.direction === "up" ? tick.ask : tick.bid;
      const decision = decideEntry(trade, { price, bars, at });
      if (decision.kind !== "wait") continue;
      const sized = sizeLive(session, trade, equity, trades, account.leverage);
      if (!sized) continue;
      const comment = tradeComment(session.id, key);
      const placed = await broker.placeOrder({
        symbol: session.symbol,
        type: trade.direction === "up" ? "buy_stop" : "sell_stop",
        volume: sized.lots,
        price: trade.entry,
        sl: trade.stop,
        tp: trade.target,
        magic: MONITOR_MAGIC,
        comment,
      });
      trades.push({
        key,
        functionId: report.functionId,
        judges: [...(epoch?.options.judges ?? [])],
        options: epoch?.options ?? {},
        positionSize: sized.lots,
        quotePerPoint: sized.quotePerPoint,
        confirmedAt: at,
        entryGate: "wait",
        trade: pendingTrade(trade, trade.signalTime),
      });
      known.add(key);
      tickets.set(key, { order: placed.order, syncedStop: trade.stop, syncedTarget: trade.target });
    }
  }
  return { ...session, trades };
}

function sizeLive(
  session: MonitorSessionFile,
  trade: SetupTrade,
  equity: number,
  openRows: readonly MonitorTradeRecord[],
  leverage: number,
): { lots: number; quotePerPoint: number } | null {
  if (!session.contract) return null;
  let lotRoom: number | undefined;
  if (session.maxMarginRatio !== undefined) {
    const cap = maxOpenLots(equity, session.maxMarginRatio);
    if (cap === null) return null;
    const occupied = openRows.reduce((sum, row) => {
      if (row.trade.outcome !== "open" || row.positionSize === undefined) return sum;
      return sum + row.positionSize * Math.max(row.trade.remainingSize, 0);
    }, 0);
    lotRoom = Math.round((cap - occupied) * 1e8) / 1e8;
    if (!(lotRoom > 0)) return null;
  }
  return lotsForRisk({
    equity,
    maxRiskRatio: session.maxRiskRatio,
    priceRisk: trade.risk,
    entry: trade.entry,
    symbol: session.symbol,
    contract: session.contract,
    leverage,
    lotStep: session.contract.lotStep ?? session.contract.minLot,
    ...(lotRoom !== undefined ? { lotRoom } : {}),
  });
}

function adoptLeftoverPositions(
  session: MonitorSessionFile,
  positions: readonly Mt5Position[],
  tickets: Map<string, LiveTicket>,
): MonitorSessionFile {
  const claimed = new Set<number>();
  for (const row of session.trades) {
    const ticket = tickets.get(row.key);
    if (ticket?.position !== undefined) claimed.add(ticket.position);
    const comment = tradeComment(session.id, row.key);
    const position = positions.find((item) => item.comment === comment || item.ticket === ticket?.position);
    if (position) claimed.add(position.ticket);
  }
  const trades = session.trades.map((row) => ({ ...row, trade: copySetupTrade(row.trade) }));
  const deleted = new Set(session.deleted);
  const epoch = session.epochs[session.epochs.length - 1];
  for (const position of positions) {
    if (claimed.has(position.ticket)) continue;
    const key = `adopted|${position.ticket}`;
    if (deleted.has(key) || trades.some((row) => row.key === key)) continue;
    const direction = position.type === "sell" ? "down" : "up";
    const stop = position.sl || position.price_open;
    const target = position.tp || position.price_open;
    const risk = Math.abs(position.price_open - stop);
    trades.push({
      key,
      functionId: "adopted",
      judges: [...(epoch?.options.judges ?? [])],
      options: epoch?.options ?? {},
      positionSize: position.volume,
      quotePerPoint: session.contract?.contractSize ?? 1,
      trade: {
        basis: "adopted",
        direction,
        signalTime: session.detectFrom,
        signalPrice: position.price_open,
        entry: position.price_open,
        stop,
        target,
        risk: risk > 0 ? risk : 1,
        reward: Math.abs(target - position.price_open),
        rewardRisk: risk > 0 ? Math.abs(target - position.price_open) / risk : null,
        maxRewardRisk: null,
        outcome: "open",
        range: { start: session.detectFrom },
        revisions: [],
        sizeMarks: [],
        workingOrders: [],
        activeStop: stop,
        activeTarget: target,
        remainingSize: 1,
      },
    });
    tickets.set(key, {
      position: position.ticket,
      syncedStop: position.sl,
      syncedTarget: position.tp,
      syncedLots: position.volume,
    });
  }
  return { ...session, trades };
}

function relatedDeals(
  deals: readonly Mt5Deal[],
  comment: string,
  positionId: number | undefined,
): Mt5Deal[] {
  const ids = new Set<number>();
  if (positionId !== undefined) ids.add(positionId);
  for (const deal of deals) {
    if (deal.comment === comment) ids.add(deal.position_id);
  }
  return deals.filter((deal) => deal.comment === comment || ids.has(deal.position_id));
}

function roundLots(value: number): number {
  return Math.round(value * 1e8) / 1e8;
}
