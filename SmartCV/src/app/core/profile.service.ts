import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthService, Role } from './auth.service';
import { ResumeAnalysisRow } from './resume-analysis';
import { SupabaseService } from './supabase.service';

export interface Profile {
  id: string;
  role: Role;
  full_name: string | null;
  headline: string | null;
  summary: string | null;
  company_name: string | null;
  is_discoverable: boolean;
}

/** Seules colonnes modifiables du profil (le rôle n'est jamais envoyé). */
export interface ProfilePatch {
  full_name?: string;
  headline?: string | null;
  summary?: string | null;
  company_name?: string | null;
  is_discoverable?: boolean;
}

export interface LatestAnalysis {
  resumeCount: number;
  analysis: ResumeAnalysisRow | null;
}

const PROFILE_COLUMNS = 'id, role, full_name, headline, summary, company_name, is_discoverable';

@Injectable({ providedIn: 'root' })
export class ProfileService {
  private readonly sb = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);

  readonly profile = signal<Profile | null>(null);
  readonly email = computed(() => this.auth.session()?.user.email ?? '');
  readonly role = computed<Role | null>(() => this.profile()?.role ?? this.auth.role());

  /** Charge le profil de l'utilisateur connecté (null si pas de session). */
  async load(): Promise<Profile | null> {
    const { data: authData, error: authError } = await this.sb.auth.getUser();
    if (authError) {
      throw authError;
    }
    const user = authData.user;
    if (!user) {
      this.profile.set(null);
      return null;
    }
    const { data, error } = await this.sb.from('profiles').select(PROFILE_COLUMNS).eq('id', user.id).maybeSingle();
    if (error) {
      throw error;
    }
    const profile: Profile = {
      id: user.id,
      role: data?.role === 'recruiter' ? 'recruiter' : 'candidate',
      full_name: data?.full_name ?? null,
      headline: data?.headline ?? null,
      summary: data?.summary ?? null,
      company_name: data?.company_name ?? null,
      is_discoverable: !!data?.is_discoverable
    };
    this.profile.set(profile);
    return profile;
  }

  /** Vide le profil en mémoire (déconnexion). */
  clear(): void {
    this.profile.set(null);
  }

  async save(patch: ProfilePatch): Promise<Profile> {
    const current = this.profile();
    if (!current) {
      throw new Error('Profile not loaded.');
    }
    const payload: ProfilePatch = {};
    (['full_name', 'headline', 'summary', 'company_name', 'is_discoverable'] as const).forEach(key => {
      if (key in patch) {
        (payload as Record<string, unknown>)[key] = patch[key];
      }
    });
    const { error } = await this.sb.from('profiles').update(payload).eq('id', current.id);
    if (error) {
      throw error;
    }
    const next: Profile = { ...current, ...payload } as Profile;
    this.profile.set(next);
    this.auth.updateDisplayedProfile(next.full_name, next.company_name);
    return next;
  }

  /** Dernière analyse du CV par défaut (sinon du plus récent). */
  async latestAnalysis(): Promise<LatestAnalysis> {
    const current = this.profile() ?? await this.load();
    if (!current) {
      return { resumeCount: 0, analysis: null };
    }
    const { data: resumes, error } = await this.sb.from('resumes')
      .select('id, is_default, created_at').eq('user_id', current.id).order('created_at', { ascending: false });
    if (error) {
      throw error;
    }
    const list = resumes ?? [];
    const resume = list.find(item => item.is_default) ?? list[0];
    if (!resume) {
      return { resumeCount: 0, analysis: null };
    }
    const { data: analysis, error: analysisError } = await this.sb.from('resume_analyses')
      .select('skills_technical, skills_soft, parsed, quality_score, created_at')
      .eq('resume_id', resume.id).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (analysisError) {
      throw analysisError;
    }
    return { resumeCount: list.length, analysis: analysis ? { ...analysis, resume_id: resume.id } as ResumeAnalysisRow : null };
  }

  async updatePassword(password: string): Promise<void> {
    const { error } = await this.sb.auth.updateUser({ password });
    if (error) {
      throw error;
    }
  }

  async updateEmail(email: string): Promise<void> {
    const { error } = await this.sb.auth.updateUser({ email });
    if (error) {
      throw error;
    }
  }
}
