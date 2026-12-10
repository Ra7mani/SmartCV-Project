import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { MatchResult } from '../../core/ml-api.service';
import { SupabaseService } from '../../core/supabase.service';
import { IconRendererService } from '../../shared/services/icon-renderer.service';
import { TemplatePageBase } from '../template-page/template-page-base';
import { formatProbability, formatScore } from '../../core/score.util';

interface ReportJob {
  title: string;
  company: string | null;
  description: string | null;
}

interface MatchReport extends Omit<MatchResult, 'job'> {
  jobs: ReportJob | ReportJob[] | null;
}

@Component({
  selector: 'app-matching-report',
  templateUrl: './matching-report.component.html',
  standalone: false
})
export class MatchingReportPageComponent extends TemplatePageBase implements OnInit, OnDestroy {
  private readonly reportRoute = inject(ActivatedRoute);
  private readonly sb = inject(SupabaseService).client;
  private readonly icons = inject(IconRendererService);
  private toastTimeout: ReturnType<typeof setTimeout> | null = null;

  match: MatchReport | null = null;
  resumeTitle = '';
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

  get job(): ReportJob | null {
    const jobs = this.match?.jobs;
    return Array.isArray(jobs) ? jobs[0] ?? null : jobs ?? null;
  }

  get score(): number {
    return this.scorePercent(this.match?.score ?? 0);
  }

  scorePercent(value: number): number {
    return formatScore(value);
  }

  probabilityPercent(value: number): number {
    return formatProbability(value);
  }

  ringOffset(radius: number): number {
    return 2 * Math.PI * radius * (1 - this.score / 100);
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

  print(): void {
    window.print();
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
    const matchId = this.reportRoute.snapshot.paramMap.get('matchId');
    if (!matchId) {
      this.showToast('error', 'Identifiant de matching manquant.');
      this.loading = false;
      return;
    }

    try {
      const { data, error } = await this.sb.from('matches')
        .select('*, jobs(title, company, description)')
        .eq('id', matchId)
        .single();
      if (error) {
        throw error;
      }
      this.match = data as MatchReport;

      const { data: resume, error: resumeError } = await this.sb.from('resumes')
        .select('title')
        .eq('id', this.match.resume_id)
        .maybeSingle();
      if (resumeError) {
        this.showToast('error', resumeError.message);
      } else {
        this.resumeTitle = resume?.title ?? '';
      }
      this.renderIcons();
    } catch (error) {
      this.showToast('error', error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.');
    } finally {
      this.loading = false;
    }
  }

  private renderIcons(): void {
    setTimeout(() => this.icons.render());
  }
}
