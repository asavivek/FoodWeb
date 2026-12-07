import { Link } from 'react-router-dom';
import { UtensilsCrossed } from 'lucide-react';

export function Logo({ to = '/', dark = false, subtitle = '' }) {
  return (
    <Link to={to} className="inline-flex items-center gap-2.5 group focus:outline-none">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-white shadow-sm transition-transform group-hover:scale-105">
        <UtensilsCrossed className="h-5 w-5" />
      </div>
      <div className="flex flex-col leading-none">
        <span
          className={`font-display text-xl font-extrabold tracking-tight ${
            dark ? 'text-white' : 'text-charcoal'
          }`}
        >
          Food<span className="text-primary">Web</span>
        </span>
        {subtitle && (
          <span
            className={`mt-0.5 text-[10px] font-semibold uppercase tracking-wider ${
              dark ? 'text-stone-400' : 'text-stone-500'
            }`}
          >
            {subtitle}
          </span>
        )}
      </div>
    </Link>
  );
}
