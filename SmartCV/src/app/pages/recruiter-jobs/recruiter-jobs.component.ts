import { DOCUMENT } from '@angular/common';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { SupabaseService } from '../../core/supabase.service';
import { IconRendererService } from '../../shared/services/icon-renderer.service';
import { TemplatePageBase } from '../template-page/template-page-base';

type JobStatus = 'published' | 'draft' | 'closed';
type EmploymentType = 'full_time' | 'part_time' | 'internship' | 'contract' | 'freelance';
type EducationLevel = 'none' | 'bachelor' | 'master' | 'engineer' | 'phd';
type SkillField = 'required_skills' | 'preferred_skills';

interface RecruiterJob {
  id: string;
  title: string;
  company: string | null;
  location: string | null;
  employment_type: EmploymentType | null;
  description: string | null;
  required_skills: string[] | null;
  preferred_skills: string[] | null;
  min_years_experience: number | null;
  education_level: EducationLevel | null;
  status: JobStatus;
  created_at: string | null;
}

interface JobForm {
  title: string;
  company: string;
  location: string;
  employment_type: EmploymentType;
  description: string;
  required_skills: string[];
  preferred_skills: string[];
  min_years_experience: number;
  education_level: EducationLevel;
}

interface JobValidationData {
  title: string | null;
  company: string | null;
  location: string | null;
  employment_type: string | null;
  description: string | null;
  min_years_experience: number | null;
  education_level: string | null;
}

@Component({
  selector: 'app-recruiter-jobs',
  templateUrl: './recruiter-jobs.component.html',
  standalone: false
})
export class RecruiterJobsPageComponent extends TemplatePageBase implements OnInit, OnDestroy {
  private readonly sb = inject(SupabaseService).client;
  private readonly pageDocument = inject(DOCUMENT);
  private readonly icons = inject(IconRendererService);
  private toastTimeout: ReturnType<typeof setTimeout> | null = null;
  private userId = '';

  readonly employmentTypes: EmploymentType[] = ['full_time', 'part_time', 'internship', 'contract', 'freelance'];
  readonly educationLevels: EducationLevel[] = ['none', 'bachelor', 'master', 'engineer', 'phd'];
  jobs: RecruiterJob[] = [];
  applicantCounts = new Map<string, number | null>();
  loading = true;
  saving = false;
  activeTab: 'all' | JobStatus = 'all';
  searchText = '';
  editingJobId: string | null = null;
  requiredSkillInput = '';
  preferredSkillInput = '';
  form: JobForm = this.emptyForm();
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

  get filteredJobs(): RecruiterJob[] {
    const query = this.searchText.trim().toLocaleLowerCase();
    return this.jobs.filter(job =>
      (this.activeTab === 'all' || job.status === this.activeTab)
      && (!query || job.title.toLocaleLowerCase().includes(query))
    );
  }

  countStatus(status: JobStatus): number {
    return this.jobs.filter(job => job.status === status).length;
  }

  setTab(tab: 'all' | JobStatus): void {
    this.activeTab = tab;
  }

  openCreateModal(): void {
    this.editingJobId = null;
    this.form = this.emptyForm();
    this.requiredSkillInput = '';
    this.preferredSkillInput = '';
  }

  openEditModal(job: RecruiterJob): void {
    this.editingJobId = job.id;
    this.form = {
      title: job.title,
      company: job.company ?? '',
      location: job.location ?? '',
      employment_type: job.employment_type ?? 'full_time',
      description: job.description ?? '',
      required_skills: [...(job.required_skills ?? [])],
      preferred_skills: [...(job.preferred_skills ?? [])],
      min_years_experience: job.min_years_experience ?? 0,
      education_level: job.education_level ?? 'none'
    };
    this.requiredSkillInput = '';
    this.preferredSkillInput = '';
  }

  addSkill(field: SkillField, event: Event): void {
    event.preventDefault();
    const input = event.currentTarget as HTMLInputElement;
    const skill = input.value.trim();
    if (!skill) {
      return;
    }
    const skills = this.form[field];
    if (!skills.some(existing => existing.toLocaleLowerCase() === skill.toLocaleLowerCase())) {
      skills.push(skill);
    }
    input.value = '';
    if (field === 'required_skills') {
      this.requiredSkillInput = '';
    } else {
      this.preferredSkillInput = '';
    }
    setTimeout(() => this.icons.render());
  }

  removeSkill(field: SkillField, skill: string): void {
    this.form[field] = this.form[field].filter(existing => existing !== skill);
  }

  async save(status: Extract<JobStatus, 'draft' | 'published'>): Promise<void> {
    const validationError = this.validateForm(this.form);
    if (validationError) {
      this.showToast('error', validationError);
      return;
    }
    if (this.saving) {
      return;
    }

    this.saving = true;
    try {
      const userId = await this.getUserId();
      const payload = {
        title: this.form.title.trim(),
        company: this.form.company.trim(),
        location: this.form.location.trim(),
        employment_type: this.form.employment_type,
        description: this.form.description.trim(),
        required_skills: [...this.form.required_skills],
        preferred_skills: [...this.form.preferred_skills],
        min_years_experience: Number(this.form.min_years_experience),
        education_level: this.form.education_level,
        status
      };

      const result = this.editingJobId
        ? await this.sb.from('jobs').update(payload)
            .eq('id', this.editingJobId)
            .eq('created_by', userId)
        : await this.sb.from('jobs').insert({ ...payload, created_by: userId, origin: 'posted' });
      if (result.error) {
        throw result.error;
      }

      this.closeJobModal();
      this.showToast('success', status === 'published' ? 'Job published.' : 'Draft saved.');
      await this.loadJobs();
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.saving = false;
    }
  }

