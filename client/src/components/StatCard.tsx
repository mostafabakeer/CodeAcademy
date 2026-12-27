import type { ReactNode } from 'react';
import { motion } from 'motion/react';

export default function StatCard({ icon, label, value, delay = 0 }: { icon: ReactNode; label: string; value: string | number; delay?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay, duration: 0.4, ease: 'easeOut' }}
      className="card-fire card-fire-hover flex min-w-0 items-center gap-2.5 rounded-2xl p-3 sm:gap-4 sm:p-4"
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-fire-600 to-ember-500 text-base text-white shadow-lg shadow-fire-900/40 sm:h-12 sm:w-12 sm:text-xl">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[11px] font-medium text-gray-400 sm:text-xs">{label}</div>
        <div className="break-words text-lg font-extrabold text-fire-gradient sm:text-2xl">{value}</div>
      </div>
    </motion.div>
  );
}
