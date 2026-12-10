import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { MlApiService, RecommendationItem, RecommendationsResponse } from '../../core/ml-api.service';
import { Resume, ResumeService } from '../../core/resume.service';
import { IconRendererService } from '../../shared/services/icon-renderer.service';
import { TemplatePageBase } from '../template-page/template-page-base';
import { formatScore } from '../../core/score.util';

@Component({
  selector: 'app-recommendations',
  templateUrl: './recommendations.component.html',
  standalone: false
})
export class RecommendationsPageComponent extends TemplatePageBase implements OnInit, OnDestroy {
  private readonly resumeApi = inject(ResumeService);
  private readonly mlApi = inject(MlApiService);
  private readonly icons = inject(IconRendererService);
  private toastTimeout: ReturnType<typeof setTimeout> | null = null;
  private requestId = 0;

  resumes: Resume[] = [];
  selectedResumeId = '';
  response: RecommendationsResponse | null = null;
  loading = true;
  minimumScore = 0;
  fitFilter = '';
  toastType: 'success' | 'error' = 'success';
  toastMessage = '';
  savingJobs = new Set<string>();
  savedJobs = new Set<string>();
  readonly skeletonRows = [0, 1, 2, 3];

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

  get filteredItems(): RecommendationItem[] {
    return (this.response?.items ?? []).filter(item =>
      this.scorePercent(item.match.score) >= this.minimumScore
      && (!this.fitFilter || item.match.predicted_class === this.fitFilter)
    );
  }

  onResumeChange(event: Event): void {
    this.selectedResumeId = (event.currentTarget as HTMLSelectElement).value;
    void this.fetchRecommendations();
  }

  async calculateMore(): Promise<void> {
    await this.fetchRecommendations();
  }

  async toggleSaved(jobId: string): Promise<void> {
    if (this.savingJobs.has(jobId)) {
      return;
    }
    this.savingJobs.add(jobId);
    try {
      if (this.savedJobs.has(jobId)) {
        await this.applicationApi.removeSaved(jobId);
        this.savedJobs.delete(jobId);
      } else {
        await this.applicationApi.saveJob(jobId);
        this.savedJobs.add(jobId);
        this.showToast('success', 'Job saved');
      }
    } catch (error) {
      console.error('Unable to update saved job.', error);
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.savingJobs.delete(jobId);
    }
  }

  scorePercent(value: number): number {
    return formatScore(value);
  }

  fitLabel(value: RecommendationItem['match']['predicted_class']): string {
    return value === 'good_fit' ? 'Good Fit' : value === 'potential_fit' ? 'Potential Fit' : 'No Fit';
  }

  fitClass(value: RecommendationItem['match']['predicted_class']): string {
    return value === 'good_fit' ? 'fit-good' : value === 'potential_fit' ? 'fit-potential' : 'fit-no';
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
    const message = error instanceof Error ? error.message : (error as { message?: unknown } | null)?.message;
    return typeof message === 'string' && message ? message : 'Something went wrong. Please try again.';
  }

  private async load(): Promise<void> {
    try {
      this.resumes = await this.resumeApi.list();
      this.selectedResumeId = this.resumes.find(resume => resume.is_default)?.id
        ?? this.resumes[0]?.id
        ?? '';
      if (!this.selectedResumeId) {
        this.showToast('error', 'Add a resume before viewing your recommendations.');
        return;
      }
      try {
        this.savedJobs = await this.applicationApi.savedJobIds();
      } catch (error) {
        console.error('Unable to load saved jobs.', error);
        this.showToast('error', this.errorMessage(error));
      }
      await this.fetchRecommendations();
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.loading = false;
    }
  }

  private async fetchRecommendations(): Promise<void> {
    const currentRequest = ++this.requestId;
    if (!this.selectedResumeId) {
      this.response = null;
      this.loading = false;
      return;
    }
    this.loading = true;
    try {
      const result = await this.mlApi.recommendations(this.selectedResumeId);
      if (currentRequest === this.requestId) {
        this.response = result;
        setTimeout(() => this.icons.render());
      }
    } catch (error) {
      if (currentRequest === this.requestId) {
        this.showToast('error', this.errorMessage(error));
      }
    } finally {
      if (currentRequest === this.requestId) {
        this.loading = false;
      }
    }
  }
}
