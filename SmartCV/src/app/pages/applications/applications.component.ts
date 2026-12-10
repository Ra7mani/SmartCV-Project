import { Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  ApplicationStatus,
  LatestUpdate,
  SavedStage,
  StatusHistoryEntry,
  WITHDRAWABLE_STATUSES
} from '../../core/application.service';
import { SupabaseService } from '../../core/supabase.service';
import { TemplatePageBase } from '../template-page/template-page-base';

type ColumnKey = 'saved' | 'to_apply' | 'applied' | 'shortlisted' | 'interview' | 'offer' | 'closed';

type JobInfo = { id: string; title: string | null; company: string | null; location: string | null };

interface SavedJobRow {
  job_id: string;
  stage: SavedStage | null;
  notes: string | null;
  created_at: string;
  jobs: JobInfo | JobInfo[] | null;
}

interface ApplicationRow {
  id: string;
  job_id: string;
  status: ApplicationStatus;
  created_at: string;
  jobs: JobInfo | JobInfo[] | null;
}

interface BoardCard {
  id: string;
  kind: 'saved' | 'application';
  jobId: string;
  title: string;
  company: string;
  location: string;
  date: string;
  notes: string;
  column: ColumnKey;
  savedStage: SavedStage | null;
  applicationId: string | null;
  status: ApplicationStatus | null;
  lastChange: string | null;
}

interface BoardColumn {
  key: ColumnKey;
  label: string;
  color: string;
}

export const NOTES_MAX_LENGTH = 5000;

const STATUS_LABELS: Record<ApplicationStatus, string> = {
  submitted: 'Submitted',
  in_review: 'In review',
  shortlisted: 'Shortlisted',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn'
};

const STATUS_BADGES: Record<ApplicationStatus, string> = {
  submitted: 'badge-info',
  in_review: 'badge-warning',
  shortlisted: 'badge-primary',
  interview: 'badge-primary',
  offer: 'badge-success',
  rejected: 'badge-danger',
  withdrawn: 'badge-outline'
};

const MENU_WIDTH = 220;
const MENU_HEIGHT_ESTIMATE = 230;
const DRAWER_CLOSE_MS = 250;

@Component({
  selector: 'app-applications',
  templateUrl: './applications.component.html',
  standalone: false
})
export class ApplicationsPageComponent extends TemplatePageBase implements OnInit, OnDestroy {
  private readonly sb = inject(SupabaseService).client;
  private readonly router = inject(Router);
  private toastTimeout: ReturnType<typeof setTimeout> | null = null;
  private drawerTimeout: ReturnType<typeof setTimeout> | null = null;
  private userId = '';

  readonly columns: BoardColumn[] = [
    { key: 'saved', label: 'Saved', color: 'var(--muted)' },
    { key: 'to_apply', label: 'To apply', color: 'var(--primary)' },
    { key: 'applied', label: 'Applied', color: 'var(--info)' },
    { key: 'shortlisted', label: 'Shortlisted', color: 'var(--primary)' },
    { key: 'interview', label: 'Interview', color: 'var(--warning)' },
    { key: 'offer', label: 'Offer', color: 'var(--success)' },
    { key: 'closed', label: 'Closed', color: 'var(--danger)' }
  ];
  readonly notesMax = NOTES_MAX_LENGTH;

  /** Donnees chargees une seule fois par load() : le tableau et les compteurs en derivent. */
  readonly savedJobs = signal<SavedJobRow[]>([]);
  readonly applications = signal<ApplicationRow[]>([]);
  private readonly lastChanges = signal<Map<string, string>>(new Map());
  private readonly filterText = signal('');

  readonly cards = computed<BoardCard[]>(() => this.buildCards(this.savedJobs(), this.applications(), this.lastChanges()));
  readonly filteredCards = computed<BoardCard[]>(() => {
    const term = this.filterText().trim().toLowerCase();
    if (!term) {
      return this.cards();
    }
    return this.cards().filter(card => `${card.title ?? ''} ${card.company ?? ''}`.toLowerCase().includes(term));
  });
  private readonly columnCards = computed(() => {
    const map = new Map<ColumnKey, BoardCard[]>(this.columns.map(column => [column.key, []]));
    this.filteredCards().forEach(card => map.get(card.column)?.push(card));
    return map;
  });
  private readonly columnCounts = computed(() => {
    const map = new Map<ColumnKey, number>(this.columns.map(column => [column.key, 0]));
    this.cards().forEach(card => map.set(card.column, (map.get(card.column) ?? 0) + 1));
    return map;
  });

