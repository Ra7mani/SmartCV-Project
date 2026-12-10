import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { CandidateItem, CandidatesResponse, MlApiService } from '../../core/ml-api.service';
import { RESUME_ANALYSIS_COLUMNS, ResumeAnalysisRow } from '../../core/resume-analysis';
import { SupabaseService } from '../../core/supabase.service';
import { IconRendererService } from '../../shared/services/icon-renderer.service';
import { TemplatePageBase } from '../template-page/template-page-base';
import { formatScore } from '../../core/score.util';

interface RecruiterJob {
  id: string;
  title: string;
  status: string;
}

type ResumeAnalysisSummary = ResumeAnalysisRow;

@Component({
  selector: 'app-candidates',
  templateUrl: './candidates.component.html',
  standalone: false
})
export class CandidatesPageComponent extends TemplatePageBase implements OnInit, OnDestroy {
  private readonly sb = inject(SupabaseService).client;
  private readonly mlApi = inject(MlApiService);
  private readonly icons = inject(IconRendererService);
  private readonly activatedRoute = inject(ActivatedRoute);
  private toastTimeout: ReturnType<typeof setTimeout> | null = null;
  private requestId = 0;

  jobs: RecruiterJob[] = [];
  selectedJobId = '';
  result: CandidatesResponse | null = null;
  analyses = new Map<string, ResumeAnalysisSummary>();
  shortlisted = new Set<string>();
  shortlistBusy = new Set<string>();
  shortlistedOnly = false;
  expandedAnalysis = new Set<string>();
  loading = true;
  searchText = '';
  statusFilter = '';
  minimumScore = 0;
  readonly statuses = ['in_review', 'interview', 'offer', 'rejected'] as const;
  toastType: 'success' | 'error' = 'success';
  toastMessage = '';

  override ngOnInit(): void {
    super.ngOnInit();
    void this.loadJobs();
  }

  override ngOnDestroy(): void {
    if (this.toastTimeout) {
      clearTimeout(this.toastTimeout);
    }
    super.ngOnDestroy();
  }

  get filteredItems(): CandidateItem[] {
    const query = this.searchText.trim().toLocaleLowerCase();
    return (this.result?.items ?? []).filter(item => {
      const analysis = item.application.resume_id
        ? this.analyses.get(item.application.resume_id)
        : undefined;
      const searchable = [
        item.candidate.full_name ?? '',
        item.candidate.headline ?? '',
        ...this.toTextList(analysis?.skills_technical),
        ...this.toTextList(analysis?.skills_soft),
      ].join(' ').toLocaleLowerCase();
      return (!query || searchable.includes(query))
        && (!this.statusFilter || item.application.status === this.statusFilter)
        && (!this.shortlistedOnly || this.shortlisted.has(item.application.id))
        && this.scorePercent(item.match.score) >= this.minimumScore;
    });
  }

  get jobTitle(): string {
    const job = this.jobs.find(candidate => candidate.id === this.selectedJobId);
    return job?.title ?? '';
  }

  get emptyMessage(): string {
    return this.result
      ? 'No applications match the filters.'
      : "Select one of your jobs to view its applications.";
  }

  onJobChange(event: Event): void {
    this.selectedJobId = (event.currentTarget as HTMLSelectElement).value;
    void this.loadCandidates();
  }

  isEditableStatus(status: string): boolean {
    return (this.statuses as readonly string[]).includes(status);
  }

  async updateStatus(item: CandidateItem, event: Event): Promise<void> {
    const status = (event.currentTarget as HTMLSelectElement).value;
    if (!this.statuses.includes(status as typeof this.statuses[number])) {
      this.showToast('error', 'Invalid application status.');
      return;
    }
    try {
      const { error } = await this.sb.from('applications')
        .update({ status })
        .eq('id', item.application.id);
      if (error) {
        throw error;
      }
      item.application.status = status;
      this.showToast('success', 'Application status updated.');
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    }
  }

