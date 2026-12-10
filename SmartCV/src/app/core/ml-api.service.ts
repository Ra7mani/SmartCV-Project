import { Injectable, inject } from '@angular/core';
import { environment } from '../../environments/environment';
import { SupabaseService } from './supabase.service';

export interface MatchResult {
  id: string; resume_id: string; job_id: string;
  predicted_class: 'good_fit' | 'potential_fit' | 'no_fit';
  prob_good: number; prob_potential: number; prob_no: number;
  score: number; matched_skills: string[]; missing_skills: string[];
  model_version: string; created_at: string;
  job: { id: string; title: string; company: string | null };
  required_skills: string[];
}

export interface RecommendationItem {
  job: {
    id: string;
    title: string;
    company: string | null;
    location: string | null;
    employment_type: string | null;
    required_skills: string[];
    published_at: string | null;
  };
  match: MatchResult;
}

export interface RecommendationsResponse {
  resume_id: string;
  total_jobs: number;
  newly_computed: number;
  pending: number;
  items: RecommendationItem[];
}

export interface CandidateItem {
  rank: number;
  application: {
    id: string;
    status: string;
    created_at: string;
    candidate_id: string;
    resume_id: string | null;
  };
  candidate: {
    id: string;
    full_name: string | null;
    headline: string | null;
  };
  match: MatchResult;
}

export interface CandidatesResponse {
  job: Record<string, unknown>;
  count: number;
  skipped: number;
  items: CandidateItem[];
  note: string;
}

@Injectable({ providedIn: 'root' })
export class MlApiService {
  private sb = inject(SupabaseService).client;

  private async call<T>(
    path: string,
    { method = 'POST', body, params }: {
      method?: 'GET' | 'POST';
      body?: unknown;
      params?: Record<string, string | number | undefined>;
    } = {}
  ): Promise<T> {
    const { data } = await this.sb.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error('Your session has expired. Please sign in again.');
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined) query.set(key, String(value));
    }
    const queryString = query.toString();
    const res = await fetch(`${environment.mlApiUrl}${path}${queryString ? `?${queryString}` : ''}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: method === 'POST' && body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.detail ?? `Error ${res.status}`);
    return json as T;
  }

  analyzeResume(resumeId: string) {
    return this.call<any>(`/resumes/${encodeURIComponent(resumeId)}/analyze`, { method: 'POST' });
  }

  match(resumeId: string, jobId: string) {
    return this.call<MatchResult>('/match', { method: 'POST', body: { resume_id: resumeId, job_id: jobId } });
  }

  recommendations(resumeId?: string, limit = 20) {
    return this.call<RecommendationsResponse>('/recommendations', {
      method: 'GET',
      params: { resume_id: resumeId, limit },
    });
  }

  rankCandidates(jobId: string) {
    return this.call<CandidatesResponse>(`/jobs/${encodeURIComponent(jobId)}/candidates`, { method: 'GET' });
  }

  /** Job pasted by the candidate: saved as a private draft, then matched. */
  async matchPastedJob(resumeId: string, title: string, description: string) {
    const { data: { user } } = await this.sb.auth.getUser();
    const { data: job, error } = await this.sb.from('jobs').insert({
      created_by: user!.id, origin: 'pasted', status: 'draft',
      title: title || 'Pasted job', description,
    }).select('id').single();
    if (error) throw error;
    return this.match(resumeId, job.id);
  }
}
