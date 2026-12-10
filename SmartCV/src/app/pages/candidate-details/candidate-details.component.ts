import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { RESUME_ANALYSIS_COLUMNS } from '../../core/resume-analysis';
import { SupabaseService } from '../../core/supabase.service';
import { TemplatePageBase } from '../template-page/template-page-base';
import { formatScore } from '../../core/score.util';

type DataRecord = Record<string, unknown>;

@Component({
  selector: 'app-candidate-details',
  templateUrl: './candidate-details.component.html',
  standalone: false
})
export class CandidateDetailsPageComponent extends TemplatePageBase implements OnInit, OnDestroy {
  private readonly detailRoute = inject(ActivatedRoute);
  private readonly sb = inject(SupabaseService).client;
  private toastTimeout: ReturnType<typeof setTimeout> | null = null;

  application: DataRecord | null = null;
  profile: DataRecord | null = null;
  analysis: DataRecord | null = null;
  match: DataRecord | null = null;
  loading = true;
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

  get candidateName(): string {
    return this.text(this.profile?.['full_name']) || 'Candidate';
  }

  get canViewResume(): boolean {
    const resumeId = this.application?.['resume_id'];
    return typeof resumeId === 'string' && resumeId.length > 0;
  }

  get headline(): string {
    return this.text(this.profile?.['headline']) || this.text(this.analysis?.['headline']);
  }

  get profileEntries(): Array<{ name: string; value: string }> {
    if (!this.profile) {
      return [];
    }
    return ['email', 'phone', 'location', 'bio', 'website', 'linkedin_url', 'github_url']
      .filter(name => this.profile?.[name] !== null && this.profile?.[name] !== undefined && this.profile?.[name] !== '')
      .map(name => ({ name, value: this.stringify(this.profile?.[name]) }));
  }

  get applicationDate(): string | null {
    return this.text(this.application?.['created_at']) || null;
  }

  get analysisDate(): string | null {
    return this.text(this.analysis?.['created_at']) || null;
  }

  get matchedSkills(): string[] {
    return this.textList(this.match?.['matched_skills']);
  }

  get missingSkills(): string[] {
    return this.textList(this.match?.['missing_skills']);
  }

  get matchExplanation(): string {
    return this.text(this.match?.['explanation']) || this.text(this.match?.['reason'])
      || (this.match?.['explanation'] !== undefined ? this.stringify(this.match['explanation']) : '');
  }

  get fitLabel(): string {
    const fit = this.text(this.match?.['predicted_class']);
    return fit === 'good_fit' ? 'Good Fit' : fit === 'potential_fit' ? 'Potential Fit' : 'No Fit';
  }

  get fitClass(): string {
    const fit = this.text(this.match?.['predicted_class']);
    return fit === 'good_fit' ? 'fit-good' : fit === 'potential_fit' ? 'fit-potential' : 'fit-no';
  }

  get skills(): string[] {
    return [...this.textList(this.analysis?.['skills_technical']), ...this.textList(this.analysis?.['skills_soft'])];
  }

  get sections(): Array<{ name: string; value: string }> {
    const parsed = this.analysis?.['parsed'];
    const raw = this.isRecord(parsed) ? parsed['sections_found'] : undefined;
    if (Array.isArray(raw)) {
      return raw.map((entry, index) => ({ name: `Section ${index + 1}`, value: this.stringify(entry) }));
    }
    if (this.isRecord(raw)) {
      return Object.entries(raw)
        .filter(([, value]) => value !== null && value !== undefined && value !== false)
        .map(([name, value]) => ({ name, value: value === true ? 'Present' : this.stringify(value) }));
    }
    return [];
  }

  get parsedEntries(): Array<{ name: string; value: string }> {
    if (!this.isRecord(this.analysis?.['parsed'])) {
      return [];
    }
    return Object.entries(this.analysis?.['parsed'] as DataRecord)
      .filter(([, value]) => value !== null && value !== undefined && value !== '')
      .map(([name, value]) => ({ name, value: this.stringify(value) }));
  }

  scorePercent(value: unknown): number {
    return formatScore(Number(value ?? 0));
  }

  statusLabel(status: unknown): string {
    const labels: Record<string, string> = {
      submitted: 'Submitted',
      in_review: 'In review',
      interview: 'Interview',
      offer: 'Offer',
      rejected: 'Rejected',
      withdrawn: 'Withdrawn'
    };
    return labels[String(status)] ?? 'Unknown status';
  }

  async openResume(): Promise<void> {
    await this.accessResume(false);
  }

  async downloadResume(): Promise<void> {
    await this.accessResume(true);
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
    const applicationId = this.detailRoute.snapshot.paramMap.get('applicationId');
    if (!applicationId) {
      this.showToast('error', 'Missing application ID.');
      this.loading = false;
      return;
    }
    try {
      const { data: application, error } = await this.sb.from('applications')
        .select('*')
        .eq('id', applicationId)
        .single();
      if (error) {
        throw error;
      }
      this.application = application as DataRecord;
      const candidateId = String(application['candidate_id']);
      const resumeId = typeof application['resume_id'] === 'string' ? application['resume_id'] : null;
      const jobId = String(application['job_id']);
      const profileResult = await this.sb.from('profiles').select('*').eq('id', candidateId).maybeSingle();
      if (profileResult.error) {
        throw profileResult.error;
      }
      this.profile = profileResult.data as DataRecord | null;
      if (resumeId) {
        const [analysisResult, matchResult] = await Promise.all([
          this.sb.from('resume_analyses').select(RESUME_ANALYSIS_COLUMNS).eq('resume_id', resumeId)
            .order('created_at', { ascending: false }).limit(1).maybeSingle(),
          this.sb.from('matches').select('*').eq('resume_id', resumeId).eq('job_id', jobId)
            .order('created_at', { ascending: false }).limit(1).maybeSingle()
        ]);
        if (analysisResult.error) {
          throw analysisResult.error;
        }
        if (matchResult.error) {
          throw matchResult.error;
        }
        this.analysis = analysisResult.data as DataRecord | null;
        this.match = matchResult.data as DataRecord | null;
      }
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.loading = false;
    }
  }

  private text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
  }

  private textList(value: unknown): string[] {
    if (!Array.isArray(value)) {
      return [];
    }
    return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  }

  private stringify(value: unknown): string {
    if (typeof value === 'string') {
      return value;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    return JSON.stringify(value);
  }

  private isRecord(value: unknown): value is DataRecord {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  private async accessResume(download: boolean): Promise<void> {
    const resumeId = this.application?.['resume_id'];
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
