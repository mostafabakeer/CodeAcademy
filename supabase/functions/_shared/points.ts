/**
 * Platform side of the points bridge:
 *  - DB RPC wrappers (point_wallets / point_ledger / point_transfers, migration 029)
 *  - signed worker-to-worker call to the game worker (`/api/internal/points/credit-gc`)
 *  - wallet summary for `GET /wallet`
 */
import { env } from './env.ts';
import { sb } from './supabase.ts';
import {
  GC_PER_POINT,
  MAX_POINTS_PER_TRANSFER,
  signPointsRequest,
} from './pointsCore.ts';

export { GC_PER_POINT, MAX_POINTS_PER_TRANSFER };

/** Shared HMAC secret for bridge calls. Falls back to BRIDGE_TOKEN if unset. */
export function pointsBridgeSecret(): string {
  return env('POINTS_BRIDGE_SECRET') || env('BRIDGE_TOKEN');
}

/** Origin of the game worker (same value the site worker uses for play tickets). */
export function gameOrigin(): string {
  return env('GAME_ORIGIN', 'https://drcode-game.drcode-game.workers.dev').replace(/\/+$/, '');
}

export interface WalletRpcResult {
  ok: boolean;
  error?: string;
  [key: string]: unknown;
}

async function walletRpc(name: string, args: Record<string, unknown>): Promise<WalletRpcResult> {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') throw new Error(`${name}: empty response`);
  return row as WalletRpcResult;
}

/* =================== exam awards =================== */

export interface AwardOutcome {
  ok: boolean;
  awarded: number;
  duplicate: boolean;
  balance?: number;
  error?: string;
}

/**
 * Grants exam points (up to 10 per exam). Never throws: a failure here must
 * never fail exam submission/grading. Deduped in SQL per (user, exam).
 */
export async function awardExamPoints(
  userId: number,
  examId: number,
  scorePercent: number,
): Promise<AwardOutcome> {
  try {
    const score = Math.max(0, Math.min(100, Math.round(Number(scorePercent) || 0)));
    const res = await walletRpc('award_exam_points', {
      p_user_id: userId,
      p_exam_id: examId,
      p_score: score,
    });
    if (!res.ok) return { ok: false, awarded: 0, duplicate: false, error: String(res.error || 'failed') };
    return {
      ok: true,
      awarded: Number(res.awarded) || 0,
      duplicate: !!res.duplicate,
      balance: Number(res.balance) || 0,
    };
  } catch (err) {
    console.error('[points] awardExamPoints failed:', (err as Error).message);
    return { ok: false, awarded: 0, duplicate: false, error: 'server' };
  }
}

/* =================== wallet summary =================== */

export interface WalletLedgerEntry {
  id: number;
  delta: number;
  balanceAfter: number;
  kind: string;
  ref: string;
  meta: Record<string, unknown>;
  at: number;
}

export interface WalletTransferEntry {
  id: string;
  from: string;
  to: string;
  points: number;
  gc: number;
  status: string;
  at: number;
  completedAt: number | null;
}

export interface WalletSummary {
  balance: number;
  totalEarned: number;
  totalSpent: number;
  updatedAt: number | null;
  history: WalletLedgerEntry[];
  transfers: WalletTransferEntry[];
}

