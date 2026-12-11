import { useEffect, useState, useSyncExternalStore } from 'react';
import { History } from 'lucide-react';
import { formatDistanceToNowStrict } from 'date-fns';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  discardDraft,
  getDraftListSnapshot,
  refreshDraftList,
  subscribeDraftList,
  type DraftItem,
} from '@/lib/taskDrafts';

const MAX_SHOWN = 10;

interface Props {
  projects: { id: string; name: string; color: string }[];
  onRestore: (draft: DraftItem) => void;
  /** row = the desktop search row (compacts with the column); onebar = the phone one-bar's line. */
  variant: 'row' | 'onebar';
}

const labelOf = (d: DraftItem) => {
  const t = d.title.trim();
  if (t) return t;
  const words = d.description.trim().split(/\s+/).slice(0, 8).join(' ');
  return words.length < d.description.trim().length ? `${words}…` : words;
};

/**
 * "Unsaved draft (n)" beside + Add Task (A2, 2026-12-10). Shown only when there is at least one
 * draft to offer (see src/lib/taskDrafts.ts for what is never offered). Click: a small list, newest
 * first, with Restore and Discard per draft. Look: the house pill (.lg-btn) and the share-status
 * popover's list (ShareStatusPopover), nothing new, except the list's fill is the popover colour at
 * full strength (.lg-drafts-list in index.css) so the task rows behind never show through.
 */
export function UnsavedDraftsButton({ projects, onRestore, variant }: Props) {
  const snap = useSyncExternalStore(subscribeDraftList, getDraftListSnapshot, getDraftListSnapshot);
  const [open, setOpen] = useState(false);

  useEffect(() => { void refreshDraftList(); }, []);

  const n = snap.count;
  // Derived during render: an empty list is never left open.
  if (n === 0 && open) setOpen(false);
  if (n === 0) return null;

  const label = `Unsaved draft (${n})`;
  const projectOf = (id: string | null) => (id ? projects.find((p) => p.id === id) : undefined);

  const popover = (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          className={`lg-btn shrink-0 lg-drafts-btn${variant === 'onebar' ? ' lg-drafts-btn-onebar' : ''}`}
          data-testid="unsaved-drafts-button"
        >
          <History className="h-3.5 w-3.5 shrink-0" />
          <span className="lg-drafts-words">Unsaved draft </span>
          <span>({n})</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" side="bottom" className="w-96 max-w-[calc(100vw-24px)] p-3 z-[130] bg-popover lg-drafts-list" data-testid="draft-list">
        <div className="space-y-2">
          <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            Unsaved {n === 1 ? 'draft' : 'drafts'}
          </h4>
          <div className="space-y-1.5 max-h-72 overflow-y-auto">
            {snap.items.slice(0, MAX_SHOWN).map((d) => {
              const project = projectOf(d.projectId);
              return (
                <div key={d.id} data-testid="draft-row" className="py-1.5 px-2 rounded-md bg-muted/30 flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-foreground truncate">{labelOf(d)}</p>
                    <p className="text-[10px] text-muted-foreground truncate flex items-center gap-1">
                      {project && (
                        <>
                          <span className="inline-block w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: project.color }} />
                          <span className="truncate">{project.name}</span>
                          <span aria-hidden>·</span>
                        </>
                      )}
                      <span className="shrink-0">{formatDistanceToNowStrict(d.updatedAt, { addSuffix: true })}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    className="lg-btn acc lg-btn-sm shrink-0"
                    onClick={() => { setOpen(false); onRestore(d); }}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    className="lg-btn lg-btn-sm shrink-0"
                    onClick={() => discardDraft(d.id)}
                  >
                    Discard
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
  if (variant === 'onebar') {
    return <div className="lg:hidden flex justify-end shrink-0 lg-drafts-line" data-testid="unsaved-drafts-line">{popover}</div>;
  }
  return popover;
}
