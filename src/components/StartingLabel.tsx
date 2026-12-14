/**
 * "Starting…" label for every Record entry point (task b9ae34f5). Between the tap
 * and the moment the recording is live (mic prompt, session request, recorder
 * set-up) the button's own words change to "Starting…" with a small calm pulsing
 * dot, read from the ONE shared flag in src/lib/meetingRecorder.ts
 * (snapshot.starting, hook useMeetingRecordingStarting).
 *
 * No layout jump: both labels sit in the SAME grid cell (the GrowTextarea pattern),
 * the one not in use is invisible, so the button is always as wide as the longer
 * of the two. Both spans stay mounted; only data-state flips.
 *
 * The dot pulses its background colour only (a repaint, no compositing layer is
 * created or destroyed, so no iOS white flash). Reduced motion: dot still, words
 * still change (src/index.css .lg-startlabel).
 */
export const STARTING_TEXT = 'Starting…';

export function StartingLabel({ idle, starting, testId }: { idle: string; starting: boolean; testId?: string }) {
  return (
    <span className="lg-startlabel" data-state={starting ? 'starting' : 'idle'} data-testid={testId}>
      <span className="lg-startlabel-idle" aria-hidden={starting || undefined}>
        {idle}
      </span>
      <span className="lg-startlabel-busy" aria-hidden={!starting || undefined}>
        <span className="lg-startdot" aria-hidden />
        {STARTING_TEXT}
      </span>
    </span>
  );
}
