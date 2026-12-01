import { toast } from '@/hooks/use-toast';
import { uploadTaskImage } from '@/lib/taskImageStorage';

/* One home for the bits every "add a photo to a task" surface shares: the cap,
   the toasts (word for word what the Edit Task pane has always said), how an
   image is picked out of a paste or a drop, and the upload itself. The Edit
   Task pane and the task list's paste/drop both go through here, so a photo
   added either way lands in storage the same way (same compression, same
   `{userId}/{timestamp}-{random}.{ext}` path). The Add Task pane keeps its own
   toast wording on purpose and is not routed through here. */

export const MAX_TASK_IMAGES = 8;

export const toastTaskImageCap = () =>
  toast({ title: 'Maximum images reached', description: 'You can only add up to 8 images per task', variant: 'destructive' });

export const toastTaskImageUploaded = () =>
  toast({ title: 'Image uploaded', description: 'Image uploaded successfully' });

/** A list paste/drop stopped because the Edit or Add pane opened meanwhile. */
export const toastTaskImagePaneOpen = () =>
  toast({ title: 'Photo not added. The edit form is open, paste it there.', variant: 'destructive' });

export const toastTaskImageUploadFailed = (message: string) =>
  toast({ title: 'Upload failed', description: message, variant: 'destructive' });

/** The first image on a paste's clipboard, or null when the paste carries none. */
export const imageFileFromClipboard = (data: DataTransfer | null | undefined): File | null => {
  const items = data?.items;
  if (!items) return null;
  for (let i = 0; i < items.length; i++) {
    if (items[i].type.indexOf('image') !== -1) {
      return items[i].getAsFile();
    }
  }
  return null;
};

/** True while a drag carries files (the only drags a task card answers). */
export const dragCarriesFiles = (data: DataTransfer | null | undefined): boolean =>
  !!data && Array.from(data.types ?? []).includes('Files');

/** Every image file in a drop, in order. */
export const imageFilesFromDrop = (data: DataTransfer | null | undefined): File[] =>
  Array.from(data?.files ?? []).filter((f) => f.type.indexOf('image') !== -1);

/**
 * Upload one image for a task and return its storage path, or null when it
 * failed (the failure toast has already shown). `announce: false` leaves the
 * success toast to the caller, for a caller that still has to save the path.
 */
export const uploadTaskImageWithToast = async (
  file: File | Blob,
  userId: string | null | undefined,
  { announce = true }: { announce?: boolean } = {},
): Promise<string | null> => {
  if (!userId) {
    toast({ title: 'Not authenticated', variant: 'destructive' });
    return null;
  }
  try {
    const path = await uploadTaskImage(file, userId);
    if (announce) toastTaskImageUploaded();
    return path;
  } catch (err: unknown) {
    toastTaskImageUploadFailed(err instanceof Error ? err.message : String(err));
    return null;
  }
};
