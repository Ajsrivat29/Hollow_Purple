import { Check, X } from "lucide-react";

import { cn } from "@/components/ui";
import { groupFeatures, type PlaceFeature } from "@/lib/features";

/**
 * Practical facts a visitor would otherwise phone to ask: can I get in with a wheelchair, may I bring
 * my dog, do they take cards. Shown only when the listing states them, and says where they came from.
 */
export function GoodToKnow({ features, sample }: { features: PlaceFeature[]; sample: boolean }) {
  return (
    <>
      <div className="space-y-4">
        {groupFeatures(features).map((group) => (
          <div key={group.id}>
            <h4 className="mb-1.5 text-[12px] font-medium text-muted">{group.title}</h4>
            <ul className="flex flex-wrap gap-1.5">
              {group.items.map((item) => (
                <li
                  key={item.id}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px]",
                    item.yes ? "border-line bg-surface-2 text-fg" : "border-line-strong bg-surface text-danger",
                  )}
                >
                  {item.yes ? <Check className="size-3.5 shrink-0 text-accent" aria-hidden="true" /> : <X className="size-3.5 shrink-0" aria-hidden="true" />}
                  {item.label}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-muted">
        {sample ? "Fictional details for the demo." : "Added by OpenStreetMap volunteers, so it may be incomplete or out of date."}{" "}
        Something not listed may still be available. Call to check anything important.
      </p>
    </>
  );
}
