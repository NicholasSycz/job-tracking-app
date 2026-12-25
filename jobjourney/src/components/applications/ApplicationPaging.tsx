import React, { useEffect, useRef } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';

export const TILE_BATCH = 12;
const ROW_OPTIONS = [10, 25, 50, 100];

export function savedPageSize() {
  const size = Number(localStorage.getItem('applications_page_size'));
  return ROW_OPTIONS.includes(size) ? size : ROW_OPTIONS[0];
}

interface PagingProps {
  page: number;
  total: number;
  onPageChange: (page: number) => void;
}

interface ListProps extends PagingProps {
  size: number;
  onSizeChange: (size: number) => void;
}

export function ListPagination({ page, total, size, onPageChange, onSizeChange }: ListProps) {
  if (total <= ROW_OPTIONS[0]) return null;
  const last = Math.ceil(total / size);
  const start = (page - 1) * size + 1;
  // Always keep both ends accessible, even with hundreds of pages.
  const firstNeighbor = Math.max(2, Math.min(page - 1, last - 3));
  const pages = last <= 7
    ? Array.from({ length: last }, (_, i) => i + 1)
    : [1, firstNeighbor, firstNeighbor + 1, firstNeighbor + 2, last];

  return (
    <nav className="list-pagination" aria-label="Application pages">
      <span role="status" aria-atomic="true">
        <strong>{start}–{Math.min(page * size, total)}</strong> of {total} applications
      </span>
      <label>
        Rows per page
        <select value={size} onChange={e => onSizeChange(Number(e.target.value))}>
          {ROW_OPTIONS.map(n => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      {last > 1 && (
        <div className="page-numbers">
          <button aria-label="Previous page" disabled={page === 1} onClick={() => onPageChange(page - 1)}>
            <ChevronLeft size={16} />
          </button>
          {pages.map((n, i) => (
            <React.Fragment key={n}>
              {i > 0 && n > pages[i - 1] + 1 && <span aria-hidden="true">…</span>}
              <button aria-current={page === n ? 'page' : undefined} aria-label={'Page ' + n}
                onClick={() => onPageChange(n)}>{n}</button>
            </React.Fragment>
          ))}
          <button aria-label="Next page" disabled={page === last} onClick={() => onPageChange(page + 1)}>
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </nav>
  );
}

export function TileLoader({ page, total, onPageChange }: PagingProps) {
  const button = useRef<HTMLButtonElement>(null);
  const shown = Math.min(page * TILE_BATCH, total);
  const hasMore = shown < total;

  useEffect(() => {
    const target = button.current;
    if (!target || !hasMore || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        onPageChange(page + 1);
      }
    }, { root: target.closest('main'), rootMargin: '0px 0px 320px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, page, onPageChange]);

  if (total <= TILE_BATCH) return null;
  return (
    <div className="tile-loader">
      <span role="status" aria-atomic="true">{shown} of {total} applications</span>
      {hasMore && (
        <button ref={button} onClick={() => onPageChange(page + 1)}>
          Load more <ChevronDown size={16} />
        </button>
      )}
    </div>
  );
}
