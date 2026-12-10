import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { MlApiService } from '../../core/ml-api.service';
import { Resume, ResumeService } from '../../core/resume.service';
import { RESUME_ANALYSIS_COLUMNS, ResumeAnalysisRow } from '../../core/resume-analysis';
import { SupabaseService } from '../../core/supabase.service';
import { IconRendererService } from '../../shared/services/icon-renderer.service';
import { TemplatePageBase } from '../template-page/template-page-base';

type JsonRecord = Record<string, unknown>;

type ResumeAnalysis = Partial<ResumeAnalysisRow> & { resume_id: string };

interface QualityDetail {
  label: string;
  detail: string;
  passed: boolean;
}

interface AnalysisRecommendation {
  title: string;
  detail: string;
  priority: 'high' | 'medium' | 'low';
}

@Component({
  selector: 'app-cv-analysis',
  templateUrl: './cv-analysis.component.html',
  standalone: false
})
export class CvAnalysisPageComponent extends TemplatePageBase implements OnInit, OnDestroy {
  private readonly resumesApi = inject(ResumeService);
  private readonly mlApi = inject(MlApiService);
  private readonly sb = inject(SupabaseService).client;
  private readonly icons = inject(IconRendererService);
  private toastTimeout: ReturnType<typeof setTimeout> | null = null;

  resumes: Resume[] = [];
  selectedResumeId = '';
  analysis: ResumeAnalysis | null = null;
  loading = true;
  toastType: 'success' | 'error' = 'success';
  toastMessage = '';
  readonly skeletonRows = [0, 1, 2, 3, 4];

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

  get qualityScore(): number {
    const score = Number(this.analysis?.quality_score ?? 0);
    return Number.isFinite(score) ? Math.min(100, Math.max(0, score)) : 0;
  }

  get qualityDetails(): QualityDetail[] {
    const raw = this.analysis?.quality_details;
    if (Array.isArray(raw)) {
      return raw.map((item, index) => this.toQualityDetail(item, `Check ${index + 1}`));
    }
    if (this.isRecord(raw)) {
      return Object.entries(raw).map(([label, item]) => this.toQualityDetail(item, label));
    }
    return [];
  }

  get recommendations(): AnalysisRecommendation[] {
    const raw = this.analysis?.recommendations;
    if (!Array.isArray(raw)) {
      return [];
    }

    return raw.map((item, index) => {
      const record = this.asRecord(item);
      const priority = this.priority(record['priority']);
      return {
        title: this.asText(record['title'] ?? record['recommendation'] ?? record['name'] ?? item) || `Recommendation ${index + 1}`,
        detail: this.asText(record['description'] ?? record['detail'] ?? record['message']),
        priority
      };
    }).sort((a, b) => this.priorityOrder(a.priority) - this.priorityOrder(b.priority));
  }

  get sectionsFound(): string[] {
    return this.toTextList(this.analysis?.parsed?.sections_found ?? []);
  }

  get technicalSkills(): string[] {
    return this.toTextList(this.analysis?.skills_technical);
  }

  get softSkills(): string[] {
    return this.toTextList(this.analysis?.skills_soft);
  }

  get parsed(): JsonRecord {
    return this.asRecord(this.analysis?.parsed);
  }

  get contactEntries(): Array<{ label: string; value: string }> {
    const contact = this.parsed['contact'];
    if (typeof contact === 'string') {
      return contact.trim() ? [{ label: 'Contact', value: contact }] : [];
    }
    if (!this.isRecord(contact)) {
      return [];
    }
    return Object.entries(contact)
      .map(([label, value]) => ({ label, value: this.asText(value) }))
      .filter(entry => entry.value.length > 0);
  }

  get yearsExperience(): string {
    return this.asText(this.parsed['years_experience']) || 'Not detected';
  }

  get educationLevel(): string {
    const level = Number(this.parsed['education_level'] ?? 0);
    const labels: Record<number, string> = {
      0: 'Not detected',
      1: 'Associate/Bachelor',
      2: 'Master',
      3: 'PhD'
    };
    return labels[level] ?? 'Not detected';
  }

  onResumeChange(event: Event): void {
    const select = event.currentTarget as HTMLSelectElement;
    this.selectedResumeId = select.value;
    this.analysis = null;
    if (this.selectedResumeId) {
      void this.loadLatestAnalysis();
    }
  }

