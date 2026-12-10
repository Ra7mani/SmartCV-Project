import { Injectable, Injector, inject, signal } from '@angular/core';
import { SupabaseService } from './supabase.service';

export type ApplicationStatus =
  | 'submitted'
  | 'in_review'
  | 'shortlisted'
  | 'interview'
  | 'offer'
  | 'rejected'
  | 'withdrawn';

/** Valeurs de saved_jobs.stage utilisées par le tracker. */
export type SavedStage = 'saved' | 'to_apply';

export const WITHDRAWABLE_STATUSES: ApplicationStatus[] = ['submitted', 'in_review', 'shortlisted', 'interview', 'offer'];

export interface ApplicationStats {
  saved: number;
  active: number;
  inProgress: number;
  interviews: number;
  offers: number;
}

export interface StatusHistoryEntry {
  status: ApplicationStatus;
  changed_at: string;
}

export interface LatestUpdate {
  application_id: string;
  status: ApplicationStatus;
  changed_at: string;
  title: string;
  company: string;
}

type JobRef = { title: string | null; company: string | null };

/** Source unique des compteurs et des opérations sur les candidatures du candidat. */
@Injectable({ providedIn: 'root' })
export class ApplicationService {
  private readonly injector = inject(Injector);

  /** Résolu à la demande : évite de créer le client Supabase pendant le prerender serveur. */
  private get sb() {
    return this.injector.get(SupabaseService).client;
  }

  readonly stats = signal<ApplicationStats>({ saved: 0, active: 0, inProgress: 0, interviews: 0, offers: 0 });

  private async userId(): Promise<string> {
    const { data, error } = await this.sb.auth.getUser();
    if (error) {
      throw error;
    }
    if (!data.user) {
      throw new Error('Your session has expired. Please sign in again.');
    }
    return data.user.id;
  }

  /** Calcule les compteurs à partir des mêmes données que le tableau. */
  setStatsFrom(savedCount: number, statuses: ApplicationStatus[]): void {
    const n = (...wanted: ApplicationStatus[]): number => statuses.filter(s => wanted.includes(s)).length;
    this.stats.set({
      saved: savedCount,
      active: statuses.filter(s => s !== 'withdrawn' && s !== 'rejected').length,
      inProgress: n('submitted', 'in_review', 'shortlisted'),
      interviews: n('interview'),
      offers: n('offer')
    });
  }

  /** Recalcule les compteurs depuis la base. Ne lève jamais : en cas d'erreur, les valeurs précédentes sont conservées. */
  async refreshStats(): Promise<void> {
    try {
      const userId = await this.userId();
      const [savedRes, appsRes] = await Promise.all([
        this.sb.from('saved_jobs').select('job_id').eq('user_id', userId),
        this.sb.from('applications').select('job_id, status').eq('candidate_id', userId)
      ]);
      if (savedRes.error) {
        throw savedRes.error;
      }
      if (appsRes.error) {
        throw appsRes.error;
      }
      const apps = (appsRes.data ?? []) as Array<{ job_id: string; status: ApplicationStatus }>;
      const applied = new Set(apps.map(app => app.job_id));
      const saved = (savedRes.data ?? []).filter(row => !applied.has(row.job_id as string)).length;
      this.setStatsFrom(saved, apps.map(app => app.status));
    } catch (error) {
      console.error('Unable to refresh application stats.', error);
    }
  }

  /** Sauvegarde un job (stage 'saved'). Refuse un job déjà postulé. */
  async saveJob(jobId: string): Promise<void> {
    const userId = await this.userId();
    const { data: existing, error: checkError } = await this.sb.from('applications')
      .select('id').eq('candidate_id', userId).eq('job_id', jobId).maybeSingle();
    if (checkError) {
      throw checkError;
    }
    if (existing) {
      throw new Error('Already applied');
    }
    const { error } = await this.sb.from('saved_jobs')
      .upsert({ user_id: userId, job_id: jobId, stage: 'saved' }, { onConflict: 'user_id,job_id' });
    if (error) {
      throw error;
    }
    await this.refreshStats();
  }

  /** Supprime la ligne saved_jobs ; echoue si aucune ligne n'a ete supprimee. */
  async removeSaved(jobId: string): Promise<void> {
    const userId = await this.userId();
    const { data, error } = await this.sb.from('saved_jobs')
      .delete()
      .eq('user_id', userId)
      .eq('job_id', jobId)
      .select();
    if (error) {
      throw error;
    }
    if (!data || data.length === 0) {
      throw new Error('This job could not be removed (no saved job found).');
    }
    await this.refreshStats();
  }

  /** job_id sauvegardes par l'utilisateur. */
  async savedJobIds(): Promise<Set<string>> {
    const userId = await this.userId();
    const { data, error } = await this.sb.from('saved_jobs').select('job_id').eq('user_id', userId);
    if (error) {
      throw error;
    }
    return new Set((data ?? []).map(row => row.job_id as string));
  }

  async withdraw(applicationId: string): Promise<void> {
    const { error } = await this.sb.from('applications').update({ status: 'withdrawn' }).eq('id', applicationId);
    if (error) {
      throw error;
    }
    await this.refreshStats();
  }

  async history(applicationId: string): Promise<StatusHistoryEntry[]> {
    const { data, error } = await this.sb.from('application_status_history')
      .select('status, changed_at')
      .eq('application_id', applicationId)
      .order('changed_at', { ascending: true });
    if (error) {
      throw error;
    }
    return (data ?? []) as StatusHistoryEntry[];
  }

  /** Dernier changement de chaque candidature (application_id -> changed_at). */
  async lastChanges(applicationIds: string[]): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (!applicationIds.length) {
      return result;
    }
    const { data, error } = await this.sb.from('application_status_history')
      .select('application_id, changed_at')
      .in('application_id', applicationIds);
    if (error) {
      throw error;
    }
    (data ?? []).forEach(row => {
      const id = row.application_id as string;
      const at = row.changed_at as string;
      if (!result.has(id) || at > (result.get(id) as string)) {
        result.set(id, at);
      }
    });
    return result;
  }

  /** Les 5 derniers changements de statut de mes candidatures. */
  async latestUpdates(limit = 5): Promise<LatestUpdate[]> {
    const userId = await this.userId();
    const { data, error } = await this.sb.from('application_status_history')
      .select('application_id, status, changed_at, applications!inner(candidate_id, jobs(title, company))')
      .eq('applications.candidate_id', userId)
      .order('changed_at', { ascending: false })
      .limit(limit);
    if (error) {
      throw error;
    }
    type Row = {
      application_id: string;
      status: ApplicationStatus;
      changed_at: string;
      applications: { jobs: JobRef | JobRef[] | null } | { jobs: JobRef | JobRef[] | null }[] | null;
    };
    return ((data ?? []) as unknown as Row[]).map(row => {
      const app = Array.isArray(row.applications) ? row.applications[0] : row.applications;
      const job = Array.isArray(app?.jobs) ? app?.jobs[0] : app?.jobs;
      return {
        application_id: row.application_id,
        status: row.status,
        changed_at: row.changed_at,
        title: job?.title ?? 'Job unavailable',
        company: job?.company ?? ''
      };
    });
  }
}
