import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { MatchResult, MlApiService } from '../../core/ml-api.service';
import { Resume, ResumeService } from '../../core/resume.service';
import { SupabaseService } from '../../core/supabase.service';
import { TemplatePageBase } from '../template-page/template-page-base';
import { formatScore } from '../../core/score.util';

interface JobOption {
  id: string;
  title: string;
  company: string | null;
}

interface MissingSkill {
  name: string;
  required: boolean;
}

@Component({
  selector: 'app-skill-gap',
  templateUrl: './skill-gap.component.html',
  standalone: false
})
export class SkillGapPageComponent extends TemplatePageBase implements OnInit, OnDestroy {
  private readonly sb = inject(SupabaseService).client;
  private readonly resumeApi = inject(ResumeService);
  private readonly mlApi = inject(MlApiService);
  private toastTimeout: ReturnType<typeof setTimeout> | null = null;

  jobs: JobOption[] = [];
  selectedJobId = '';
  defaultResume: Resume | null = null;
  match: MatchResult | null = null;
  requiredSkills: string[] = [];
  preferredSkills: string[] = [];
  done = new Set<string>();
  loading = true;
  analyzing = false;
  toastType: 'success' | 'error' = 'success';
  toastMessage = '';

  override ngOnInit(): void {
    super.ngOnInit();
    void this.load();
  }

  override ngOnDestroy(): void {
    if (this.toastTimeout) {
      clearTimeout(this.toastTimeout);
    }
    super.ngOnDestroy();
  }

  get matched(): string[] {
    return this.match?.matched_skills ?? [];
  }

  get missing(): MissingSkill[] {
    const required = new Set(this.requiredSkills.map(skill => skill.toLowerCase()));
    return (this.match?.missing_skills ?? [])
      .map(name => ({ name, required: required.has(name.toLowerCase()) }))
      .sort((a, b) => Number(b.required) - Number(a.required));
  }

  get requiredMissingCount(): number {
    return this.missing.filter(skill => skill.required).length;
  }

  get coverage(): number {
    const total = this.matched.length + this.missing.length;
    return total ? Math.round((this.matched.length / total) * 100) : 0;
  }

  get score(): number | null {
    if (!this.match || !Number.isFinite(this.match.score)) {
      return null;
    }
    return formatScore(this.match.score);
  }

  get fitLabel(): string {
    const fit = this.match?.predicted_class;
    return fit === 'good_fit' ? 'Good Fit' : fit === 'potential_fit' ? 'Potential Fit' : 'No Fit';
  }

  get doneCount(): number {
    return this.missing.filter(skill => this.done.has(skill.name)).length;
  }

  async onJobChange(): Promise<void> {
    this.match = null;
    this.requiredSkills = [];
    this.preferredSkills = [];
    this.done = this.readDone();
    if (!this.selectedJobId) {
      return;
    }
    const jobId = this.selectedJobId;
    this.analyzing = true;
    try {
      const { data: job, error: jobError } = await this.sb.from('jobs')
        .select('required_skills, preferred_skills').eq('id', jobId).single();
      if (jobError) {
        throw jobError;
      }
      if (!this.defaultResume) {
        throw new Error('Add a default resume to analyze your skills.');
      }
      const { data: existing, error } = await this.sb.from('matches').select('*')
        .eq('resume_id', this.defaultResume.id).eq('job_id', jobId)
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (error) {
        throw error;
      }
      const result = (existing as MatchResult | null) ?? await this.mlApi.match(this.defaultResume.id, jobId);
      if (jobId === this.selectedJobId) {
        this.requiredSkills = this.toStrings(job?.required_skills);
        this.preferredSkills = this.toStrings(job?.preferred_skills);
        this.match = result;
      }
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.analyzing = false;
    }
  }

  toggleDone(skill: string): void {
    if (this.done.has(skill)) {
      this.done.delete(skill);
    } else {
      this.done.add(skill);
    }
    try {
      localStorage.setItem(this.storageKey(), JSON.stringify([...this.done]));
    } catch {
      // Stockage indisponible : l'état reste en mémoire.
    }
  }

  showToast(type: 'success' | 'error', message: string): void {
    if (this.toastTimeout) {
      clearTimeout(this.toastTimeout);
    }
    this.toastType = type;
    this.toastMessage = message;
    this.toastTimeout = setTimeout(() => {
      this.toastMessage = '';
      this.toastTimeout = null;
    }, 5000);
  }

  dismissToast(): void {
    if (this.toastTimeout) {
      clearTimeout(this.toastTimeout);
      this.toastTimeout = null;
    }
    this.toastMessage = '';
  }

  private storageKey(): string {
    return `smartcv-skillgap-done:${this.selectedJobId}`;
  }

  private readDone(): Set<string> {
    try {
      const raw = this.selectedJobId ? localStorage.getItem(this.storageKey()) : null;
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []);
    } catch {
      return new Set();
    }
  }

  private toStrings(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  }

  private errorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }
    const message = (error as { message?: unknown } | null)?.message;
    return typeof message === 'string' && message ? message : 'Something went wrong. Please try again.';
  }

  private async load(): Promise<void> {
    try {
      const resumes = await this.resumeApi.list();
      this.defaultResume = resumes.find(resume => resume.is_default) ?? null;

      const options = new Map<string, JobOption>();
      const { data: published, error } = await this.sb.from('jobs')
        .select('id, title, company').eq('status', 'published').order('published_at', { ascending: false });
      if (error) {
        throw error;
      }
      (published ?? []).forEach(job => options.set(job.id, job as JobOption));

      if (this.defaultResume) {
        const { data: matches, error: matchError } = await this.sb.from('matches')
          .select('job_id, jobs(id, title, company)').eq('resume_id', this.defaultResume.id);
        if (matchError) {
          throw matchError;
        }
        (matches ?? []).forEach(row => {
          const rawJob = (row as { jobs: unknown }).jobs;
          const job = (Array.isArray(rawJob) ? rawJob[0] : rawJob) as JobOption | null;
          if (job && !options.has(job.id)) {
            options.set(job.id, job);
          }
        });
      } else {
        this.showToast('error', 'Add a default resume to analyze your skills.');
      }
      this.jobs = [...options.values()];
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.loading = false;
    }
  }
}
