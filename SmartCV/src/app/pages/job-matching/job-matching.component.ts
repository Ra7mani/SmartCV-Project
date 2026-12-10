import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { MatchResult, MlApiService } from '../../core/ml-api.service';
import { Resume, ResumeService } from '../../core/resume.service';
import { SupabaseService } from '../../core/supabase.service';
import { IconRendererService } from '../../shared/services/icon-renderer.service';
import { TemplatePageBase } from '../template-page/template-page-base';
import { formatProbability, formatScore } from '../../core/score.util';

interface PublishedJob {
  id: string;
  title: string;
  company: string | null;
  description: string | null;
}

@Component({
  selector: 'app-job-matching',
  templateUrl: './job-matching.component.html',
  standalone: false
})
export class JobMatchingPageComponent extends TemplatePageBase implements OnInit, OnDestroy {
  private readonly resumesApi = inject(ResumeService);
  private readonly mlApi = inject(MlApiService);
  private readonly sb = inject(SupabaseService).client;
  private readonly icons = inject(IconRendererService);
  private toastTimeout: ReturnType<typeof setTimeout> | null = null;

  resumes: Resume[] = [];
  jobs: PublishedJob[] = [];
  selectedResumeId = '';
  selectedJobId = '';
  source: 'paste' | 'list' = 'paste';
  jobTitle = '';
  description = '';
  result: MatchResult | null = null;
  loading = true;
  matching = false;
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

  get selectedResume(): Resume | null {
    return this.resumes.find(resume => resume.id === this.selectedResumeId) ?? null;
  }

  get selectedJob(): PublishedJob | null {
    return this.jobs.find(job => job.id === this.selectedJobId) ?? null;
  }

  get descriptionLength(): number {
    return this.description.trim().length;
  }

  get canMatch(): boolean {
    return Boolean(this.selectedResumeId && !this.matching &&
      (this.source === 'paste' ? this.descriptionLength >= 30 : this.selectedJobId));
  }

  setSource(source: 'paste' | 'list'): void {
    this.source = source;
  }

  onResumeChange(event: Event): void {
    this.selectedResumeId = (event.currentTarget as HTMLSelectElement).value;
    this.result = null;
  }

  async runMatch(): Promise<void> {
    if (!this.canMatch) {
      if (this.source === 'paste' && this.descriptionLength < 30) {
        this.showToast('error', 'The description must contain at least 30 characters.');
      } else if (this.source === 'list' && !this.selectedJobId) {
        this.showToast('error', 'Select a published job.');
      } else if (!this.selectedResumeId) {
        this.showToast('error', 'Select a resume.');
      }
      return;
    }

    this.matching = true;
    this.result = null;
    try {
      this.result = this.source === 'paste'
        ? await this.mlApi.matchPastedJob(this.selectedResumeId, this.jobTitle.trim(), this.description.trim())
        : await this.mlApi.match(this.selectedResumeId, this.selectedJobId);
      this.showToast('success', 'Matching analysis complete.');
      this.renderIcons();
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.matching = false;
    }
  }

  scorePercent(value: number): number {
    return formatScore(value);
  }

  ringOffset(radius: number): number {
    const circumference = 2 * Math.PI * radius;
    const score = this.scorePercent(this.result?.score ?? 0);
    return circumference * (1 - score / 100);
  }

  probabilityPercent(value: number): number {
    return formatProbability(value);
  }

  fitLabel(value: MatchResult['predicted_class']): string {
    const labels: Record<MatchResult['predicted_class'], string> = {
      good_fit: 'Good Fit',
      potential_fit: 'Potential Fit',
      no_fit: 'No Fit'
    };
    return labels[value];
  }

  fitClass(value: MatchResult['predicted_class']): string {
    const classes: Record<MatchResult['predicted_class'], string> = {
      good_fit: 'fit-good',
      potential_fit: 'fit-potential',
      no_fit: 'fit-no'
    };
    return classes[value];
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

  private async load(): Promise<void> {
    this.loading = true;
    try {
      this.resumes = await this.resumesApi.list();
      this.selectedResumeId = (this.resumes.find(resume => resume.is_default) ?? this.resumes[0])?.id ?? '';
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    }

    try {
      const { data, error } = await this.sb.from('jobs')
        .select('id, title, company, description')
        .eq('status', 'published')
        .eq('origin', 'posted')
        .order('created_at', { ascending: false });
      if (error) {
        throw error;
      }
      this.jobs = (data ?? []) as PublishedJob[];
      this.selectedJobId = this.jobs[0]?.id ?? '';
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.loading = false;
      this.renderIcons();
    }
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.';
  }

  private renderIcons(): void {
    setTimeout(() => this.icons.render());
  }
}
