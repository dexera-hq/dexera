import ArrowLeft01Icon from "@hugeicons/core-free-icons/ArrowLeft01Icon";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import { HugeiconsIcon } from "@hugeicons/react";

import { Button } from "@/components/beui/button";
import { m } from "@/lib/i18n";

export function AdminPagination({
  page,
  pageSize,
  pageCount,
  total,
  loading,
  setPage,
}: {
  page: number;
  pageSize: number;
  pageCount: number;
  total: number;
  loading: boolean;
  setPage: (page: number) => void;
}) {
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = total === 0 ? 0 : Math.min(page * pageSize, total);

  return (
    <footer className="flex flex-col gap-3 border-t border-[var(--waitlist-border)] px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between lg:px-6">
      <p className="text-xs text-muted-foreground">{m.admin_record_range({ start, end, total })}</p>
      <nav aria-label={m.admin_pagination()} className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={loading || page <= 1 || pageCount === 0}
          onClick={() => setPage(page - 1)}
          className="px-2 sm:px-3"
        >
          <HugeiconsIcon icon={ArrowLeft01Icon} className="size-4" />
          <span className="hidden sm:inline">{m.admin_previous()}</span>
        </Button>
        {paginationItems(page, pageCount).map((item, index) =>
          item === "ellipsis" ? (
            <span
              key={`ellipsis-${index}`}
              aria-hidden="true"
              className="flex size-8 items-center justify-center text-xs text-muted-foreground"
            >
              …
            </span>
          ) : (
            <Button
              key={item}
              type="button"
              variant={item === page ? "primary" : "ghost"}
              size="icon"
              aria-label={m.admin_page_number({ page: item })}
              aria-current={item === page ? "page" : undefined}
              disabled={loading}
              onClick={() => setPage(item)}
              className="size-8 text-xs"
            >
              {item}
            </Button>
          ),
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={loading || page >= pageCount || pageCount === 0}
          onClick={() => setPage(page + 1)}
          className="px-2 sm:px-3"
        >
          <span className="hidden sm:inline">{m.admin_next()}</span>
          <HugeiconsIcon icon={ArrowRight01Icon} className="size-4" />
        </Button>
      </nav>
    </footer>
  );
}

export function paginationItems(page: number, pageCount: number) {
  if (pageCount <= 0) return [];
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, index) => index + 1);
  const visible = [...new Set([1, page - 1, page, page + 1, pageCount])]
    .filter((item) => item >= 1 && item <= pageCount)
    .sort((a, b) => a - b);
  const result: Array<number | "ellipsis"> = [];
  for (const item of visible) {
    const previous = result.at(-1);
    if (previous !== undefined && previous !== "ellipsis" && item - previous > 1) {
      result.push("ellipsis");
    }
    result.push(item);
  }
  return result;
}
