import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { ParsedResume } from '../../core/resume-analysis';
import { ProfileService } from '../../core/profile.service';
import { IconRendererService } from '../../shared/services/icon-renderer.service';
import { TemplatePageBase } from '../template-page/template-page-base';

const HEADLINE_MAX = 200;
const SUMMARY_MAX = 2000;
const EDUCATION_LABELS: Record<number, string> = { 0: 'Not detected', 1: 'Associate/Bachelor', 2: 'Master', 3: 'PhD' };
const CONTACT_LABELS: Array<[string, string]> = [['email', 'Email'], ['phone', 'Phone'], ['linkedin', 'LinkedIn'], ['github', 'GitHub']];

interface ProfileForm {
  full_name: string;
  headline: string;
  summary: string;
  company_name: string;
  is_discoverable: boolean;
}

@Component({
  selector: 'app-profile',
  templateUrl: './profile.component.html',
  standalone: false
})
export class ProfilePageComponent extends TemplatePageBase implements OnInit, OnDestroy {
  private readonly profileService = inject(ProfileService);
  private readonly icons = inject(IconRendererService);
  private toastTimeout: ReturnType<typeof setTimeout> | null = null;

  readonly headlineMax = HEADLINE_MAX;
  readonly summaryMax = SUMMARY_MAX;

  loading = true;
  saving = false;
  editOpen = false;
  form: ProfileForm = { full_name: '', headline: '', summary: '', company_name: '', is_discoverable: false };
  resumeCount = 0;
  hasAnalysis = false;
  skills: string[] = [];
  qualityScore: number | null = null;
  yearsExperience: number | null = null;
  educationLabel = '';
  contact: Array<{ label: string; value: string }> = [];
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

  get email(): string {
    return this.profileService.email();
  }

  get profile(): ProfileForm {
    const data = this.profileService.profile();
    return {
      full_name: data?.full_name ?? '',
      headline: data?.headline ?? '',
      summary: data?.summary ?? '',
      company_name: data?.company_name ?? '',
      is_discoverable: !!data?.is_discoverable
    };
  }

  get isRecruiter(): boolean {
    return this.profileService.role() === 'recruiter';
  }

  get initials(): string {
    const parts = this.profile.full_name.trim().split(/\s+/).filter(Boolean);
    return parts.length ? parts.slice(0, 2).map(part => part[0]).join('').toUpperCase() : (this.email.charAt(0).toUpperCase() || '');
  }

  get criteria(): Array<{ label: string; ok: boolean }> {
    const profile = this.profile;
    const base = [
      { label: 'Add your full name', ok: !!profile.full_name.trim() },
      { label: this.isRecruiter ? 'Add your job title' : 'Add a professional headline', ok: !!profile.headline.trim() }
    ];
    if (this.isRecruiter) {
      return [...base, { label: "Add your company name", ok: !!profile.company_name.trim() }];
    }
    return [
      ...base,
      { label: 'Write a summary', ok: !!profile.summary.trim() },
      { label: 'Add at least one resume', ok: this.resumeCount > 0 },
      { label: 'Analyze your resume', ok: this.hasAnalysis }
    ];
  }

  get missing(): string[] {
    return this.criteria.filter(item => !item.ok).map(item => item.label);
  }

  get completion(): number {
    const items = this.criteria;
    return Math.round((items.filter(item => item.ok).length / items.length) * 100);
  }

  get ringOffset(): number {
    return 2 * Math.PI * 38 * (1 - this.completion / 100);
  }

  openEdit(): void {
    this.form = { ...this.profile };
    this.editOpen = true;
  }

  async save(): Promise<void> {
    if (this.saving) {
      return;
    }
    const fullName = this.form.full_name.trim();
    if (!fullName) {
      this.showToast('error', 'Full name is required.');
      return;
    }
    if (this.form.headline.length > HEADLINE_MAX) {
      this.showToast('error', `The headline cannot exceed ${HEADLINE_MAX} characters.`);
      return;
    }
    if (!this.isRecruiter && this.form.summary.length > SUMMARY_MAX) {
      this.showToast('error', `The summary cannot exceed ${SUMMARY_MAX} characters.`);
      return;
    }
    this.saving = true;
    try {
      if (this.isRecruiter) {
        await this.profileService.save({
          full_name: fullName,
          headline: this.form.headline.trim() || null,
          company_name: this.form.company_name.trim() || null
        });
      } else {
        await this.profileService.save({
          full_name: fullName,
          headline: this.form.headline.trim() || null,
          summary: this.form.summary.trim() || null,
          is_discoverable: this.form.is_discoverable
        });
      }
      this.editOpen = false;
      this.showToast('success', 'Profile saved');
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.saving = false;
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
    if (error instanceof Error) {
      return error.message;
    }
    const message = (error as { message?: unknown } | null)?.message;
    return typeof message === 'string' && message ? message : 'Something went wrong. Please try again.';
  }

  private async load(): Promise<void> {
    try {
      await this.profileService.load();
      if (!this.isRecruiter) {
        const { resumeCount, analysis } = await this.profileService.latestAnalysis();
        this.resumeCount = resumeCount;
        this.applyAnalysis(analysis);
      }
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.loading = false;
      setTimeout(() => this.icons.render());
    }
  }

  private applyAnalysis(analysis: Awaited<ReturnType<ProfileService['latestAnalysis']>>['analysis']): void {
    if (!analysis) {
      return;
    }
    this.hasAnalysis = true;
    const toList = (value: unknown): string[] =>
      Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
    this.skills = [...new Set([...toList(analysis.skills_technical), ...toList(analysis.skills_soft)])];
    this.qualityScore = typeof analysis.quality_score === 'number' ? Math.round(analysis.quality_score) : null;
    const parsed = (analysis.parsed ?? {}) as ParsedResume;
    this.yearsExperience = typeof parsed.years_experience === 'number' ? parsed.years_experience : null;
    this.educationLabel = EDUCATION_LABELS[Number(parsed.education_level ?? 0)] ?? EDUCATION_LABELS[0];
    const contact = parsed.contact;
    this.contact = contact && typeof contact === 'object'
      ? CONTACT_LABELS
        .map(([key, label]) => {
          const value = (contact as Record<string, unknown>)[key];
          return { label, value: value === null || value === undefined ? '' : String(value).trim() };
        })
        .filter(item => item.value)
      : [];
  }
}
