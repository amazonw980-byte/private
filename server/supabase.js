import { createClient } from '@supabase/supabase-js';
import { mkdirSync, writeFileSync, existsSync } from 'fs';
import { join, dirname, extname } from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const LOCAL_UPLOAD_DIR = join(__dirname, '..', 'uploads');

const url = process.env.SUPABASE_URL || '';
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const anonKey = process.env.SUPABASE_ANON_KEY || '';
const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'candidate-documents';

export const supabaseConfigured = Boolean(url && (serviceKey || anonKey));

export const supabase = supabaseConfigured
  ? createClient(url, serviceKey || anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;

if (!existsSync(LOCAL_UPLOAD_DIR)) {
  try { mkdirSync(LOCAL_UPLOAD_DIR, { recursive: true }); } catch { /* ignore */ }
}

/**
 * Upload a buffer to Supabase Storage, or fall back to local /uploads.
 * @returns {{ url: string, path: string, storage: 'supabase'|'local' }}
 */
export async function uploadDocument(file, folder = 'docs') {
  const safeName = `${folder}/${Date.now()}-${randomUUID()}${extname(file.originalname || '') || ''}`;
  const contentType = file.mimetype || 'application/octet-stream';

  if (supabase) {
    const { error } = await supabase.storage
      .from(bucket)
      .upload(safeName, file.buffer, { contentType, upsert: false });
    if (error) throw new Error('Storage upload failed: ' + error.message);

    const { data } = supabase.storage.from(bucket).getPublicUrl(safeName);
    return { url: data.publicUrl, path: safeName, storage: 'supabase' };
  }

  const localPath = join(LOCAL_UPLOAD_DIR, safeName.replace(/\//g, '_'));
  writeFileSync(localPath, file.buffer);
  return {
    url: `/uploads/${safeName.replace(/\//g, '_')}`,
    path: localPath,
    storage: 'local',
  };
}

/**
 * Upsert a candidate row in Supabase when configured.
 * Local SQLite remains the source of truth in db.js; this mirrors when available.
 */
export async function upsertCandidateRemote(candidate) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('candidates')
    .upsert(
      {
        phone: candidate.phone,
        email: candidate.email,
        name: candidate.name,
        age: candidate.age,
        degree_year: candidate.degree_year,
        target_country: candidate.target_country,
        work_experience: candidate.work_experience,
        profession: candidate.profession,
        resume_url: candidate.resume_url,
        marksheet_url: candidate.marksheet_url,
        phone_verified: true,
        email_verified: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'phone' }
    )
    .select()
    .maybeSingle();
  if (error) {
    console.warn('[supabase] upsert candidate:', error.message);
    return null;
  }
  return data;
}

export async function saveReportRemote(row) {
  if (!supabase) return null;
  const { error } = await supabase.from('eligibility_reports').insert(row);
  if (error) console.warn('[supabase] save report:', error.message);
}
