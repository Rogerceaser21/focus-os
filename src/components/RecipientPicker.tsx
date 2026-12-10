import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { searchDirectory, type DirectoryPerson } from '@/lib/directorySearch';
import { addAddresses, isValidEmail, MAX_RECIPIENTS, splitAddresses } from '@/lib/recipientChips';

export interface RecipientPickerHandle {
  /** Turns the text still in the box into chips. Returns the final list, or null when the
   *  leftover text is not a valid address (the field then shows its own error). */
  finalize: () => string[] | null;
  focus: () => void;
  /** True while the suggestion list is showing (Escape should close it, not the dialog). */
  isListOpen: () => boolean;
}

interface RecipientPickerProps {
  id: string;
  chips: string[];
  onChipsChange: (chips: string[]) => void;
  query: string;
  onQueryChange: (q: string) => void;
  disabled?: boolean;
}

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?';

const Face = ({ person }: { person: DirectoryPerson }) =>
  person.photoUrl ? (
    <img src={person.photoUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" referrerPolicy="no-referrer" />
  ) : (
    <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-medium text-foreground">
      {initials(person.name)}
    </span>
  );

/**
 * Multi-recipient field: chips plus an ARIA combobox (listbox of AIS staff suggestions).
 * Suggestions come from searchDirectory(); when that returns nothing the field is simply a
 * chip box for typed addresses. The suggestion list is in normal flow (not a floating
 * popover) so it can never be clipped by the dialog or hidden behind the phone keyboard.
 */
export const RecipientPicker = forwardRef<RecipientPickerHandle, RecipientPickerProps>(
  ({ id, chips, onChipsChange, query, onQueryChange, disabled }, ref) => {
    const inputRef = useRef<HTMLInputElement>(null);
    const listId = useId();
    const errId = useId();
    const [focused, setFocused] = useState(false);
    const [results, setResults] = useState<DirectoryPerson[]>([]);
    const [active, setActive] = useState(-1);
    const [dismissed, setDismissed] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const trimmed = query.trim();
    const chipSet = new Set(chips.map((c) => c.toLowerCase()));
    const suggestions = [...trimmed].length >= 2 ? results.filter((p) => !chipSet.has(p.email.toLowerCase())) : [];
    const open = focused && !dismissed && suggestions.length > 0;
    const optionId = (i: number) => `${listId}-opt-${i}`;

    // Fetch suggestions (debounced). The fetch result is the only thing this effect sets.
    useEffect(() => {
      if ([...trimmed].length < 2) return;
      let stale = false;
      const t = window.setTimeout(async () => {
        const found = await searchDirectory(trimmed);
        if (stale) return;
        setResults(found);
        setActive(-1);
      }, 180);
      return () => {
        stale = true;
        window.clearTimeout(t);
      };
    }, [trimmed]);

    // Keep the keyboard-highlighted option visible.
    useEffect(() => {
      if (active >= 0) document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active]);

    const commitText = (text: string, quiet = false): boolean => {
      const tokens = splitAddresses(text);
      if (tokens.length === 0) return true;
      const r = addAddresses(chips, tokens);
      onChipsChange(r.chips);
      onQueryChange(r.leftover.join(', '));
      if (r.overLimit) setError(`At most ${MAX_RECIPIENTS} recipients per email`);
      else if (r.leftover.length > 0 && !quiet) setError(`"${r.leftover[0]}" is not a valid email address`);
      else setError(null);
      return r.leftover.length === 0 && !r.overLimit;
    };

    const pick = (p: DirectoryPerson) => {
      const r = addAddresses(chips, [p.email]);
      onChipsChange(r.chips);
      onQueryChange('');
      setResults([]);
      setActive(-1);
      setError(r.overLimit ? `At most ${MAX_RECIPIENTS} recipients per email` : null);
      inputRef.current?.focus();
    };

    const removeChip = (email: string) => {
      onChipsChange(chips.filter((c) => c !== email));
      setError(null);
      inputRef.current?.focus();
    };

    useImperativeHandle(ref, () => ({
      focus: () => inputRef.current?.focus(),
      isListOpen: () => open,
      finalize: () => {
        const tokens = splitAddresses(query);
        if (tokens.length === 0) return chips;
        const r = addAddresses(chips, tokens);
        onChipsChange(r.chips);
        onQueryChange(r.leftover.join(', '));
        if (r.overLimit) {
          setError(`At most ${MAX_RECIPIENTS} recipients per email`);
          return null;
        }
        if (r.leftover.length > 0) {
          setError(`"${r.leftover[0]}" is not a valid email address`);
          return null;
        }
        setError(null);
        return r.chips;
      },
    }));

    const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (suggestions.length === 0) return;
        e.preventDefault();
        setDismissed(false);
        const n = suggestions.length;
        setActive((a) => (e.key === 'ArrowDown' ? (a + 1) % n : (a - 1 + n) % n));
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (open && active >= 0 && suggestions[active]) pick(suggestions[active]);
        else commitText(query);
        return;
      }
      if (e.key === ',' || e.key === ';') {
        // A comma or semicolon ends an address only when there is text to end.
        if (trimmed) {
          e.preventDefault();
          commitText(query);
        } else e.preventDefault();
        return;
      }
      if (e.key === 'Escape') {
        if (open) {
          e.preventDefault();
          // The dialog's own onEscapeKeyDown (SendMeetingSummaryDialog) skips closing while the list is open.
          setDismissed(true);
          setActive(-1);
        }
        return;
      }
      if (e.key === 'Backspace' && query === '' && chips.length > 0) {
        e.preventDefault();
        onChipsChange(chips.slice(0, -1));
        setError(null);
      }
    };

    const onPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
      const text = e.clipboardData.getData('text');
      const tokens = splitAddresses(text);
      if (tokens.length > 1 || (tokens.length === 1 && isValidEmail(tokens[0]))) {
        e.preventDefault();
        commitText(`${query} ${text}`, true); // leftover text is judged on blur, not mid-paste
      }
    };

    return (
      <div className="space-y-1.5">
        {/* ONE field box that looks exactly like the dialog's "Add a note" textarea (ui/textarea
            classes, plus the glass dialog rule in index.css: 14 px, --chip fill, --chip-brd edge,
            ring edge on focus). The fill variant restates that rule at the SAME weight as the
            textarea's (.liquid-glass div.x = 0,2,1): it beats the plain .bg-background veil but
            loses to the wallpaper veils (Plain, Van Gogh, My Photo), exactly as the textarea does. */}
        <div
          className={cn(
            'flex min-h-10 w-full flex-wrap items-center gap-1.5 rounded-md border bg-background px-3 py-1.5 text-base ring-offset-background',
            '[.liquid-glass_div&]:bg-[var(--chip)]',
            error
              ? 'border-destructive focus-within:shadow-[inset_0_0_0_1px_hsl(var(--destructive))]'
              : cn(
                  'border-input focus-within:border-ring focus-within:shadow-[inset_0_0_0_1px_hsl(var(--ring))]',
                  '[.liquid-glass_[role=dialog]_&]:border-[color:var(--chip-brd)] [.liquid-glass_[role=dialog]_&:focus-within]:border-ring',
                ),
          )}
          onClick={(e) => {
            if (e.target === e.currentTarget) inputRef.current?.focus();
          }}
        >
          {chips.length > 0 && (
            <ul aria-label="Recipients" className="contents">
              {chips.map((c) => (
                <li
                  key={c}
                  data-testid="recipient-chip"
                  className="flex max-w-full items-center gap-1 rounded-full bg-primary/10 py-0.5 pl-2.5 pr-1 text-sm text-foreground"
                >
                  <span className="truncate">{c}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${c}`}
                    disabled={disabled}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => removeChip(c)}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-primary/15 hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <input
            ref={inputRef}
            id={id}
            type="text"
            inputMode="email"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errId : undefined}
            // No AutoFill pop-up over our own list: a text field (inputMode keeps the phone's @
            // keyboard) whose id, name and placeholder never say "email"/"mail".
            autoComplete="off"
            data-form-type="other"
            data-1p-ignore
            data-lpignore="true"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            placeholder={chips.length === 0 ? 'Type a name or someone@ais.ae' : ''}
            disabled={disabled}
            value={query}
            onChange={(e) => {
              onQueryChange(e.target.value);
              setDismissed(false);
              setActive(-1);
              if (error) setError(null);
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              // Validate on blur, not per keystroke: a valid address becomes a chip, anything else
              // stays in the box with a message.
              if (query.trim()) commitText(query);
            }}
            // Inline on purpose: the glass theme's dialog rules (index.css "dialog + panel form
            // polish") give EVERY dialog input and [role=combobox] a --chip fill, edge and 14 px
            // radius, and they out-rank utility classes. This input lives inside the field box
            // above, so it must have no box of its own (Igor, 10 Dec: the grey pill beside the caret).
            style={{ background: 'transparent', border: 0, borderRadius: 0, boxShadow: 'none', outline: 'none' }}
            className="min-w-[10rem] flex-1 bg-transparent py-0 text-base outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
          />
        </div>

        <ul
          id={listId}
          role="listbox"
          aria-label="Suggested colleagues"
          hidden={!open}
          className="max-h-56 overflow-y-auto rounded-md border border-border bg-popover p-1"
        >
          {open &&
            suggestions.map((p, i) => (
              <li
                key={p.email}
                id={optionId(i)}
                role="option"
                aria-selected={i === active}
                data-testid="recipient-option"
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => active !== i && setActive(i)}
                onClick={() => pick(p)}
                // ONE highlight state, the same for mouse-over and keyboard: `active` (onMouseMove sets
                // it, never CSS :hover, so a list that opens under a still pointer highlights
                // nothing and Enter still commits the typed text). A light accent tint with normal
                // text: the menu's solid accent + accent-foreground reads below 4.5:1 in several
                // themes (white on orange 3.4, on blue 4.0), so this one look passes in all of them.
                className={cn(
                  'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-sm px-2 py-1.5 text-foreground',
                  i === active && 'bg-accent/15',
                )}
              >
                <Face person={p} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{p.name}</span>
                  <span className={cn('block truncate text-xs', i === active ? 'text-foreground/80' : 'text-muted-foreground')}>{p.email}</span>
                </span>
              </li>
            ))}
        </ul>

        <p className="sr-only" role="status" aria-live="polite">
          {open ? `${suggestions.length} suggestion${suggestions.length === 1 ? '' : 's'} available` : ''}
        </p>
        {error && (
          <p id={errId} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    );
  },
);
RecipientPicker.displayName = 'RecipientPicker';
