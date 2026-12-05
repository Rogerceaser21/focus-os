import { useRef, useState } from 'react';
import { format } from 'date-fns';
import { Calendar, Clock, ExternalLink, Image, Pencil } from 'lucide-react';
import { DialogTitle } from '@/components/ui/dialog';
import { TouchDialog, TouchDialogContent } from '@/components/ui/touch-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { LinkifiedText } from '@/components/LinkifiedText';
import { ImageViewer } from '@/components/ImageViewer';
import { useTimer } from '@/hooks/useTimer';
import { parseLinks } from '@/lib/utils';
import { getImageDisplayUrl } from '@/lib/taskImageStorage';
import { MAX_TASK_IMAGES, toastTaskImageCap } from '@/lib/taskImageAttach';
import { priorityColors, statusColors } from '@/lib/taskChipStyles';
import type { Project, Task } from '@/types/task';

/**
 * PHONE READ VIEW (Stage 4, 2026-12-05). Igor, 2026-12-01: "when in mobile view... it opens in that
 * edit view which is pretty inflexible and doesn't look good". Below 768 px one tap on a task opens
 * THIS, a bottom sheet that reads the task: full title, the card's chips, the whole description with
 * live links, the photos, "Add photo" and "Edit" (which hands over to the existing Edit form).
 * Built from the approved mock-up (handoff/mockups/task-experience-2026-12-01/build/sceneB.js,
 * openSheet), Calm register.
 *
 * Laws it is written against:
 *  - Surface: the house TouchDialog, the same primitive and the same mount path as the phone Edit
 *    form (.lg-editsheet). On a phone it is non-modal (no react-remove-scroll, so long-press text
 *    selection works), with its own dim, the refcounted body lock and own-dim-only dismiss. Nothing
 *    is forceMount-ed.
 *  - iOS white-flash law: the panel's in/out motion is the SAME sanctioned mechanism the Edit form
 *    uses, a transform-only CSS keyframe keyed on Radix's data-state (see .lg-readsheet in
 *    index.css); Radix Presence waits for the out keyframe before it unmounts. No visibility:hidden.
 *  - Render phase: the task shown is the host's LIVE task, looked up by id during render; nothing is
 *    snapshotted, so a photo added here shows at once and a deleted task closes the sheet.
 *  - The drag-to-close gesture writes the panel's transform straight from its pointer handlers (a
 *    gesture, not a render correction) and hands its last offset to the out keyframe through
 *    --read-drag, so a release past the line slides on down from where the finger left it.
 */

interface TaskReadSheetProps {
  /** The live task (host state), or null when the sheet has nothing to show. */
  task: Task | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Close the read view and open the existing Edit form for this task. */
  onEdit: (task: Task) => void;
  /** Images-only attach (law 2). Resolves when the queued attach is done. Omitted = no Add photo. */
  onAddPhotos?: (task: Task, files: File[]) => Promise<void>;
  projects?: Project[];
  /** Passed to TouchDialog: fires once the sheet and its dim have fully left the screen. */
  onExitComplete?: () => void;
  /** Host state: a read-view photo upload is in flight (from the accepted file until its save has
   *  finished or failed). Drives "Uploading..." and disables Add photo AND Edit: an Edit form opened
   *  mid-upload made the attach queue's pane-open gate delete the photo (skeptic, 2026-12-05). */
  uploading?: boolean;
}

/** Over this many px, or a flick, a drag of the handle closes the sheet (mock-up value). */
const DRAG_CLOSE_PX = 110;