  toggleAnalysis(item: CandidateItem): void {
    if (this.expandedAnalysis.has(item.application.id)) {
      this.expandedAnalysis.delete(item.application.id);
    } else {
      this.expandedAnalysis.add(item.application.id);
    }
  }

  async toggleShortlist(item: CandidateItem): Promise<void> {
    const applicationId = item.application.id;
    if (this.shortlistBusy.has(applicationId)) {
      return;
    }
    this.shortlistBusy.add(applicationId);
    const wasShortlisted = this.shortlisted.has(applicationId);
    try {
      const recruiterId = await this.getUserId();
      if (wasShortlisted) {
        const { error } = await this.sb.from('shortlists').delete()
          .eq('recruiter_id', recruiterId)
          .eq('application_id', applicationId);
        if (error) {
          throw error;
        }
        this.shortlisted.delete(applicationId);
        this.showToast('success', 'Removed from shortlist');
      } else {
        const { error } = await this.sb.from('shortlists')
          .insert({ recruiter_id: recruiterId, application_id: applicationId });
        if (error && error.code !== '23505') {
          throw error;
        }
        // 23505 : déjà présélectionné, on synchronise simplement le bouton.
        this.shortlisted.add(applicationId);
        if (!error) {
          this.showToast('success', 'Candidate shortlisted');
        }
      }
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.shortlistBusy.delete(applicationId);
    }
  }

  candidateName(item: CandidateItem): string {
    return item.candidate.full_name?.trim() || 'Candidate';
  }

  candidateInitials(item: CandidateItem): string {
    const parts = (item.candidate.full_name ?? '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) {
      return 'C';
    }
    return parts.slice(0, 2).map(part => part.charAt(0)).join('').toUpperCase();
  }

  statusLabel(status: string): string {
    const labels: Record<string, string> = {
      submitted: 'Submitted',
      in_review: 'In review',
      interview: 'Interview',
      offer: 'Offer',
      rejected: 'Rejected',
      withdrawn: 'Withdrawn'
    };
    return labels[status] ?? 'Unknown status';
  }

  statusBadgeClass(status: string): string {
    const classes: Record<string, string> = {
      submitted: 'badge-info',
      in_review: 'badge-warning',
      interview: 'badge-primary',
      offer: 'badge-success',
      rejected: 'badge-danger',
      withdrawn: 'badge-outline'
    };
    return classes[status] ?? '';
  }

  async openResume(item: CandidateItem): Promise<void> {
    await this.accessResume(item, false);
  }

  async downloadResume(item: CandidateItem): Promise<void> {
    await this.accessResume(item, true);
  }

  resumeSkills(item: CandidateItem): string[] {
    const analysis = this.resumeAnalysis(item);
    return [...this.toTextList(analysis?.skills_technical), ...this.toTextList(analysis?.skills_soft)];
  }

  resumeAnalysis(item: CandidateItem): ResumeAnalysisSummary | null {
    const resumeId = item.application.resume_id;
    return resumeId ? this.analyses.get(resumeId) ?? null : null;
  }

  resumeSections(item: CandidateItem): string[] {
    const raw = this.resumeAnalysis(item)?.parsed?.sections_found ?? [];
    return Array.isArray(raw) ? raw.map(value => this.valueText(value)).filter(Boolean) : [];
  }

