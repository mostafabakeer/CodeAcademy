import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api/client';
import { useLang } from '../i18n';

/**
 * محفظة النقاط: رصيد نقاط الطالب (من الامتحانات فقط) + تحويل النقاط إلى
 * كوينز اللعبة (1 نقطة = 10 كوينز، بدون حد يومي) + سجل آخر العمليات.
 *
 * التحويل بيتنفذ على السيرفر بخطوتين (خصم النقاط ثم إضافة الكوينز في اللعبة)
 * مع إرجاع تلقائي للنقاط لو فشلت اللعبة. مفتاح العملية (idempotencyKey)
 * بيتولّد هنا ويتفضل زي ما هو وقت إعادة المحاولة بعد خطأ شبكة/سيرفر عشان
 * ما يحصلش خصم مزدوج؛ وبيتغيّر لو العملية اتقفلت أو اترجعت.
 */

type WalletTransfer = {
  id: string;
  from: string;
  to: string;
  points: number;
  gc: number;
  status: string;
  at: number;
  completedAt: number | null;
};

type WalletLedgerEntry = {
  id: number;
  delta: number;
  balanceAfter: number;
  kind: string;
  ref: string;
  at: number;
};

type WalletResponse = {
  ok: boolean;
  balance: number;
  totalEarned: number;
  totalSpent: number;
  updatedAt: number | null;
  history: WalletLedgerEntry[];
  transfers: WalletTransfer[];
  rate: { pointsToGc: number; gcToPoints: number };
};

type ConvertResponse = {
  ok: boolean;
  replay?: boolean;
  points?: number;
  gc?: number;
  balance?: number;
  refunded?: boolean;
  game?: { profileId: string | null; coins: number | null; created: boolean; replay: boolean };
};

const MAX_POINTS = 1_000_000;
const DEFAULT_RATE = 10;