  latestUpdates: LatestUpdate[] = [];
  loading = true;
  draggedId: string | null = null;
  dragOverColumn: ColumnKey | null = null;

  notesModalOpen = false;
  notesCard: BoardCard | null = null;
  notesDraft = '';
  savingNotes = false;

  menuCard: BoardCard | null = null;
  menuStyle: Record<string, string> = {};

  drawerCard: BoardCard | null = null;
  drawerOpen = false;
  drawerLoading = false;
  drawerError = '';
  drawerHistory: StatusHistoryEntry[] = [];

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
    if (this.drawerTimeout) {
      clearTimeout(this.drawerTimeout);
    }
    super.ngOnDestroy();
  }

  // ---- Compteurs (signal partagé) ----
  get stats() {
    return this.applicationApi.stats();
  }

  get total(): number {
    return this.stats.saved + this.stats.active;
  }

  get filter(): string {
    return this.filterText();
  }

  set filter(value: string) {
    this.filterText.set(value ?? '');
  }

  count(column: ColumnKey): number {
    return this.columnCounts().get(column) ?? 0;
  }

  cardsOf(column: ColumnKey): BoardCard[] {
    return this.columnCards().get(column) ?? [];
  }

  trackById(_: number, card: BoardCard): string {
    return card.id;
  }

  // ---- Drag & drop : uniquement Saved <-> To apply ----
  isDraggable(card: BoardCard): boolean {
    return card.kind === 'saved';
  }

  isDropTarget(column: ColumnKey): boolean {
    return column === 'saved' || column === 'to_apply';
  }

  onDragStart(event: DragEvent, card: BoardCard): void {
    if (!this.isDraggable(card)) {
      event.preventDefault();
      return;
    }
    this.closeMenu();
    this.draggedId = card.id;
    event.dataTransfer?.setData('text/plain', card.id);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
    }
  }

  onDragEnd(): void {
    this.draggedId = null;
    this.dragOverColumn = null;
  }

  onDragOver(event: DragEvent, column: ColumnKey): void {
    if (this.draggedId && this.isDropTarget(column)) {
      event.preventDefault();
      this.dragOverColumn = column;
    }
  }

  onDrop(event: DragEvent, column: ColumnKey): void {
    event.preventDefault();
    const id = this.draggedId ?? event.dataTransfer?.getData('text/plain') ?? null;
    this.draggedId = null;
    this.dragOverColumn = null;
    const card = this.cards().find(item => item.id === id);
    if (card && card.kind === 'saved' && this.isDropTarget(column)) {
      void this.moveCard(card, column as SavedStage);
    }
  }

  async moveCard(card: BoardCard, stage: SavedStage): Promise<void> {
    if (card.kind !== 'saved' || card.column === stage) {
      return;
    }
    const previous = this.savedJobs();
    this.savedJobs.set(previous.map(row => (row.job_id === card.jobId ? { ...row, stage } : row))); // optimiste
    try {
      const { error } = await this.sb.from('saved_jobs')
        .update({ stage })
        .eq('job_id', card.jobId)
        .eq('user_id', this.userId);
      if (error) {
        throw error;
      }
    } catch (error) {
      this.savedJobs.set(previous); // retour arriere
      this.fail(error);
    }
  }

  // ---- Menu "…" (position: fixed, calculé depuis le bouton) ----
  toggleMenu(event: MouseEvent, card: BoardCard): void {
    event.stopPropagation();
    if (this.menuCard?.id === card.id) {
      this.closeMenu();
      return;
    }
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8));
    const below = window.innerHeight - rect.bottom;
    this.menuStyle = below >= MENU_HEIGHT_ESTIMATE || rect.top < MENU_HEIGHT_ESTIMATE
      ? { top: `${rect.bottom + 6}px`, left: `${left}px` }
      : { bottom: `${window.innerHeight - rect.top + 6}px`, left: `${left}px` };
    this.menuCard = card;
  }

  closeMenu(): void {
    this.menuCard = null;
  }

  @HostListener('document:click')
  onDocumentClick(): void {
    this.closeMenu();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closeMenu();
    if (this.drawerOpen) {
      this.closeDrawer();
    }
  }

  @HostListener('window:scroll')
  @HostListener('window:resize')
  onViewportChange(): void {
    this.closeMenu();
  }

  // ---- Actions de carte ----
  openNotes(card: BoardCard): void {
    this.closeMenu();
    this.notesCard = card;
    this.notesDraft = card.notes;
    this.notesModalOpen = true;
  }

  closeNotes(): void {
    this.notesModalOpen = false;
  }

  async saveNotes(): Promise<void> {
    const card = this.notesCard;
    if (!card || this.savingNotes) {
      return;
    }
    if (this.notesDraft.length > NOTES_MAX_LENGTH) {
      this.showToast('error', `Notes cannot exceed ${NOTES_MAX_LENGTH} characters.`);
      return;
    }
    this.savingNotes = true;
    try {
      const notes = this.notesDraft.trim();
      const { error } = await this.sb.from('saved_jobs')
        .update({ notes: notes || null })
        .eq('job_id', card.jobId)
        .eq('user_id', this.userId);
      if (error) {
        throw error;
      }
      this.savedJobs.update(rows => rows.map(row => (row.job_id === card.jobId ? { ...row, notes: notes || null } : row)));
      this.notesModalOpen = false;
      this.showToast('success', 'Notes saved.');
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.savingNotes = false;
    }
  }

  viewJob(card: BoardCard): void {
    this.closeMenu();
    void this.router.navigate(['/job-details', card.jobId]);
  }

  async remove(card: BoardCard): Promise<void> {
    this.closeMenu();
    if (card.kind !== 'saved' || !window.confirm('Remove this job from your board?')) {
      return;
    }
    try {
      await this.applicationApi.removeSaved(card.jobId);
      this.savedJobs.update(rows => rows.filter(row => row.job_id !== card.jobId));
      this.syncStats();
      this.showToast('success', 'Job removed from your board.');
    } catch (error) {
      this.fail(error);
    }
  }

  canWithdraw(card: BoardCard): boolean {
    return card.kind === 'application' && card.status !== null && WITHDRAWABLE_STATUSES.includes(card.status);
  }

  async withdraw(card: BoardCard): Promise<void> {
    this.closeMenu();
    if (!card.applicationId || !window.confirm('Withdraw your application?')) {
      return;
    }
    try {
      await this.applicationApi.withdraw(card.applicationId);
      this.showToast('success', 'Your application has been withdrawn.');
      if (this.drawerCard?.id === card.id) {
        this.closeDrawer();
      }
      await this.loadBoard();
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    }
  }

  // ---- Drawer "View updates" ----
  async openUpdates(card: BoardCard): Promise<void> {
    this.closeMenu();
    if (card.kind !== 'application' || !card.applicationId) {
      return;
    }
    if (this.drawerTimeout) {
      clearTimeout(this.drawerTimeout);
      this.drawerTimeout = null;
    }
    this.drawerCard = card;
    this.drawerHistory = [];
    this.drawerError = '';
    this.drawerLoading = true;
    setTimeout(() => (this.drawerOpen = true), 0);
    try {
      const history = await this.applicationApi.history(card.applicationId);
      if (this.drawerCard?.id === card.id) {
        this.drawerHistory = history;
      }
    } catch (error) {
      this.drawerError = this.errorMessage(error);
      this.showToast('error', this.drawerError);
    } finally {
      this.drawerLoading = false;
    }
  }

  closeDrawer(): void {
    this.drawerOpen = false;
    this.drawerTimeout = setTimeout(() => {
      this.drawerCard = null;
      this.drawerTimeout = null;
    }, DRAWER_CLOSE_MS);
  }

  onCardClick(card: BoardCard): void {
    if (card.kind === 'application') {
      void this.openUpdates(card);
    }
  }

  // ---- Libellés ----
  statusLabel(status: ApplicationStatus | string): string {
    return STATUS_LABELS[status as ApplicationStatus] ?? 'Unknown status';
  }

  statusBadgeClass(status: ApplicationStatus | string): string {
    return STATUS_BADGES[status as ApplicationStatus] ?? '';
  }

  /** "Updated 3 hours ago" à partir de l'horodatage ISO. */
  relativeTime(iso: string | null): string {
    if (!iso) {
      return '';
    }
    const seconds = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
    const abs = Math.abs(seconds);
    const rtf = new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' });
    if (abs < 60) {
      return 'just now';
    }
    if (abs < 3600) {
      return rtf.format(Math.round(seconds / 60), 'minute');
    }
    if (abs < 86400) {
      return rtf.format(Math.round(seconds / 3600), 'hour');
    }
    if (abs < 86400 * 30) {
      return rtf.format(Math.round(seconds / 86400), 'day');
    }
    return rtf.format(Math.round(seconds / (86400 * 30)), 'month');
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

  private columnOf(status: ApplicationStatus): ColumnKey {
    switch (status) {
      case 'submitted':
      case 'in_review':
        return 'applied';
      case 'shortlisted':
        return 'shortlisted';
      case 'interview':
        return 'interview';
      case 'offer':
        return 'offer';
      default:
        return 'closed';
    }
  }

  private job(jobs: JobInfo | JobInfo[] | null): JobInfo | null {
    return Array.isArray(jobs) ? (jobs[0] ?? null) : jobs;
  }

  private async load(): Promise<void> {
    try {
      const { data: authData, error: userError } = await this.sb.auth.getUser();
      if (userError) {
        throw userError;
      }
      if (!authData.user) {
        throw new Error('Your session has expired. Please sign in again.');
      }
      this.userId = authData.user.id;
      await this.loadBoard();
    } catch (error) {
      this.showToast('error', this.errorMessage(error));
    } finally {
      this.loading = false;
    }
  }

  private fail(error: unknown): void {
    console.error(error);
    this.showToast('error', this.errorMessage(error));
  }

  /** Les compteurs derivent des memes donnees que le tableau (saved sans candidature + statuts). */
  private syncStats(): void {
    const applied = new Set(this.applications().map(app => app.job_id));
    const saved = this.savedJobs().filter(row => !applied.has(row.job_id)).length;
    this.applicationApi.setStatsFrom(saved, this.applications().map(app => app.status));
  }

  private buildCards(saved: SavedJobRow[], applications: ApplicationRow[], lastChanges: Map<string, string>): BoardCard[] {
    const appliedJobs = new Set(applications.map(app => app.job_id));
    const savedCards: BoardCard[] = saved
      .filter(row => !appliedJobs.has(row.job_id)) // une candidature n'apparait jamais dans Saved / To apply
      .slice()
      .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
      .map(row => {
        const job = this.job(row.jobs);
        const stage: SavedStage = row.stage === 'to_apply' ? 'to_apply' : 'saved';
        return {
          id: `saved:${row.job_id}`,
          kind: 'saved' as const,
          jobId: row.job_id,
          title: job?.title ?? 'Job unavailable',
          company: job?.company ?? '',
          location: job?.location ?? '',
          date: row.created_at,
          notes: row.notes ?? '',
          column: stage,
          savedStage: stage,
          applicationId: null,
          status: null,
          lastChange: null
        };
      });
    const applicationCards: BoardCard[] = applications
      .map(app => {
        const job = this.job(app.jobs);
        return {
          id: `app:${app.id}`,
          kind: 'application' as const,
          jobId: app.job_id,
          title: job?.title ?? 'Job unavailable',
          company: job?.company ?? '',
          location: job?.location ?? '',
          date: app.created_at,
          notes: '',
          column: this.columnOf(app.status),
          savedStage: null,
          applicationId: app.id,
          status: app.status,
          lastChange: lastChanges.get(app.id) ?? app.created_at
        };
      })
      .sort((a, b) => (b.lastChange ?? '').localeCompare(a.lastChange ?? ''));
    return [...savedCards, ...applicationCards];
  }

  /** Recharge les deux sources (saved_jobs, applications) ; le tableau et les compteurs en derivent. */
  private async loadBoard(): Promise<void> {
    try {
      const [savedRes, appsRes] = await Promise.all([
        this.sb.from('saved_jobs')
          .select('job_id, stage, notes, created_at, jobs(id, title, company, location)')
          .eq('user_id', this.userId),
        this.sb.from('applications')
          .select('id, job_id, status, created_at, jobs(id, title, company, location)')
          .eq('candidate_id', this.userId)
      ]);
      if (savedRes.error) {
        throw savedRes.error;
      }
      if (appsRes.error) {
        throw appsRes.error;
      }
      const applications = (appsRes.data ?? []) as unknown as ApplicationRow[];
      this.savedJobs.set((savedRes.data ?? []) as unknown as SavedJobRow[]);
      this.applications.set(applications);
      this.syncStats();
      this.lastChanges.set(await this.applicationApi.lastChanges(applications.map(app => app.id)));
    } catch (error) {
      this.fail(error);
    }

    try {
      this.latestUpdates = await this.applicationApi.latestUpdates(5);
    } catch (error) {
      this.fail(error);
    }
  }
}
