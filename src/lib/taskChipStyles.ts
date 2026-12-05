/* The task card's chip colours, one home (Stage 4, 2026-12-05). The list card (TaskListItem) and
   the phone read view (TaskReadSheet) both draw their priority and status chips from these, so the
   read view's chips are the card's chips, not a look-alike. */
export const priorityColors = {
  low: 'bg-secondary/70 text-foreground border-border',
  medium: 'bg-accent/20 text-foreground border-accent/30',
  high: 'bg-primary/15 text-foreground border-primary/25',
  urgent: 'bg-destructive/15 text-foreground border-destructive/25',
} as const;

export const statusColors = {
  todo: 'bg-muted text-foreground border-border',
  'in-progress': 'bg-primary/15 text-foreground border-primary/25',
  completed: 'bg-secondary text-foreground border-border',
} as const;
