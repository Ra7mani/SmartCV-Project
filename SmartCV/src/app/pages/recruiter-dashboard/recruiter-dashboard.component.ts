import { Component, OnInit, inject } from '@angular/core';
import { SupabaseService } from '../../core/supabase.service';
import { IconRendererService } from '../../shared/services/icon-renderer.service';
import { TemplatePageBase } from '../template-page/template-page-base';

interface PublishedJob {
  id: string;
  title: string;
  location: string | null;
  employment_type: string | null;
  applicants: number;
}

interface WeekPoint {
  label: string;
  count: number;
  x: number;
  y: number;
}

const CHART_LEFT = 28;
const CHART_RIGHT = 590;
const CHART_TOP = 10;
const CHART_BOTTOM = 194;

@Component({
  selector: 'app-recruiter-dashboard',
  templateUrl: './recruiter-dashboard.component.html',
  standalone: false
})
export class RecruiterDashboardPageComponent extends TemplatePageBase implements OnInit {
  private readonly sb = inject(SupabaseService).client;
  private readonly icons = inject(IconRendererService);

  loading = true;
  loadError = '';
  publishedJobs: PublishedJob[] = [];
  received = 0;
  newCount = 0;
  shortlisted = 0;
  weeks: WeekPoint[] = [];
  chartMax = 1;
  readonly funnelStages = [
    { status: 'submitted', label: 'Submitted', count: 0 },
    { status: 'in_review', label: 'In review', count: 0 },
    { status: 'interview', label: 'Interview', count: 0 },
    { status: 'offer', label: 'Offer', count: 0 }
  ];

  override ngOnInit(): void {
    super.ngOnInit();
    void this.load();
  }

  get funnelMax(): number {
    return Math.max(1, ...this.funnelStages.map(stage => stage.count));
  }

  get linePath(): string {
    return this.weeks.map((point, index) => `${index ? 'L' : 'M'}${point.x},${point.y}`).join(' ');
  }

  get areaPath(): string {
    if (!this.weeks.length) {
      return '';
    }
    const last = this.weeks[this.weeks.length - 1];
    return `${this.linePath} L${last.x},${CHART_BOTTOM} L${this.weeks[0].x},${CHART_BOTTOM} Z`;
  }

  get gridLines(): Array<{ y: number; value: number }> {
    return [0, 1, 2, 3, 4].map(step => ({
      y: CHART_BOTTOM - (step * (CHART_BOTTOM - CHART_TOP)) / 4,
      value: Math.round((step * this.chartMax) / 4)
    }));
  }

  private weekStart(date: Date): Date {
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    return start;
  }

  private isoWeek(date: Date): number {
    const target = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    target.setUTCDate(target.getUTCDate() + 4 - (target.getUTCDay() || 7));
    const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
    return Math.ceil(((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  }

  private buildWeeks(dates: string[]): void {
    const current = this.weekStart(new Date());
    const starts = Array.from({ length: 8 }, (_, index) => {
      const start = new Date(current);
      start.setDate(start.getDate() - (7 - index) * 7);
      return start;
    });
    const counts = new Array<number>(8).fill(0);
    dates.forEach(value => {
      const time = this.weekStart(new Date(value)).getTime();
      const index = starts.findIndex(start => start.getTime() === time);
      if (index >= 0) {
        counts[index] += 1;
      }
    });
    this.chartMax = Math.max(4, ...counts);
    this.weeks = starts.map((start, index) => ({
      label: `W${this.isoWeek(start)}`,
      count: counts[index],
      x: CHART_LEFT + (index * (CHART_RIGHT - CHART_LEFT)) / 7,
      y: CHART_BOTTOM - (counts[index] / this.chartMax) * (CHART_BOTTOM - CHART_TOP)
    }));
  }

  private async load(): Promise<void> {
    try {
      const { data: authData, error: userError } = await this.sb.auth.getUser();
      if (userError) {
        throw userError;
      }
      const user = authData.user;
      if (!user) {
        throw new Error('Your session has expired. Please sign in again.');
      }
      const { data: jobs, error: jobsError } = await this.sb.from('jobs')
        .select('id, title, location, employment_type, status').eq('created_by', user.id);
      if (jobsError) {
        throw jobsError;
      }
      const jobIds = (jobs ?? []).map(job => job.id as string);
      const [applicationsRes, shortlistsRes] = await Promise.all([
        jobIds.length
          ? this.sb.from('applications').select('job_id, status, created_at').in('job_id', jobIds)
          : Promise.resolve({ data: [], error: null }),
        this.sb.from('shortlists').select('id', { count: 'exact', head: true }).eq('recruiter_id', user.id)
      ]);
      if (applicationsRes.error) {
        throw applicationsRes.error;
      }
      if (shortlistsRes.error) {
        throw shortlistsRes.error;
      }
      const applications = (applicationsRes.data ?? []) as Array<{ job_id: string; status: string; created_at: string }>;
      this.received = applications.length;
      this.newCount = applications.filter(item => item.status === 'submitted').length;
      this.shortlisted = shortlistsRes.count ?? 0;
      this.funnelStages.forEach(stage => {
        stage.count = applications.filter(item => item.status === stage.status).length;
      });
      this.buildWeeks(applications.map(item => item.created_at));
      this.publishedJobs = (jobs ?? [])
        .filter(job => job.status === 'published')
        .map(job => ({
          id: job.id as string,
          title: job.title as string,
          location: job.location as string | null,
          employment_type: job.employment_type as string | null,
          applicants: applications.filter(item => item.job_id === job.id).length
        }));
    } catch (error) {
      this.loadError = error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error);
    } finally {
      this.loading = false;
      setTimeout(() => this.icons.render());
    }
  }
}
