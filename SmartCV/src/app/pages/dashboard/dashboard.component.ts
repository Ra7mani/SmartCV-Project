import { Component, OnInit, inject } from '@angular/core';
import { MlApiService, RecommendationItem } from '../../core/ml-api.service';
import { Resume, ResumeService } from '../../core/resume.service';
import { SupabaseService } from '../../core/supabase.service';
import { IconRendererService } from '../../shared/services/icon-renderer.service';
import { TemplatePageBase } from '../template-page/template-page-base';
import { formatScore } from '../../core/score.util';

interface ActivityItem {
  icon: string;
  title: string;
  prefix: string;
  date: string;
}

type FitClass = 'good_fit' | 'potential_fit' | 'no_fit';

@Component({
  selector: 'app-dashboard',
  templateUrl: './dashboard.component.html',
  standalone: false
})
export class DashboardPageComponent extends TemplatePageBase implements OnInit {
  private readonly mlApi = inject(MlApiService);
  private readonly resumeApi = inject(ResumeService);
  private readonly icons = inject(IconRendererService);
  private readonly sb = inject(SupabaseService).client;

  loading = true;
  loadError = '';
  resumeCount = 0;
  qualityScore: number | null = null;
  classCounts: Record<FitClass, number> = { good_fit: 0, potential_fit: 0, no_fit: 0 };
  activities: ActivityItem[] = [];

  recommended: RecommendationItem[] = [];
  recommendedLoading = true;
  recommendedError = '';

  override ngOnInit(): void {
    super.ngOnInit();
    void this.loadRecommendations();
    void this.loadStats();
  }

  get activeApplications(): number {
    return this.applicationApi.stats().active;
  }

  get interviews(): number {
    return this.applicationApi.stats().interviews;
  }

  get classTotal(): number {
    return this.classCounts.good_fit + this.classCounts.potential_fit + this.classCounts.no_fit;
  }

  barHeight(count: number): number {
    const max = Math.max(this.classCounts.good_fit, this.classCounts.potential_fit, this.classCounts.no_fit, 1);
    return count ? Math.max(8, Math.round((count / max) * 100)) : 0;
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

  private async loadStats(): Promise<void> {
    try {
      const { data: authData, error: userError } = await this.sb.auth.getUser();
      if (userError) {
        throw userError;
      }
      const user = authData.user;
      if (!user) {
        throw new Error('Your session has expired. Please sign in again.');
      }
      const resumes: Resume[] = await this.resumeApi.list();
      this.resumeCount = resumes.length;
      const resumeIds = resumes.map(resume => resume.id);
      const defaultId = resumes.find(resume => resume.is_default)?.id ?? null;

      const [applicationsRes, matchesRes, analysisRes] = await Promise.all([
        this.sb.from('applications').select('status, created_at, jobs(title)')
          .eq('candidate_id', user.id).order('created_at', { ascending: false }),
        resumeIds.length
          ? this.sb.from('matches').select('predicted_class, created_at, jobs(title)')
            .in('resume_id', resumeIds).order('created_at', { ascending: false })
          : Promise.resolve({ data: [], error: null }),
        defaultId
          ? this.sb.from('resume_analyses').select('quality_score')
            .eq('resume_id', defaultId).order('created_at', { ascending: false }).limit(1).maybeSingle()
          : Promise.resolve({ data: null, error: null })
      ]);
      for (const result of [applicationsRes, matchesRes, analysisRes]) {
        if (result.error) {
          throw result.error;
        }
      }

      const applications = (applicationsRes.data ?? []) as unknown as Array<{ status: string; created_at: string; jobs: { title: string } | { title: string }[] | null }>;
      const matches = (matchesRes.data ?? []) as unknown as Array<{ predicted_class: FitClass; created_at: string; jobs: { title: string } | { title: string }[] | null }>;
      const quality = (analysisRes.data as { quality_score: number | null } | null)?.quality_score;
      this.qualityScore = quality === null || quality === undefined ? null : Math.round(Number(quality));
      matches.forEach(match => {
        if (match.predicted_class in this.classCounts) {
          this.classCounts[match.predicted_class] += 1;
        }
      });

      const titleOf = (jobs: { title: string } | { title: string }[] | null): string =>
        (Array.isArray(jobs) ? jobs[0]?.title : jobs?.title) ?? 'a job';
      this.activities = [
        ...applications.slice(0, 5).map(item => ({
          icon: 'send', prefix: 'Application:', title: titleOf(item.jobs), date: item.created_at
        })),
        ...matches.slice(0, 5).map(item => ({
          icon: 'git-compare', prefix: 'Match:', title: titleOf(item.jobs), date: item.created_at
        }))
      ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
    } catch (error) {
      this.loadError = error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error);
    } finally {
      this.loading = false;
      setTimeout(() => this.icons.render());
    }
  }

  private async loadRecommendations(): Promise<void> {
    try {
      const resumes: Resume[] = await this.resumeApi.list();
      const resumeId = resumes.find(resume => resume.is_default)?.id ?? resumes[0]?.id;
      if (!resumeId) {
        this.recommendedError = 'Add a resume to see your recommendations.';
        return;
      }
      const response = await this.mlApi.recommendations(resumeId, 3);
      this.recommended = response.items.slice(0, 3);
      setTimeout(() => this.icons.render());
    } catch (error) {
      this.recommendedError = error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.';
    } finally {
      this.recommendedLoading = false;
    }
  }
}
