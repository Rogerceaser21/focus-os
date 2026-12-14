// Day stepper for the Today list (14 Dec 2026, task ccc01b50): "‹ Sun 13 Dec ›", a "Today"
// chip when another day is shown, and on a past day "Bring N open tasks to today".
// Pure view: every value comes in as a prop, derived during render by Index. No enter or
// exit animation on any part (the chip and the button simply appear), so no layer is born
// mid-animation on iOS.
import { ChevronLeft, ChevronRight, CornerDownRight } from 'lucide-react';
import { bringLabel, formatStepperDay } from '@/lib/todayDay';

interface TodayDayStepperProps {
  variant: 'desktop' | 'phone';
  dayMs: number;
  isToday: boolean;
  isPast: boolean;
  bringCount: number;
  bringBusy: boolean;
  onStep: (n: number) => void;
  onToday: () => void;
  onBring: () => void;
}

export function TodayDayStepper({ variant, dayMs, isToday, isPast, bringCount, bringBusy, onStep, onToday, onBring }: TodayDayStepperProps) {
  const dayText = formatStepperDay(dayMs);
  return (
    <div
      className={`lg-daystep lg-daystep-${variant}`}
      data-testid={`today-stepper-${variant}`}
      role="group"
      aria-label="Day shown"
    >
      <div className="lg-daystep-main">
        <button
          type="button"
          className="lg-daystep-arrow"
          aria-label="Previous day"
          data-testid="today-stepper-prev"
          onClick={() => onStep(-1)}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="lg-daystep-day" data-testid="today-stepper-day" aria-live="polite">{dayText}</span>
        <button
          type="button"
          className="lg-daystep-arrow"
          aria-label="Next day"
          data-testid="today-stepper-next"
          onClick={() => onStep(1)}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
        {!isToday && (
          <button type="button" className="lg-daystep-chip" data-testid="today-stepper-today" onClick={onToday}>
            Today
          </button>
        )}
      </div>
      {isPast && bringCount > 0 && (
        <button
          type="button"
          className="lg-daystep-bring"
          data-testid="today-bring"
          disabled={bringBusy}
          onClick={onBring}
        >
          <CornerDownRight className="h-3.5 w-3.5 shrink-0" />
          {/* While saving it says so in full-strength text (no dimming, so it keeps 4.5:1). */}
          <span>{bringBusy ? 'Moving…' : bringLabel(bringCount)}</span>
        </button>
      )}
    </div>
  );
}
