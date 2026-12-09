import { useRef, useState } from 'react';
import { DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { TouchDialog, TouchDialogContent } from '@/components/ui/touch-dialog';
import { Button } from '@/components/ui/button';
import { RecipientPicker, type RecipientPickerHandle } from '@/components/RecipientPicker';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { Loader2, Mail, Send } from 'lucide-react';

interface SendMeetingSummaryDialogProps {
  meetingId: string | null;
  meetingTitle: string;
  hasRecording: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const SendMeetingSummaryDialog = ({ meetingId, meetingTitle, hasRecording, open, onOpenChange }: SendMeetingSummaryDialogProps) => {
  const [chips, setChips] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const pickerRef = useRef<RecipientPickerHandle>(null);
  const [includeRecording, setIncludeRecording] = useState(false);
  const [userNote, setUserNote] = useState('');
  const [sending, setSending] = useState(false);

  const handleSend = async () => {
    if (!meetingId || sending) return;

    // Whatever is still typed in the box counts; invalid leftover text stops the send.
    const emails = pickerRef.current?.finalize() ?? null;
    if (!emails || emails.length === 0) {
      if (emails && emails.length === 0) pickerRef.current?.focus();
      return;
    }

    setSending(true);
    try {
      // One email, every address in To. A single address also goes as recipientEmail so the
      // function works before and after the multi-recipient version is deployed.
      const { data, error } = await supabase.functions.invoke('focusos-send-meeting-email', {
        body: {
          meetingId,
          recipientEmails: emails,
          ...(emails.length === 1 ? { recipientEmail: emails[0] } : {}),
          includeRecordingLink: includeRecording && hasRecording,
          userNote: userNote.trim(),
        },
      });

      if (error) throw error;

      toast.success(emails.length === 1 ? `Meeting summary sent to ${emails[0]}` : `Meeting summary sent to ${emails.length} people`);
      setChips([]);
      setQuery('');
      setUserNote('');
      setIncludeRecording(false);
      onOpenChange(false);
    } catch (err: any) {
      console.error('Send meeting email error:', err);
      toast.error('Failed to send meeting summary');
    } finally {
      setSending(false);
    }
  };

  return (
    <TouchDialog open={open} onOpenChange={onOpenChange}>
      <TouchDialogContent
        className="max-w-md"
        onEscapeKeyDown={(e) => {
          if (pickerRef.current?.isListOpen()) e.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Mail className="h-5 w-5 text-primary" />
            Share Meeting Summary
          </DialogTitle>
          <DialogDescription>
            Send the overview and outline of "{meetingTitle}" via email.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="meeting-recipient-email">Recipients</Label>
            <RecipientPicker
              ref={pickerRef}
              id="meeting-recipient-email"
              chips={chips}
              onChipsChange={setChips}
              query={query}
              onQueryChange={setQuery}
              disabled={sending}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="meeting-user-note">Add a note (optional)</Label>
            <Textarea
              id="meeting-user-note"
              placeholder="This note appears at the top of the email…"
              value={userNote}
              onChange={(e) => setUserNote(e.target.value)}
              rows={3}
            />
          </div>

          {hasRecording && (
            <div className="flex items-center space-x-2">
              <Checkbox
                id="include-recording"
                checked={includeRecording}
                onCheckedChange={(checked) => setIncludeRecording(checked === true)}
              />
              <Label htmlFor="include-recording" className="text-sm text-muted-foreground cursor-pointer">
                Include link to voice recording
              </Label>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleSend} disabled={sending || (chips.length === 0 && !query.trim())} className="gap-2">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {sending ? 'Sending...' : chips.length > 1 ? `Send Email (${chips.length})` : 'Send Email'}
          </Button>
        </DialogFooter>
      </TouchDialogContent>
    </TouchDialog>
  );
};
