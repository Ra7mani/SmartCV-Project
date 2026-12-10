import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { AfterViewInit, Directive, OnDestroy, OnInit, PLATFORM_ID, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService, Role } from '../../core/auth.service';
import { ApplicationService } from '../../core/application.service';
import { TemplatePageDefinition } from '../../models/template-page.model';
import { PageStylesService } from '../../services/page-styles.service';
import { TemplateInteractionsService } from '../../core/services/template-interactions.service';

@Directive()
export abstract class TemplatePageBase implements OnInit, AfterViewInit, OnDestroy {
  private readonly document = inject(DOCUMENT);
  private readonly route = inject(ActivatedRoute);
  private readonly baseRouter = inject(Router);
  private readonly baseAuth = isPlatformBrowser(inject(PLATFORM_ID)) ? inject(AuthService) : null;
  private readonly styles = inject(PageStylesService);
  private readonly interactions = inject(TemplateInteractionsService);
  private cleanupInteractions?: () => void;

  protected readonly applicationApi = inject(ApplicationService);

  /** Badge Applications de la sidebar : candidatures actives (signal partagé). */
  get applicationsCount(): number {
    return this.applicationApi.stats().active;
  }

  get currentRole(): Role | null {
    return this.baseAuth?.role() ?? null;
  }

  get roleSubtitle(): string {
    if (this.currentRole === 'recruiter') {
      const company = this.baseAuth?.companyName();
      return company ? `Recruiter · ${company}` : 'Recruiter';
    }
    return 'Job seeker';
  }

  refreshApplicationsCount(): Promise<void> {
    return this.baseAuth ? this.applicationApi.refreshStats() : Promise.resolve();
  }

  get userFullName(): string {
    return this.baseAuth?.fullName() || this.baseAuth?.session()?.user.email || 'Account';
  }

  get userEmail(): string {
    return this.baseAuth?.session()?.user.email ?? '';
  }

  get userInitials(): string {
    const name = this.baseAuth?.fullName()?.trim();
    if (name) {
      return name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
    }
    return this.userEmail.charAt(0).toUpperCase() || 'U';
  }

  async logout(): Promise<void> {
    if (!this.baseAuth) {
      return;
    }

    try {
      const { error } = await this.baseAuth.signOut();
      if (error) {
        console.error('Unable to sign out.', error);
        return;
      }
      await this.baseRouter.navigateByUrl('/login');
    } catch (error) {
      console.error('Unable to sign out.', error);
    }
  }

  ngOnInit(): void {
    const page = this.route.snapshot.data['templatePage'] as TemplatePageDefinition;
    this.document.title = page.title;
    this.document.body.className = page.bodyClass;
    if (page.bodyDataPage) {
      this.document.body.setAttribute('data-page', page.bodyDataPage);
    } else {
      this.document.body.removeAttribute('data-page');
    }
    this.styles.activate(page);
    void this.refreshApplicationsCount();
  }

  ngAfterViewInit(): void {
    this.cleanupInteractions = this.interactions.initialize();
  }

  ngOnDestroy(): void {
    this.cleanupInteractions?.();
    this.styles.deactivate();
    this.document.body.className = '';
    this.document.body.removeAttribute('data-page');
  }
}
