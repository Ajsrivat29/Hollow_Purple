"use client";

import { CalendarClock, X } from "lucide-react";

import { Sheet } from "@/components/Sheet";
import { inputClass, primaryButton, secondaryButton } from "@/components/builder/fields";
import { parseVisitTime, VISIT_DAYS } from "@/lib/visit-time";

export function VisitTimePicker({ open, value, onClose, onSelect }: {
  open: boolean; value?: string; onClose: () => void; onSelect: (value?: string) => void;
}) {
  const [day, time] = (value ?? "5-11:00").split("-");
  return (
    <Sheet open={open} onClose={onClose} labelledBy="visit-time-title">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-6 sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div className="rounded-2xl bg-accent-soft p-3 text-accent"><CalendarClock className="size-5" aria-hidden="true" /></div>
          <button type="button" onClick={onClose} aria-label="Close visit time" className="rounded-full border border-line p-2 text-muted hover:text-fg">
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <h2 id="visit-time-title" className="mt-5 font-display text-3xl text-fg">When are you going?</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">Find businesses open during their regular New Jersey hours. Holiday hours can vary.</p>
        <form className="mt-6 space-y-5" key={value ?? "default"} onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const selection = `${fields.get("day")}-${fields.get("time")}`;
          if (parseVisitTime(selection)) onSelect(selection);
        }}>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-2 text-sm font-medium"><span className="block">Day</span>
              <select data-autofocus name="day" defaultValue={day} className={inputClass}>
                {VISIT_DAYS.map((label, index) => <option key={label} value={index}>{label}</option>)}
              </select>
            </label>
            <label className="space-y-2 text-sm font-medium"><span className="block">Time</span>
              <input type="time" name="time" defaultValue={time} required className={inputClass} />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primaryButton}>Show open businesses</button>
            {value && <button type="button" className={secondaryButton} onClick={() => onSelect()}>Clear time</button>}
          </div>
        </form>
      </div>
    </Sheet>
  );
}
