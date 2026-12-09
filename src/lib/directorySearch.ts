import { supabase } from '@/integrations/supabase/client';

export interface DirectoryPerson {
  name: string;
  email: string;
  photoUrl: string | null;
}

/**
 * AIS staff suggestions for the Share box. Calls the focusos-directory-search edge
 * function. Never throws and never toasts: when the function is missing (not deployed
 * yet), refuses (non-AIS account) or errors, the answer is just "no suggestions" and
 * the user keeps typing full addresses.
 */
export async function searchDirectory(query: string): Promise<DirectoryPerson[]> {
  const q = query.trim();
  if ([...q].length < 2) return [];
  try {
    const { data, error } = await supabase.functions.invoke('focusos-directory-search', { body: { query: q } });
    if (error || !Array.isArray(data)) return [];
    return data
      .filter((p: any) => p && typeof p.email === 'string' && p.email.includes('@'))
      .slice(0, 8)
      .map((p: any) => ({
        name: typeof p.name === 'string' && p.name ? p.name : p.email,
        email: p.email,
        photoUrl: typeof p.photoUrl === 'string' && p.photoUrl.startsWith('https://') ? p.photoUrl : null,
      }));
  } catch {
    return [];
  }
}