export async function getWalletSummary(userId: number): Promise<WalletSummary> {
  const [walletRes, ledgerRes, transfersRes] = await Promise.all([
    sb.from('point_wallets')
      .select('balance,total_earned,total_spent,updated_at')
      .eq('user_id', userId)
      .maybeSingle(),
    sb.from('point_ledger')
      .select('id,delta,balance_after,kind,ref,meta,created_at')
      .eq('user_id', userId)
      .order('id', { ascending: false })
      .limit(50),
    sb.from('point_transfers')
      .select('id,from_side,to_side,points,gc,status,created_at,completed_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(20),
  ]);
  if (walletRes.error) throw new Error(`point_wallets: ${walletRes.error.message}`);
  if (ledgerRes.error) throw new Error(`point_ledger: ${ledgerRes.error.message}`);
  if (transfersRes.error) throw new Error(`point_transfers: ${transfersRes.error.message}`);

  const w = walletRes.data as any;
  return {
    balance: Number(w?.balance) || 0,
    totalEarned: Number(w?.total_earned) || 0,
    totalSpent: Number(w?.total_spent) || 0,
    updatedAt: w?.updated_at != null ? Number(w.updated_at) : null,
    history: ((ledgerRes.data ?? []) as any[]).map((r) => ({
      id: Number(r.id),
      delta: Number(r.delta) || 0,
      balanceAfter: Number(r.balance_after) || 0,
      kind: String(r.kind || ''),
      ref: String(r.ref || ''),
      meta: (r.meta && typeof r.meta === 'object' ? r.meta : {}) as Record<string, unknown>,
      at: Number(r.created_at) || 0,
    })),
    transfers: ((transfersRes.data ?? []) as any[]).map((r) => ({
      id: String(r.id),
      from: String(r.from_side || ''),
      to: String(r.to_side || ''),
      points: Number(r.points) || 0,
      gc: Number(r.gc) || 0,
      status: String(r.status || ''),
      at: Number(r.created_at) || 0,
      completedAt: r.completed_at != null ? Number(r.completed_at) : null,
    })),
  };
}

/* =================== conversion RPCs =================== */

export function debitPointsConvert(userId: number, transferId: string, points: number): Promise<WalletRpcResult> {
  return walletRpc('debit_points_convert', {
    p_user_id: userId,
    p_transfer_id: transferId,
    p_points: points,
  });
}

export function completePointsConvert(transferId: string): Promise<WalletRpcResult> {
  return walletRpc('complete_points_convert', { p_transfer_id: transferId });
}

export function refundPointsConvert(transferId: string): Promise<WalletRpcResult> {
  return walletRpc('refund_points_convert', { p_transfer_id: transferId });
}

export function creditPointsInbound(
  transferId: string,
  userId: number,
  points: number,
  gc: number,
): Promise<WalletRpcResult> {
  return walletRpc('credit_points_inbound', {
    p_transfer_id: transferId,
    p_user_id: userId,
    p_points: points,
    p_gc: gc,
  });
}

/* =================== platform → game credit call =================== */

export interface GameUser {
  id: number;
  fullName: string;
  grade: string;
}

export interface GameCreditResult {
  ok: boolean;
  status: number;
  error?: string;
  coins?: number;
  profileId?: string;
  created?: boolean;
  replay?: boolean;
}

/** Signs and sends the GC credit request to the game worker. Never throws. */
export async function creditGameCoins(
  user: GameUser,
  transferId: string,
  points: number,
): Promise<GameCreditResult> {
  const secret = pointsBridgeSecret();
  const origin = gameOrigin();
  if (!secret) return { ok: false, status: 503, error: 'bridge_not_configured' };
  if (!origin) return { ok: false, status: 503, error: 'game_not_configured' };

  const rawBody = JSON.stringify({
    transferId,
    uid: String(user.id),
    points,
    gc: points * GC_PER_POINT,
    name: String(user.fullName || '').slice(0, 80),
    grade: String(user.grade || ''),
  });

  let res: Response;
  try {
    const { ts, sig } = await signPointsRequest(secret, rawBody);
    res = await fetch(`${origin}/api/internal/points/credit-gc`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-points-ts': ts,
        'x-points-sig': sig,
      },
      body: rawBody,
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    console.error('[points] game credit request failed:', (err as Error).message);
    return { ok: false, status: 502, error: 'game_unreachable' };
  }

  const data = (await res.json().catch(() => null)) as any;
  if (!res.ok || !data || data.ok !== true) {
    return {
      ok: false,
      status: res.status || 502,
      error: String(data?.error || 'game_error'),
    };
  }
  return {
    ok: true,
    status: 200,
    coins: Number(data.coins) || 0,
    profileId: data.profileId ? String(data.profileId) : undefined,
    created: !!data.created,
    replay: !!data.replay,
  };
}
