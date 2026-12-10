import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { MatchResult, MlApiService } from '../../core/ml-api.service';
import { Resume, ResumeService } from '../../core/resume.service';
import { SupabaseService } from '../../core/supabase.service';
import { IconRendererService } from '../../shared/services/icon-renderer.service';
import { TemplatePageBase } from '../template-page/template-page-base';
import { formatScore } from '../../core/score.util';

interface PublishedJob {
  id: string;
  title: string;
  company: string | null;
  location: string | null;
  employment_type: string | null;
  required_skills: string[] | null;
  published_at: string | null;
}

@Component({
  selector: 'app-jobs',
  templateUrl: './jobs.component.html',
  standalone: false
})
export class JobsPageComponent extends TemplatePageBase implements OnInit, OnDestroy {
  private readonly sb = inject(SupabaseService).client;
  private readonly mlApi = inject(MlApiService);
  private readonly resumeApi = inject(ResumeService);
  private readonly icons = inject(IconRendererService);
  private toastTimeout: ReturnType<typeof setTimeout> | null = null;

  jobs: PublishedJob[] = [];
  matches = new Map<string, MatchResult>();
  savedJobs = new Set<string>();
  savingJobs = new Set<string>();
  selectedSkills = new Set<string>();
  selectedEmploymentTypes = new Set<string>();
  searchText = '';
  locationFilter = '';
  sortBy: 'recent' | 'match' = 'recent';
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

  get employmentTypes(): string[] {
    return [...new Set(this.jobs.map(job => job.employment_type).filter((type): type is string => Boolean(type)))].sort();
  }

  get skills(): string[] {
    return [...new Set(this.jobs.flatMap(job => this.requiredSkills(job)))].sort((a, b) => a.localeCompare(b));
  }

  get filteredJobs(): PublishedJob[] {
    const query = this.searchText.trim().toLocaleLowerCase();
    const location = this.locationFilter.trim().toLocaleLowerCase();
    return this.jobs.filter(job => {
      const searchable = [job.title, job.company ?? '', ...this.requiredSkills(job)].join(' ').toLocaleLowerCase();
      const typeMatches = !this.selectedEmploymentTypes.size
        || this.selectedEmploymentTypes.has(job.employment_type ?? '');
      const skillsMatch = [...this.selectedSkills].every(skill => this.requiredSkills(job).includes(skill));
      return (!query || searchable.includes(query))
        && (!location || (job.location ?? '').toLocaleLowerCase().includes(location))
        && typeMatches
        && skillsMatch;
    });
  }

  get visibleJobs(): PublishedJob[] {
    const jobs = [...this.filteredJobs];
    if (this.sortBy === 'match') {
      return jobs.sort((a, b) => {
        const scoreA = this.matches.get(a.id)?.score;
        const scoreB = this.matches.get(b.id)?.score;
        if (scoreA === undefined) return scoreB === undefined ? this.comparePublishedDate(a, b) : 1;
        if (scoreB === undefined) return -1;
        return scoreB - scoreA;
      });
    }
    return jobs.sort((a, b) => this.comparePublishedDate(a, b));
  }

  toggleEmploymentType(type: string): void {
    if (this.selectedEmploymentTypes.has(type)) {
      this.selectedEmploymentTypes.delete(type);
    } else {
      this.selectedEmploymentTypes.add(type);
    }
  }

  toggleSkill(skill: string): void {
    if (this.selectedSkills.has(skill)) {
      this.selectedSkills.delete(skill);
    } else {
      this.selectedSkills.add(skill);
    }
  }

  clearFilters(): void {
    this.searchText = '';
    this.locationFilter = '';
    this.selectedEmploymentTypes.clear();
    this.selectedSkills.clear();
  }

  requiredSkills(job: PublishedJob): string[] {
    return Array.isArray(job.required_skills) ? job.required_skills : [];
  }

  scorePercent(job: PublishedJob): number | null {
    const score = this.matches.get(job.id)?.score;
    if (score === undefined || !Number.isFinite(score)) {
      return null;
    }
    return formatScore(score);
  }

  fitLabel(job: PublishedJob): string {
    const value = this.matches.get(job.id)?.predicted_class;
    return value === 'good_fit' ? 'Good Fit' : value === 'potential_fit' ? 'Potential Fit' : 'No Fit';
  }

  fitClass(job: PublishedJob): string {
    const value = this.matches.get(job.id)?.predicted_class;
    return value === 'good_fit' ? 'fit-good' : value === 'potential_fit' ? 'fit-potential' : 'fit-no';
  }

  async toggleSaved(job: PublishedJob): Promise<void> {
    if (this.savingJobs.has(job.id)) {
      return;
    }
    this.savingJobs.add(job.id);
    try {
      const isSaved = this.savedJobs.has(job.id);
      if (isSaved) {
        await this.applicationApi.removeSaved(job.id);
        this.savedJobs.delete(job.id);
      } else {
        await this.applicationApi.saveJob(job.id);
        this.savedJobs.add(job.id);
        this.showToast('success', 'Job saved');
      }
      void this.refreshApplicationsCount();
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.savingJobs.delete(job.id);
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

  private async load(): Promise<void> {
    try {
      const { data: { user }, error: userError } = await this.sb.auth.getUser();
      if (userError) {
        throw userError;
      }
      if (!user) {
        throw new Error('Your session has expired. Please sign in again.');
      }

      const { data, error } = await this.sb.from('jobs').select('*')
        .eq('status', 'published')
        .eq('origin', 'posted')
        .order('published_at', { ascending: false });
      if (error) {
        throw error;
      }
      this.jobs = (data ?? []) as PublishedJob[];

      const tasks: Promise<void>[] = [this.loadSavedJobs(user.id)];
      const resumes = await this.loadResumes();
      const defaultResume = resumes.find(resume => resume.is_default);
      if (defaultResume) {
        tasks.push(this.loadMatches(defaultResume));
      }
      await Promise.all(tasks);
      setTimeout(() => this.icons.render());
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.loading = false;
    }
  }

  private async loadResumes(): Promise<Resume[]> {
    try {
      return await this.resumeApi.list();
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
      return [];
    }
  }

  private async loadMatches(resume: Resume): Promise<void> {
    try {
      const response = await this.mlApi.recommendations(resume.id, Math.max(20, this.jobs.length));
      this.matches = new Map(response.items.map(item => [item.job.id, item.match]));
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    }
  }

  private async loadSavedJobs(userId: string): Promise<void> {
    if (!this.jobs.length) {
      return;
    }
    try {
      const { data, error } = await this.sb.from('saved_jobs').select('job_id')
        .eq('user_id', userId)
        .in('job_id', this.jobs.map(job => job.id));
      if (error) {
        throw error;
      }
      this.savedJobs = new Set((data ?? []).map(row => row.job_id as string));
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    }
  }

  private comparePublishedDate(a: PublishedJob, b: PublishedJob): number {
    return new Date(b.published_at ?? 0).getTime() - new Date(a.published_at ?? 0).getTime();
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.';
  }
}