  async analyze(): Promise<void> {
    if (!this.selectedResumeId || this.loading) {
      return;
    }
    this.loading = true;
    this.toastMessage = '';
    try {
      const result = await this.mlApi.analyzeResume(this.selectedResumeId);
      const latest = await this.fetchLatestAnalysis(this.selectedResumeId);
      this.analysis = latest ?? this.analysisFromResponse(result, this.selectedResumeId);
      if (!this.analysis) {
        throw new Error('The analysis completed, but no result was returned.');
      }
      this.showToast('success', 'Analysis complete.');
      this.renderIcons();
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.loading = false;
    }
  }

  ringOffset(radius: number): number {
    const circumference = 2 * Math.PI * radius;
    return circumference * (1 - this.qualityScore / 100);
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
      const defaultResume = this.resumes.find(resume => resume.is_default);
      this.selectedResumeId = (defaultResume ?? this.resumes[0])?.id ?? '';
      if (this.selectedResumeId) {
        await this.loadLatestAnalysis();
      }
      this.renderIcons();
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.loading = false;
    }
  }

  private async loadLatestAnalysis(): Promise<void> {
    const resumeId = this.selectedResumeId;
    if (!resumeId) {
      this.analysis = null;
      return;
    }

    this.loading = true;
    try {
      const analysis = await this.fetchLatestAnalysis(resumeId);
      if (this.selectedResumeId === resumeId) {
        this.analysis = analysis;
      }
    } catch (error) {
      if (this.selectedResumeId === resumeId) {
        this.showToast('error', this.errorMessage(error));
      }
    } finally {
      this.loading = false;
    }
  }

  private async fetchLatestAnalysis(resumeId: string): Promise<ResumeAnalysis | null> {
    const { data, error } = await this.sb.from('resume_analyses')
      .select(RESUME_ANALYSIS_COLUMNS)
      .eq('resume_id', resumeId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      throw error;
    }
    return data as ResumeAnalysis | null;
  }

  private analysisFromResponse(result: unknown, resumeId: string): ResumeAnalysis | null {
    const record = this.asRecord(result);
    const nested = this.asRecord(record['analysis']);
    const candidate = Object.keys(nested).length ? nested : record;
    return Object.keys(candidate).length
      ? { ...candidate, resume_id: resumeId } as ResumeAnalysis
      : null;
  }

  private toQualityDetail(value: unknown, fallbackLabel: string): QualityDetail {
    const record = this.asRecord(value);
    const status = this.asText(record['status'] ?? record['result'] ?? (typeof value === 'string' ? value : '')).toLowerCase();
    const explicitStatus = record['passed'] ?? record['success'] ?? record['is_valid'];
    const passed = typeof value === 'boolean'
      ? value
      : explicitStatus !== undefined
        ? Boolean(explicitStatus)
        : ['pass', 'passed', 'success', 'ok', 'true'].includes(status);
    return {
      label: this.asText(record['label'] ?? record['name'] ?? record['key']) || fallbackLabel,
      detail: this.asText(record['detail'] ?? record['message'] ?? record['description'] ??
        (typeof value === 'string' ? value : '')),
      passed
    };
  }

  private toTextList(value: unknown): string[] {
    if (!Array.isArray(value)) {
      return this.asText(value) ? [this.asText(value)] : [];
    }
    return value.map(item => {
      const record = this.asRecord(item);
      return this.asText(record['name'] ?? record['label'] ?? item);
    }).filter(Boolean);
  }

  private priority(value: unknown): 'high' | 'medium' | 'low' {
    const priority = this.asText(value).toLowerCase();
    return priority === 'high' || priority === 'medium' ? priority : 'low';
  }

  private priorityOrder(priority: AnalysisRecommendation['priority']): number {
    return priority === 'high' ? 0 : priority === 'medium' ? 1 : 2;
  }

  private asRecord(value: unknown): JsonRecord {
    return this.isRecord(value) ? value : {};
  }

  private isRecord(value: unknown): value is JsonRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private asText(value: unknown): string {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    if (Array.isArray(value)) {
      return value.map(item => this.asText(item)).filter(Boolean).join(', ');
    }
    return '';
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.';
  }

  private renderIcons(): void {
    setTimeout(() => this.icons.render());
  }
}
