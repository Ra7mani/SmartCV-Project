import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';

export interface Resume {
  id: string;
  user_id: string;
  title: string;
  file_path: string;
  mime_type: string;
  size_bytes: number;
  status: 'uploaded' | 'analyzing' | 'analyzed' | 'failed';
  is_default: boolean;
  created_at: string;
}

const ALLOWED: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};
const MAX_BYTES = 5 * 1024 * 1024;

@Injectable({ providedIn: 'root' })
export class ResumeService {
  private sb = inject(SupabaseService).client;

  async list(): Promise<Resume[]> {
    const { data, error } = await this.sb
      .from('resumes')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) {
      throw error;
    }
    return (data ?? []) as Resume[];
  }

  async upload(file: File): Promise<Resume> {
    const ext = ALLOWED[file.type];
    if (!ext) {
      throw new Error('Only PDF and DOCX files are accepted.');
    }
    if (file.size > MAX_BYTES) {
      throw new Error('The file exceeds 5 MB.');
    }

    const { data: { user }, error: userError } = await this.sb.auth.getUser();
    if (userError) {
      throw userError;
    }
    if (!user) {
      throw new Error('Not signed in.');
    }

    const id = crypto.randomUUID();
    const path = `${user.id}/${id}.${ext}`;
    const { error: uploadError } = await this.sb.storage
      .from('resumes')
      .upload(path, file, { contentType: file.type });
    if (uploadError) {
      throw uploadError;
    }

    const existing = await this.sb
      .from('resumes')
      .select('id', { count: 'exact', head: true });
    if (existing.error) {
      await this.rollbackUpload(path, existing.error);
    }

    const { data, error } = await this.sb.from('resumes').insert({
      id,
      user_id: user.id,
      title: file.name,
      file_path: path,
      mime_type: file.type,
      size_bytes: file.size,
      is_default: (existing.count ?? 0) === 0,
    }).select().single();

    if (error) {
      await this.rollbackUpload(path, error);
    }
    return data as Resume;
  }

  async setDefault(id: string): Promise<void> {
    const { error } = await this.sb.from('resumes').update({ is_default: true }).eq('id', id);
    if (error) {
      throw error;
    }
  }

  async rename(id: string, title: string): Promise<void> {
    const { error } = await this.sb.from('resumes').update({ title }).eq('id', id);
    if (error) {
      throw error;
    }
  }

  async remove(resume: Resume): Promise<void> {
    const { error } = await this.sb.from('resumes').delete().eq('id', resume.id);
    if (error) {
      throw error;
    }

    const { error: storageError } = await this.sb.storage.from('resumes').remove([resume.file_path]);
    if (storageError) {
      throw storageError;
    }
  }

  async signedUrl(resume: Resume, download = false): Promise<string> {
    const { data, error } = await this.sb.storage.from('resumes')
      .createSignedUrl(resume.file_path, 300, download ? { download: resume.title } : undefined);
    if (error) {
      throw error;
    }
    return data.signedUrl;
  }

  private async rollbackUpload(path: string, cause: Error): Promise<never> {
    const { error } = await this.sb.storage.from('resumes').remove([path]);
    if (error) {
      console.error('Unable to remove the uploaded file after a database error.', error);
    }
    throw cause;
  }
}
