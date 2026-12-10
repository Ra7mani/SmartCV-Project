import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { MatchResult, MlApiService } from '../../core/ml-api.service';
import { Resume, ResumeService } from '../../core/resume.service';
import { SupabaseService } from '../../core/supabase.service';
import { TemplatePageBase } from '../template-page/template-page-base';
import { formatScore } from '../../core/score.util';

interface JobDetails {
  id: string;
  title: string;
  company: string | null;
  location: string | null;
  employment_type: string | null;
  description: string | null;
  required_skills: string[] | null;
  preferred_skills: string[] | null;
  min_years_experience: number | null;
  education_level: string | number | null;
  published_at?: string | null;
}

@Component({
  selector: 'app-job-details',
  templateUrl: './job-details.component.html',
  standalone: false
})
export class JobDetailsPageComponent extends TemplatePageBase implements OnInit, OnDestroy {
  private readonly detailRoute = inject(ActivatedRoute);
  private readonly sb = inject(SupabaseService).client;
  private readonly resumeApi = inject(ResumeService);
  private readonly mlApi = inject(MlApiService);
  private toastTimeout: ReturnType<typeof setTimeout> | null = null;
  private userId = '';

  job: JobDetails | null = null;
  match: MatchResult | null = null;
  resumes: Resume[] = [];
  selectedResumeId = '';
  defaultResumeId = '';
  coverNote = '';
  loading = true;
  submitting = false;
  matching = false;
  applied = false;
  saved = false;
  saving = false;
  applyModalOpen = false;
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

  get requiredSkills(): string[] {
    return Array.isArray(this.job?.required_skills)
      ? this.job.required_skills.filter((skill): skill is string => typeof skill === 'string')
      : [];
  }

  get preferredSkills(): string[] {
    return Array.isArray(this.job?.preferred_skills)
      ? this.job.preferred_skills.filter((skill): skill is string => typeof skill === 'string')
      : [];
  }

  get matchScore(): number | null {
    if (!this.match || !Number.isFinite(this.match.score)) {
      return null;
    }
    return formatScore(this.match.score);
  }

  get fitLabel(): string {
    const fit = this.match?.predicted_class;
    return fit === 'good_fit' ? 'Good Fit' : fit === 'potential_fit' ? 'Potential Fit' : 'No Fit';
  }

  get fitClass(): string {
    const fit = this.match?.predicted_class;
    return fit === 'good_fit' ? 'fit-good' : fit === 'potential_fit' ? 'fit-potential' : 'fit-no';
  }

  async calculateCompatibility(): Promise<void> {
    if (!this.job || !this.defaultResumeId || this.matching) {
      if (!this.defaultResumeId) {
        this.showToast('error', 'Add a default resume to calculate your compatibility.');
      }
      return;
    }
    this.matching = true;
    try {
      this.match = await this.mlApi.match(this.defaultResumeId, this.job.id);
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.matching = false;
    }
  }

  async toggleSaved(): Promise<void> {
    if (!this.job || this.saving) {
      return;
    }
    this.saving = true;
    try {
      if (this.saved) {
        await this.applicationApi.removeSaved(this.job.id);
      } else {
        await this.applicationApi.saveJob(this.job.id);
        this.showToast('success', 'Job saved');
      }
      this.saved = !this.saved;
      void this.refreshApplicationsCount();
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.saving = false;
    }
  }

  openApplyModal(): void {
    if (this.applied) {
      return;
    }
    if (!this.resumes.length) {
      this.showToast('error', 'Add a resume before applying.');
      return;
    }
    this.applyModalOpen = true;
  }

  async submitApplication(): Promise<void> {
    if (!this.job || !this.userId || !this.selectedResumeId || this.submitting || this.applied) {
      if (!this.selectedResumeId) {
        this.showToast('error', 'Select a resume to apply.');
      }
      return;
    }
    if (this.coverNote.length > 2000) {
      this.showToast('error', 'The note cannot exceed 2000 characters.');
      return;
    }
    this.submitting = true;
    try {
      const { error } = await this.sb.from('applications').insert({
        job_id: this.job.id,
        candidate_id: this.userId,
        resume_id: this.selectedResumeId,
        cover_note: this.coverNote.trim() || null
      });
      if (error) {
        if (error.code === '23505' || /unique constraint|duplicate key/i.test(error.message)) {
          this.applied = true;
          this.applyModalOpen = false;
          this.showToast('error', 'You have already applied to this job');
          return;
        }
        throw error;
      }
      this.applied = true;
      this.applyModalOpen = false;
      const { error: cleanupError } = await this.sb.from('saved_jobs')
        .delete().eq('user_id', this.userId).eq('job_id', this.job.id);
      this.saved = false;
      void this.refreshApplicationsCount();
      if (cleanupError) {
        this.showToast('error', cleanupError.message);
        return;
      }
      this.showToast('success', 'Your application has been submitted.');
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.submitting = false;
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

  private errorMessage(error: unknown): string {
    return error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.';
  }

  private async load(): Promise<void> {
    try {
      const jobId = this.detailRoute.snapshot.paramMap.get('id')
        ?? this.detailRoute.snapshot.paramMap.get('jobId')
        ?? this.detailRoute.snapshot.queryParamMap.get('jobId');
      if (!jobId) {
        throw new Error('Missing job ID.');
      }
      const { data: authData, error: userError } = await this.sb.auth.getUser();
      if (userError) {
        throw userError;
      }
      if (!authData.user) {
        throw new Error('Your session has expired. Please sign in again.');
      }
      const user = authData.user;
      this.userId = user.id;
      try {
        this.resumes = await this.resumeApi.list();
      } catch (error) {
        this.showToast('error', this.errorMessage(error));
      }
      this.defaultResumeId = this.resumes.find(resume => resume.is_default)?.id ?? '';
      this.selectedResumeId = this.defaultResumeId || this.resumes[0]?.id || '';
      const { data: job, error } = await this.sb.from('jobs').select('*').eq('id', jobId).single();
      if (error) {
        throw error;
      }
      this.job = job as JobDetails;
      const { data: application, error: applicationError } = await this.sb.from('applications')
        .select('id')
        .eq('job_id', jobId)
        .eq('candidate_id', user.id)
        .maybeSingle();
      if (applicationError) {
        throw applicationError;
      }
      this.applied = Boolean(application);
      const { data: savedJob, error: savedError } = await this.sb.from('saved_jobs')
        .select('job_id')
        .eq('user_id', user.id)
        .eq('job_id', jobId)
        .maybeSingle();
      if (savedError) {
        throw savedError;
      }
      this.saved = Boolean(savedJob);
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.loading = false;
    }
  }
}
