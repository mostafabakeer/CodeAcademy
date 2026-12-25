// ============================================================
// تشخيص الشبكة: لافتة نصية للـ HUD + لوحة تفاصيل اختيارية (?debug أو ?netdebug).
// ============================================================

/** لافتة قصيرة تظهر في شريط الـ HUD مكان علامة الاتصال. */
export function formatNetLabel(status) {
  if (!status) return '';
  if (status.closedReason) {
    const why = {
      budget: 'السيرفر في وضع توفير مؤقت',
      banned: 'الحساب موقوف',
      session_end: 'انتهت الجلسة',
      replaced: 'دخلت من جهاز/تبويب تاني',
    }[status.closedReason];
    return why ? `⚠ ${why}` : `⚠ ${status.closedReason}`;
  }
  if (status.mode === 'connecting') return '⏳ جاري الاتصال بالسيرفر...';
  if (status.mode === 'joining') return '⏳ جاري الدخول للعالم...';
  if (status.mode === 'reconnecting') return '⚠ انقطاع مؤقت — جاري إعادة الاتصال...';
  if (status.queue > 0) return `⏳ في قائمة الانتظار (#${status.queue})`;
  const m = status.metrics || {};
  const parts = [`🟢 مباشر ${status.direct}`];
  if (status.relay > 0) parts.push(`relay ${status.relay}`);
  parts.push(`مجموعة ${status.group}`);
  if (m.rttMs != null) parts.push(`RTT ${m.rttMs}ms`);
  return parts.join(' · ');
}

/** تفاصيل كاملة تُستخدم في اللوحة التشخيصية و window.__net. */
export function netStatusDetails(status) {
  if (!status) return null;
  const m = status.metrics || {};
  return {
    mode: status.mode,
    selfId: status.selfId,
    ws: status.wsOpen ? 'open' : 'closed',
    queue: status.queue,
    direct: status.direct,
    relay: status.relay,
    group: status.group,
    members: status.members,
    online: status.onlineCount,
    rttMs: m.rttMs,
    rxRate: m.rxRate,
    txRate: m.txRate,
    rxBytes: m.rxBytes,
    txBytes: m.txBytes,
    signalTx: m.signalTx,
    signalRx: m.signalRx,
    relayTx: m.relayTx,
    relayRx: m.relayRx,
    failures: m.failures,
    reconnects: m.reconnects,
    uptimeSec: m.uptimeSec,
  };
}

function debugEnabled() {
  if (typeof window === 'undefined') return false;
  try {
    const qs = new URLSearchParams(window.location.search || '');
    if (qs.has('debug') || qs.has('netdebug')) return true;
    return window.localStorage && window.localStorage.getItem('drcNetDebug') === '1';
  } catch {
    return false;
  }
}

/** يضيف لوحة صغيرة فوق الشاشة (تظهر فقط مع ?debug أو ?netdebug أو drcNetDebug=1). */
export function mountNetDiagnostics(manager) {
  if (typeof document === 'undefined' || !manager || !debugEnabled()) return null;
  let box = document.getElementById('net-debug');
  if (!box) {
    box = document.createElement('pre');
    box.id = 'net-debug';
    box.dir = 'ltr';
    box.style.cssText = [
      'position:fixed', 'left:8px', 'bottom:8px', 'z-index:9999',
      'margin:0', 'padding:8px 10px', 'max-width:300px',
      'background:rgba(4,8,18,0.82)', 'color:#7dd3fc',
      'border:1px solid rgba(56,189,248,0.35)', 'border-radius:8px',
      'font:11px/1.45 ui-monospace,Consolas,monospace', 'white-space:pre-wrap',
      'pointer-events:none', 'direction:ltr', 'text-align:left',
    ].join(';');
    document.body.appendChild(box);
  }
  const update = () => {
    const s = manager.status();
    const d = netStatusDetails(s);
    const peers = [];
    try {
      for (const [id, pc] of manager.peers) {
        peers.push(`  ${String(id).slice(0, 10)} ${pc.state} m:${pc.moveOpen ? 1 : 0} e:${pc.eventOpen ? 1 : 0}${pc.initiator ? ' (out)' : ''}`);
      }
      for (const id of manager.relayPeers) peers.push(`  ${String(id).slice(0, 10)} relay`);
    } catch { /* ignore */ }
    box.textContent =
      `NET ${d.mode} ws:${d.ws} self:${String(d.selfId || '-').slice(0, 10)} q:${d.queue}\n` +
      `direct:${d.direct} relay:${d.relay} group:${d.group} members:${d.members} online:${d.online}\n` +
      `rtt:${d.rttMs ?? '-'}ms rx:${d.rxRate}/s tx:${d.txRate}/s\n` +
      `sig ${d.signalTx}/${d.signalRx} rly ${d.relayTx}/${d.relayRx} fail:${d.failures} rec:${d.reconnects}\n` +
      `up:${d.uptimeSec}s` +
      (peers.length ? '\n' + peers.join('\n') : '');
  };
  update();
  const timer = setInterval(update, 500);
  return () => clearInterval(timer);
}