const ReadBody = ({
  task,
  onEdit,
  onAddPhotos,
  projects,
  onViewer,
  uploading: hostUploading,
}: {
  task: Task;
  onEdit: (task: Task) => void;
  onAddPhotos?: (task: Task, files: File[]) => Promise<void>;
  projects: Project[];
  onViewer: (index: number) => void;
  uploading: boolean;
}) => {
  const { displaySeconds, formatTime } = useTimer(task.timer);
  const [localUploading, setUploading] = useState(false);
  const uploading = hostUploading || localUploading;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const images = task.images ?? [];
  const links = parseLinks(task.description ?? '').filter((p) => p.type === 'link');
  const project = task.projectId ? projects.find((p) => p.id === task.projectId) : undefined;
  // Received shared tasks are locked for photos, the same rule the list paste/drop uses.
  const canAddPhoto = !!onAddPhotos && !task.assignedToEmail;

  const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).filter((f) => f.type.indexOf('image') !== -1);
    e.target.value = '';
    if (!files.length || !onAddPhotos) return;
    setUploading(true);
    try {
      await onAddPhotos(task, files);
    } finally {
      setUploading(false);
    }
  };

  let i = 1; // 0 is the title row
  const item = () => ({ 'data-read-item': '', style: { ['--i' as string]: i++ } as React.CSSProperties });

  return (
    <>
      {/* Chips: the card's own chip pieces (Badge + the shared colour maps + the meta chip classes),
          read-only here; changing them is the Edit form's job. */}
      <div {...item()} className="flex items-center gap-2 flex-wrap" data-read-chips>
        <Badge variant="outline" className={`${priorityColors[task.priority]} text-xs`}>{task.priority}</Badge>
        <Badge className={`${statusColors[task.status]} text-xs`}>{task.status}</Badge>
        <span className="flex items-center gap-1 text-xs text-muted-foreground border border-border rounded px-2 py-1">
          <Calendar className="w-3 h-3" />
          <span>{task.dueDate ? format(new Date(task.dueDate), 'MMM d') : 'no date'}</span>
        </span>
        <span className="flex items-center gap-1 text-xs text-muted-foreground border border-border rounded px-2 py-1">
          <Clock className="w-3 h-3" />
          <span className="font-mono">{formatTime(displaySeconds, false)}</span>
        </span>
        {project && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground min-w-0">
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: project.color }} />
            <span className="truncate max-w-[160px]">{project.name}</span>
          </span>
        )}
      </div>

      <div
        data-read-scroll
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain -mx-1 px-1 pb-2"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <div {...item()}>
          {task.description ? (
            <p className="text-sm text-foreground/90 whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed select-text">
              <LinkifiedText text={task.description} />
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">No description.</p>
          )}
        </div>

        {links.length > 0 && (
          <div {...item()} className="flex flex-wrap gap-1.5 mt-3" data-read-links>
            {links.map((l, k) => {
              let label = l.content;
              try { label = new URL(l.href).hostname.replace(/^www\./, ''); } catch { /* keep raw */ }
              return (
                <a
                  key={k}
                  href={l.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 max-w-[220px] rounded-full bg-primary/10 text-primary border border-primary/30 px-2 py-0.5 text-xs hover:bg-primary/20 transition-colors"
                  title={l.href}
                >
                  <ExternalLink className="w-3 h-3 shrink-0" />
                  <span className="truncate">{label}</span>
                </a>
              );
            })}
          </div>
        )}

        <div {...item()} className="mt-4">
          <div className="text-sm font-medium leading-none mb-2">Photos ({images.length})</div>
          {images.length ? (
            <div className="grid grid-cols-2 gap-2">
              {images.map((src, k) => (
                <img
                  key={src}
                  data-read-photo
                  src={getImageDisplayUrl(src)}
                  alt={`Photo ${k + 1}`}
                  className="w-full h-24 object-cover rounded border cursor-pointer hover:opacity-80 transition-opacity"
                  onClick={() => onViewer(k)}
                />
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">No photos yet.</p>
          )}
        </div>
      </div>

      {/* Footer: the Edit form's own footer classes and button variants; stays on screen while the
          body scrolls. */}
      <div {...item()} className="flex items-center justify-end gap-2 pt-3 border-t border-border/50 flex-shrink-0" data-read-footer>
        {canAddPhoto && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              data-read-photo-input
              onChange={handleFiles}
            />
            <Button
              type="button"
              variant="outline"
              className="mr-auto gap-1.5"
              disabled={uploading}
              onClick={() => {
                // At the cap the app's own cap message answers, never a silent disabled button.
                if (images.length >= MAX_TASK_IMAGES) { toastTaskImageCap(); return; }
                fileInputRef.current?.click();
              }}
            >
              <Image className="h-4 w-4" />
              {uploading ? 'Uploading...' : 'Add photo'}
            </Button>
          </>
        )}
        <Button type="button" className="gap-1.5" disabled={uploading} onClick={() => onEdit(task)}>
          <Pencil className="h-4 w-4" />
          Edit
        </Button>
      </div>
    </>
  );
};

export const TaskReadSheet = ({ task, open, onOpenChange, onEdit, onAddPhotos, projects = [], onExitComplete, uploading = false }: TaskReadSheetProps) => {
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ y: number; t: number; dy: number; id: number } | null>(null);

  const onDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, a')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragRef.current = { y: e.clientY, t: performance.now(), dy: 0, id: e.pointerId };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  };
  const onDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const el = contentRef.current;
    if (!d || !el || e.pointerId !== d.id) return;
    d.dy = Math.max(0, e.clientY - d.y);
    el.style.transition = 'none';
    el.style.transform = `translateY(${d.dy}px)`;
  };
  const onDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const el = contentRef.current;
    dragRef.current = null;
    if (!d || !el || e.pointerId !== d.id) return;
    const v = d.dy / Math.max(1, performance.now() - d.t);
    if (d.dy > DRAG_CLOSE_PX || (v > 0.6 && d.dy > 30)) {
      el.style.setProperty('--read-drag', `${d.dy}px`);
      onOpenChange(false);
      return;
    }
    // spring back
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.style.transition = reduce ? 'none' : 'transform 450ms cubic-bezier(0.34, 1.56, 0.64, 1)';
    el.style.transform = '';
  };
  const dragHandlers = {
    onPointerDown: onDragStart,
    onPointerMove: onDragMove,
    onPointerUp: onDragEnd,
    onPointerCancel: onDragEnd,
  };

  const images = task?.images ?? [];

  return (
    <>
      <TouchDialog open={open} onOpenChange={onOpenChange} onExitComplete={onExitComplete}>
        <TouchDialogContent
          ref={contentRef}
          data-task-read-sheet
          aria-describedby={undefined}
          className="lg-readsheet flex flex-col gap-3 w-full max-w-none left-0 right-0 bottom-0 top-auto translate-x-0 translate-y-0 px-[18px] pt-2 sm:rounded-none"
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => { if (viewerIndex !== null) e.preventDefault(); }}
        >
          <div data-read-handle className="lg-readsheet-grab py-1.5 -mt-1 cursor-grab" {...dragHandlers}>
            <div className="mx-auto w-10 h-[5px] rounded-full bg-foreground/20" />
          </div>
          <div data-read-item data-read-titlerow className="lg-readsheet-grab flex items-start gap-2.5 pr-9" style={{ ['--i' as string]: 0 } as React.CSSProperties} {...dragHandlers}>
            <DialogTitle className="text-lg font-semibold leading-snug break-words [overflow-wrap:anywhere] select-text">
              {task?.title ?? ''}
            </DialogTitle>
          </div>
          {task && (
            <ReadBody
              task={task}
              onEdit={onEdit}
              onAddPhotos={onAddPhotos}
              projects={projects}
              onViewer={setViewerIndex}
              uploading={uploading}
            />
          )}
        </TouchDialogContent>
      </TouchDialog>
      {viewerIndex !== null && images.length > 0 && (
        <ImageViewer
          images={images.map(getImageDisplayUrl)}
          currentIndex={Math.min(viewerIndex, images.length - 1)}
          onClose={() => setViewerIndex(null)}
          onNavigate={setViewerIndex}
        />
      )}
    </>
  );
};