  async updateStatus(job: RecruiterJob, status: JobStatus): Promise<void> {
    if (this.saving) {
      return;
    }
    if (status === 'published') {
      const validationError = this.validateForm({
        title: job.title,
        company: job.company,
        location: job.location,
        employment_type: job.employment_type,
        description: job.description,
        min_years_experience: job.min_years_experience,
        education_level: job.education_level
      });
      if (validationError) {
        this.showToast('error', validationError);
        return;
      }
    }

    this.saving = true;
    try {
      const userId = await this.getUserId();
      const { error } = await this.sb.from('jobs').update({ status })
        .eq('id', job.id)
        .eq('created_by', userId);
      if (error) {
        throw error;
      }
      this.jobs = this.jobs.map(current => current.id === job.id ? { ...current, status } : current);
      this.showToast('success', status === 'published'
        ? 'Job published.'
        : status === 'draft' ? 'Job unpublished and saved as draft.' : 'Job closed.');
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.saving = false;
    }
  }

  statusLabel(status: JobStatus): string {
    return status === 'published' ? 'Published' : status === 'draft' ? 'Draft' : 'Closed';
  }

  requiredSkills(job: RecruiterJob): string[] {
    return Array.isArray(job.required_skills) ? job.required_skills : [];
  }

  employmentLabel(type: EmploymentType | null): string {
    if (!type) {
      return '—';
    }
    const labels: Record<EmploymentType, string> = {
      full_time: 'Full-time',
      part_time: 'Part-time',
      internship: 'Internship',
      contract: 'Contract',
      freelance: 'Freelance'
    };
    return labels[type];
  }

  educationLabel(level: EducationLevel | null): string {
    if (!level) {
      return '—';
    }
    const labels: Record<EducationLevel, string> = {
      none: 'None',
      bachelor: 'Bachelor',
      master: 'Master',
      engineer: 'Engineer',
      phd: 'PhD'
    };
    return labels[level];
  }

  dismissToast(): void {
    if (this.toastTimeout) {
      clearTimeout(this.toastTimeout);
      this.toastTimeout = null;
    }
    this.toastMessage = '';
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

  private async loadJobs(): Promise<void> {
    this.loading = true;
    try {
      this.userId = await this.getUserId();
      const { data, error } = await this.sb.from('jobs').select('*').eq('created_by', this.userId);
      if (error) {
        throw error;
      }
      this.jobs = ((data ?? []) as RecruiterJob[]).sort((a, b) =>
        new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime()
      );
      this.applicantCounts = new Map(this.jobs.map(job => [job.id, null]));
      await this.loadApplicantCounts();
      setTimeout(() => this.icons.render());
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.loading = false;
    }
  }

  private async loadApplicantCounts(): Promise<void> {
    if (!this.jobs.length) {
      return;
    }
    try {
      const counts = await Promise.all(this.jobs.map(async job => {
        const { count, error } = await this.sb.from('applications')
          .select('id', { count: 'exact', head: true })
          .eq('job_id', job.id);
        if (error) {
          throw error;
        }
        return [job.id, count ?? 0] as const;
      }));
      this.applicantCounts = new Map(counts);
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    }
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

  private validateForm(form: JobValidationData): string | null {
    if (!form.title?.trim() || !form.company?.trim() || !form.location?.trim()) {
      return 'Title, company and location are required.';
    }
    if (!this.employmentTypes.some(type => type === form.employment_type)) {
      return 'Select a valid employment type.';
    }
    const descriptionLength = form.description?.trim().length ?? 0;
    if (descriptionLength < 30 || descriptionLength > 20000) {
      return 'The description must be between 30 and 20,000 characters.';
    }
    const experience = form.min_years_experience;
    if (experience === null || !Number.isFinite(experience) || experience < 0 || experience > 50) {
      return 'Minimum experience must be between 0 and 50 years.';
    }
    if (!this.educationLevels.some(level => level === form.education_level)) {
      return 'Select a valid education level.';
    }
    return null;
  }

  private closeJobModal(): void {
    const modal = this.pageDocument.getElementById('jobModal');
    if (!modal) {
      return;
    }
    modal.classList.remove('is-open');
    const window = this.pageDocument.defaultView;
    if (window) {
      window.setTimeout(() => {
        modal.hidden = true;
        if (!this.pageDocument.querySelector('.modal-backdrop.is-open')) {
          this.pageDocument.body.style.overflow = '';
        }
      }, 200);
    } else {
      modal.hidden = true;
    }
  }

  private emptyForm(): JobForm {
    return {
      title: '',
      company: '',
      location: '',
      employment_type: 'full_time',
      description: '',
      required_skills: [],
      preferred_skills: [],
      min_years_experience: 0,
      education_level: 'none'
    };
  }

  private errorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }
    if (error !== null && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
      return error.message;
    }
    return 'Something went wrong. Please try again.';
  }
}
