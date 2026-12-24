"use client";

import { Dialog } from "@/components/ui/Dialog";
import { SHORTCUT_GROUPS } from "@/lib/shortcuts";

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog
      title="키보드 단축키"
      description="한글 입력 상태에서도 그대로 동작합니다."
      onClose={onClose}
    >
      <div className="grid gap-x-10 gap-y-7 sm:grid-cols-2">
        {SHORTCUT_GROUPS.map((group) => (
          <section
            key={group.title}
            className={group.items.length > 6 ? "sm:row-span-2" : undefined}
          >
            <h3 className="mb-1 text-[13px] font-semibold text-ink">
              {group.title}
            </h3>
            <dl className="divide-y divide-hairline">
              {group.items.map((item) => (
                <div
                  key={item.description}
                  className="flex items-center justify-between gap-4 py-2"
                >
                  <dt className="text-[13px] text-ink-soft">
                    {item.description}
                  </dt>
                  <dd className="flex shrink-0 items-center gap-1">
                    {item.keys.map((key) => (
                      <kbd
                        key={key}
                        className="min-w-6 rounded-[2px] border border-hairline-strong bg-sheet-muted px-1.5 py-0.5 text-center font-sans text-xs font-semibold text-ink"
                      >
                        {key}
                      </kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