  resumeParsed(item: CandidateItem): Array<{ name: string; value: string }> {
    const raw = this.resumeAnalysis(item)?.parsed;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return [];
    }
    return Object.entries(raw as Record<string, unknown>)
      .filter(([, value]) => value !== null && value !== undefined && value !== '')
      .map(([name, value]) => ({ name, value: this.valueText(value) }));
  }

  scorePercent(value: number): number {
    return formatScore(value);
  }

  fitLabel(value: CandidateItem['match']['predicted_class']): string {
    return value === 'good_fit' ? 'Good Fit' : value === 'potential_fit' ? 'Potential Fit' : 'No Fit';
  }

  fitClass(value: CandidateItem['match']['predicted_class']): string {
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
    return error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.';
  }

  private async getUserId(): Promise<string> {
    const { data, error } = await this.sb.auth.getUser();
    if (error) {
      throw error;
    }
    if (!data.user) {
      throw new Error('Your session has expired. Please sign in again.');
    }
    return data.user.id;
  }

  private async loadJobs(): Promise<void> {
    try {
      const userId = await this.getUserId();
      const { data, error } = await this.sb.from('jobs').select('*').eq('created_by', userId);
      if (error) {
        throw error;
      }
      this.jobs = ((data ?? []) as RecruiterJob[]).sort((a, b) =>
        Number(b.status === 'published') - Number(a.status === 'published')
      );
      const requestedJobId = this.activatedRoute.snapshot.queryParamMap.get('jobId');
      this.selectedJobId = this.jobs.some(job => job.id === requestedJobId)
        ? requestedJobId ?? ''
        : this.jobs[0]?.id ?? '';
      if (this.selectedJobId) {
        await this.loadCandidates();
      }
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.loading = false;
    }
  }

  private async loadCandidates(): Promise<void> {
    const currentRequest = ++this.requestId;
    if (!this.selectedJobId) {
      this.result = null;
      this.analyses = new Map();
      this.shortlisted = new Set();
      this.loading = false;
      return;
    }
    this.loading = true;
    try {
      const result = await this.mlApi.rankCandidates(this.selectedJobId);
      if (currentRequest !== this.requestId) {
        return;
      }
      this.result = result;
      const applicationIds = result.items.map(item => item.application.id);
      const resumeIds = [...new Set(result.items
        .map(item => item.application.resume_id)
        .filter((resumeId): resumeId is string => typeof resumeId === 'string' && resumeId.length > 0))];
      this.analyses = new Map();
      this.shortlisted = new Set();
      this.expandedAnalysis = new Set();
      if (resumeIds.length) {
        const { data, error } = await this.sb.from('resume_analyses')
          .select(RESUME_ANALYSIS_COLUMNS)
          .in('resume_id', resumeIds)
          .order('created_at', { ascending: false });
        if (error) {
          throw error;
        }
        for (const analysis of (data ?? []) as ResumeAnalysisSummary[]) {
          if (!this.analyses.has(analysis.resume_id)) {
            this.analyses.set(analysis.resume_id, analysis);
          }
        }
      }
      if (applicationIds.length) {
        const recruiterId = await this.getUserId();
        const { data, error } = await this.sb.from('shortlists')
          .select('id, application_id')
          .eq('recruiter_id', recruiterId);
        if (error) {
          throw error;
        }
        this.shortlisted = new Set((data ?? []).map(row => row.application_id as string));
      }
      setTimeout(() => this.icons.render());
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

  private toTextList(value: unknown): string[] {
    if (!Array.isArray(value)) {
      return [];
    }
    return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  }

  private valueText(value: unknown): string {
    if (typeof value === 'string') {
      return value;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    return JSON.stringify(value);
  }

  private async accessResume(item: CandidateItem, download: boolean): Promise<void> {
    const resumeId = item.application.resume_id;
    if (typeof resumeId !== 'string' || !resumeId) {
      return;
    }

    try {
      const { data: resume, error: resumeError } = await this.sb.from('resumes')
        .select('file_path, title')
        .eq('id', resumeId)
        .maybeSingle();
      if (resumeError || !resume?.file_path) {
        this.showToast('error', 'Resume unavailable (application withdrawn or resume deleted)');
        return;
      }

      const signedUrl = download
        ? await this.sb.storage.from('resumes').createSignedUrl(resume.file_path, 300, { download: resume.title })
        : await this.sb.storage.from('resumes').createSignedUrl(resume.file_path, 300);
      const { data, error } = signedUrl;
      if (error || !data?.signedUrl) {
        this.showToast('error', 'Resume unavailable (application withdrawn or resume deleted)');
        return;
      }
      if (download) {
        window.location.href = data.signedUrl;
      } else {
        window.open(data.signedUrl, '_blank');
      }
    } catch {
      this.showToast('error', 'Resume unavailable (application withdrawn or resume deleted)');
    }
  }
}