function newIdempotencyKey(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function fmtInt(value: number): string {
  return Math.round(Number(value) || 0).toLocaleString('en-US');
}

export default function PointsWallet() {
  const { t, lang } = useLang();
  const [wallet, setWallet] = useState<WalletResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);
  const pendingRef = useRef<{ key: string; points: number } | null>(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const data = await api<WalletResponse>('/api/wallet');
      if (!aliveRef.current) return;
      setWallet(data);
      setFailed(false);
    } catch {
      if (!aliveRef.current) return;
      setFailed(true);
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rate = Number(wallet?.rate?.pointsToGc) > 0 ? Number(wallet?.rate?.pointsToGc) : DEFAULT_RATE;
  const balance = Number(wallet?.balance) || 0;

  const rawAmount = amount.trim();
  const parsedPoints = /^\d+$/.test(rawAmount)
    ? (() => {
        const n = Number(rawAmount);
        return Number.isSafeInteger(n) && n >= 1 && n <= MAX_POINTS ? n : null;
      })()
    : null;
  const cost = parsedPoints !== null ? parsedPoints * rate : 0;
  const canConvert = !busy && !loading && parsedPoints !== null && parsedPoints <= balance;

  const fmtTime = (ms: number | null): string => {
    if (!ms) return '';
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US', { dateStyle: 'short', timeStyle: 'short' });
  };

  const ledgerLabel = (kind: string): string => {
    switch (kind) {
      case 'exam_award':
        return t('profile.walletKindExam');
      case 'convert_out':
        return t('profile.walletKindConvertOut');
      case 'convert_in':
        return t('profile.walletKindConvertIn');
      case 'refund':
        return t('profile.walletKindRefund');
      default:
        return kind;
    }
  };

  const statusLabel = (status: string): string => {
    switch (status) {
      case 'pending':
        return t('profile.walletStatusPending');
      case 'completed':
        return t('profile.walletStatusCompleted');
      case 'refunded':
        return t('profile.walletStatusRefunded');
      case 'failed':
        return t('profile.walletStatusFailed');
      default:
        return status;
    }
  };

  const submit = async () => {
    if (busy) return;
    if (parsedPoints === null) {
      setNotice({ text: t('profile.walletInvalid'), ok: false });
      return;
    }
    if (parsedPoints > balance) {
      setNotice({ text: t('profile.walletInsufficient'), ok: false });
      return;
    }
    if (!pendingRef.current || pendingRef.current.points !== parsedPoints) {
      pendingRef.current = { key: newIdempotencyKey(), points: parsedPoints };
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await api<ConvertResponse>('/api/wallet/convert', {
        method: 'POST',
        body: { points: parsedPoints, idempotencyKey: pendingRef.current.key },
      });
      pendingRef.current = null;
      if (aliveRef.current) {
        setAmount('');
        setNotice({
          text: res.replay
            ? t('profile.walletReplay')
            : t('profile.walletSuccess', {
                points: fmtInt(res.points ?? parsedPoints),
                gc: fmtInt(res.gc ?? parsedPoints * rate),
              }),
          ok: true,
        });
      }
      await load();
    } catch (err) {
      const ae = err instanceof ApiError ? err : null;
      const code = ae?.code || '';
      const data = (ae?.response && typeof ae.response === 'object' ? ae.response : {}) as { refunded?: boolean };
      const refunded = data.refunded === true;
      // Keep the same idempotency key only when the outcome is unknown:
      // a network failure/timeout, or a 5xx where nothing was settled/refunded yet.
      const keepKey = !ae || ae.status === 0 || (ae.status >= 500 && !refunded);
      if (!keepKey) pendingRef.current = null;
      let text: string;
      if (code === 'insufficient_points') text = t('profile.walletInsufficient');
      else if (code === 'invalid_points' || code === 'invalid_transfer') text = t('profile.walletInvalid');
      else if (code === 'game_banned' || code === 'blocked') text = t('profile.walletGameBanned');
      else if (code === 'game_unreachable') {
        text = refunded ? t('profile.walletGameUnreachable') : t('profile.walletRefundPending');
      } else if (code === 'transfer_closed' || code === 'transfer_conflict') {
        text = t('profile.walletTransferClosed');
      } else if (ae && ae.status === 0) text = t('profile.walletOffline');
      else text = t('profile.walletError');
      if (aliveRef.current) setNotice({ text, ok: false });
      void load();
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  };

  const history = (wallet?.history ?? []).slice(0, 10);
  const transfers = (wallet?.transfers ?? []).slice(0, 10);

  return (
    <section className="card-fire rounded-2xl p-5 sm:p-6">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-extrabold">🪙 {t('profile.walletTitle')}</h2>
        <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-bold text-amber-300">
          {t('profile.walletRate', { gc: rate })}
        </span>
      </div>
      <p className="mb-4 text-sm text-gray-500">{t('profile.walletHint')}</p>

      {loading && !wallet ? (
        <p className="text-sm text-gray-400">{t('common.loading')}</p>
      ) : failed && !wallet ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm font-bold text-red-400">{t('profile.walletLoadError')}</p>
          <button
            type="button"
            onClick={() => {
              setFailed(false);
              setLoading(true);
              void load();
            }}
            className="rounded-xl border border-ink-600 bg-ink-900 px-4 py-2 text-sm font-bold text-gray-300 transition hover:bg-ink-800"
          >
            {t('profile.walletRetry')}
          </button>
        </div>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-1 gap-2 min-[400px]:grid-cols-3 min-[400px]:gap-3">
            <div className="min-w-0 rounded-xl border border-amber-500/30 bg-ink-900 p-3">
              <div className="text-xs text-gray-500">{t('profile.walletBalance')}</div>
              <div className="break-words text-lg font-black text-amber-300 sm:text-xl">{fmtInt(balance)}</div>
            </div>
            <div className="min-w-0 rounded-xl border border-ink-600 bg-ink-900 p-3">
              <div className="text-xs text-gray-500">{t('profile.walletEarned')}</div>
              <div className="break-words text-lg font-black text-gray-100 sm:text-xl">{fmtInt(wallet?.totalEarned ?? 0)}</div>
            </div>
            <div className="min-w-0 rounded-xl border border-ink-600 bg-ink-900 p-3">
              <div className="text-xs text-gray-500">{t('profile.walletSpent')}</div>
              <div className="break-words text-lg font-black text-gray-100 sm:text-xl">{fmtInt(wallet?.totalSpent ?? 0)}</div>
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="flex-1">
              <span className="mb-1 block text-xs font-bold text-gray-400">{t('profile.walletPointsLabel')}</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_POINTS}
                step={1}
                value={amount}
                disabled={busy}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setNotice(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && canConvert) void submit();
                }}
                placeholder="1"
                className="w-full rounded-xl border border-ink-600 bg-ink-900 px-3 py-2.5 font-bold text-gray-100 outline-none transition focus:border-fire-500/60 disabled:opacity-60"
              />
            </label>
            <button
              type="button"
              disabled={!canConvert}
              onClick={() => void submit()}
              className="btn-fire rounded-xl px-5 py-2.5 text-sm font-extrabold text-white disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? t('profile.walletConverting') : t('profile.walletConvert')}
            </button>
          </div>
          <p className="mt-2 text-xs text-gray-400">
            {parsedPoints !== null ? t('profile.walletCost', { gc: fmtInt(cost) }) : t('profile.walletCostHint')}
          </p>

          {notice && (
            <p className={`mt-2 text-sm font-bold ${notice.ok ? 'text-emerald-400' : 'text-red-400'}`} role="status">
              {notice.text}
            </p>
          )}

          <div className="mt-5 border-t border-ink-700 pt-4">
            <h3 className="mb-2 text-sm font-extrabold">{t('profile.walletHistory')}</h3>
            {history.length === 0 ? (
              <p className="text-sm text-gray-500">{t('profile.walletEmpty')}</p>
            ) : (
              <ul className="space-y-2">
                {history.map((row) => (
                  <li
                    key={row.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-ink-600 bg-ink-900 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-gray-100">{ledgerLabel(row.kind)}</div>
                      <div className="text-xs text-gray-500">{fmtTime(row.at)}</div>
                    </div>
                    <div className="shrink-0 text-end">
                      <div
                        dir="ltr"
                        className={`text-sm font-black ${row.delta > 0 ? 'text-emerald-400' : 'text-amber-300'}`}
                      >
                        {row.delta > 0 ? `+${fmtInt(row.delta)}` : fmtInt(row.delta)}
                      </div>
                      <div className="text-xs text-gray-500">
                        {t('profile.walletBalanceAfter', { value: fmtInt(row.balanceAfter) })}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="mt-5 border-t border-ink-700 pt-4">
            <h3 className="mb-2 text-sm font-extrabold">{t('profile.walletTransfers')}</h3>
            {transfers.length === 0 ? (
              <p className="text-sm text-gray-500">{t('profile.walletEmpty')}</p>
            ) : (
              <ul className="space-y-2">
                {transfers.map((tr) => {
                  const outgoing = tr.from === 'platform';
                  return (
                    <li
                      key={tr.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-ink-600 bg-ink-900 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-gray-100">
                          {outgoing ? t('profile.walletFromPlatform') : t('profile.walletFromGame')}
                        </div>
                        <div className="text-xs text-gray-500">{fmtTime(tr.completedAt ?? tr.at)}</div>
                      </div>
                      <div className="shrink-0 text-end">
                        <div dir="ltr" className={`text-sm font-black ${outgoing ? 'text-amber-300' : 'text-emerald-400'}`}>
                          {outgoing ? `+${fmtInt(tr.gc)} GC` : `+${fmtInt(tr.points)} pt`}
                        </div>
                        <div className="text-xs text-gray-500">{statusLabel(tr.status)}</div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
