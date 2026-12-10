import { DOCUMENT } from '@angular/common';
import { Inject, Injectable, PLATFORM_ID, Renderer2, RendererFactory2 } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Router } from '@angular/router';
import { IconRendererService } from '../../shared/services/icon-renderer.service';
import { TEMPLATE_PAGES } from '../../pages/template-pages';

@Injectable({ providedIn: 'root' })
export class TemplateInteractionsService {
  private readonly renderer: Renderer2;

  constructor(
    rendererFactory: RendererFactory2,
    @Inject(DOCUMENT) private readonly document: Document,
    @Inject(PLATFORM_ID) private readonly platformId: object,
    private readonly icons: IconRendererService,
    private readonly router: Router
  ) {
    this.renderer = rendererFactory.createRenderer(null, null);
  }

  initialize(): () => void {
    const window = this.document.defaultView;
    if (!isPlatformBrowser(this.platformId) || !window) {
      return () => undefined;
    }

    const cleanup: Array<() => void> = [];
    const savedTheme = this.readTheme();
    this.setTheme(savedTheme || 'light');

    cleanup.push(this.renderer.listen(this.document, 'click', (event: Event) => this.onClick(event, window)));
    cleanup.push(this.renderer.listen(this.document, 'submit', (event: Event) => {
      const form = event.target as HTMLFormElement;
      const action = form.getAttribute('action');
      if (!action) {
        return;
      }

      const url = new URL(action, window.location.href);
      const page = url.pathname.match(/\/([a-z-]+)\.html$/)?.[1];
      if (!page || !TEMPLATE_PAGES.some(definition => definition.path === page)) {
        return;
      }

      event.preventDefault();
      void this.router.navigateByUrl(`/${page}${url.search}${url.hash}`);
    }));
    cleanup.push(this.renderer.listen(this.document, 'keydown', (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        this.closeDropdowns();
        this.renderer.removeClass(this.document.body, 'sidebar-open');
        this.document.querySelectorAll<HTMLElement>('.modal-backdrop.is-open:not([data-managed])').forEach(modal => {
          this.closeModal(modal, window);
        });
      }
    }));

    const observerCleanup = this.observeAnimations(window);
    cleanup.push(observerCleanup);
    cleanup.push(...this.initializeDropzones());
    cleanup.push(...this.initializeKanban(window));

    const nav = this.document.querySelector<HTMLElement>('#siteNav');
    if (nav) {
      const updateNav = (): void => {
        this.toggleClass(nav, 'is-scrolled', window.scrollY > 8);
      };
      cleanup.push(this.renderer.listen(window, 'scroll', updateNav));
      updateNav();
    }

    const page = this.document.querySelector<HTMLElement>('.page');
    if (page) {
      this.renderer.addClass(page, 'fade-in');
    }
    this.icons.render();

    return () => cleanup.forEach(removeListener => removeListener());
  }

  private readTheme(): string | null {
    try {
      return this.document.defaultView?.localStorage.getItem('smartcv-theme') ?? null;
    } catch {
      return null;
    }
  }

  private setTheme(choice: string): void {
    const mode = choice === 'system'
      ? (this.document.defaultView?.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : choice;
    this.document.documentElement.dataset['theme'] = mode;
    try {
      this.document.defaultView?.localStorage.setItem('smartcv-theme', choice);
    } catch {
      // Storage can be disabled by the browser.
    }
    this.document.querySelectorAll<HTMLElement>('[data-theme-icon]').forEach(button => {
      button.innerHTML = `<i data-lucide="${mode === 'dark' ? 'sun' : 'moon'}"></i>`;
    });
    this.document.querySelectorAll<HTMLElement>('.theme-option').forEach(option => {
      this.toggleClass(option, 'is-active', option.dataset['themeChoice'] === choice);
    });
    this.icons.render();
  }

  private observeAnimations(window: Window): () => void {
    const selector = '.progress-bar[data-value], .ring-value[data-target], .bar[data-value], .hbar[data-value], [data-count], .chart-line, [data-reveal]';
    const elements = Array.from(this.document.querySelectorAll<HTMLElement>(selector));
    if (!('IntersectionObserver' in window)) {
      elements.forEach(element => this.play(element, window));
      return () => undefined;
    }

    const targets = new Map<Element, HTMLElement[]>();
    elements.forEach(element => {
      const target = element.matches('.progress-bar, .hbar, .bar') ? element.parentElement : element;
      if (!target) {
        return;
      }
      const group = targets.get(target) ?? [];
      group.push(element);
      targets.set(target, group);
    });

    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        const group = targets.get(entry.target);
        if (!entry.isIntersecting || !group) {
          return;
        }
        group.forEach(element => this.play(element, window));
        targets.delete(entry.target);
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.1 });
    targets.forEach((_, target) => observer.observe(target));

    let ticking = false;
    const onScroll = (): void => {
      if (ticking || targets.size === 0) {
        return;
      }
      ticking = true;
      window.requestAnimationFrame(() => {
        ticking = false;
        targets.forEach((_, target) => {
          if (target.getBoundingClientRect().top < window.innerHeight) {
            const group = targets.get(target);
            group?.forEach(element => this.play(element, window));
            targets.delete(target);
            observer.unobserve(target);
          }
        });
      });
    };
    const removeScrollListener = this.renderer.listen(window, 'scroll', onScroll);
    return () => {
      observer.disconnect();
      removeScrollListener();
    };
  }

  private play(element: HTMLElement, window: Window): void {
    if (element.matches('.progress-bar[data-value], .hbar[data-value]')) {
      element.style.width = `${element.dataset['value']}%`;
    }
    if (element.matches('.ring-value[data-target]')) {
      element.style.strokeDashoffset = element.dataset['target'] ?? '';
    }
    if (element.matches('.bar[data-value]')) {
      element.style.height = `${element.dataset['value']}%`;
    }
    if (element.hasAttribute('data-count')) {
      this.animateNumber(element, window);
    }
    if (element.matches('.chart-line')) {
      this.renderer.addClass(element, 'is-drawn');
    }
    if (element.hasAttribute('data-reveal')) {
      this.renderer.addClass(element, 'is-visible');
    }
  }

  private animateNumber(element: HTMLElement, window: Window): void {
    const target = Number.parseFloat(element.dataset['count'] ?? '0');
    const decimals = (element.dataset['count']?.split('.')[1] ?? '').length;
    const suffix = element.dataset['suffix'] ?? '';
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      element.textContent = `${target.toFixed(decimals)}${suffix}`;
      return;
    }

    const start = window.performance.now();
    const tick = (now: number): void => {
      const progress = Math.min(1, (now - start) / 1100);
      const eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = `${(target * eased).toFixed(decimals)}${suffix}`;
      if (progress < 1) {
        window.requestAnimationFrame(tick);
      }
    };
    window.requestAnimationFrame(tick);
  }

  private replay(root: ParentNode, window: Window): void {
    root.querySelectorAll<HTMLElement>('.progress-bar[data-value], .hbar[data-value]').forEach(bar => {
      bar.style.transition = 'none';
      bar.style.width = '0';
    });
    root.querySelectorAll<HTMLElement>('.bar[data-value]').forEach(bar => {
      bar.style.transition = 'none';
      bar.style.height = '0';
    });
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      root.querySelectorAll<HTMLElement>('.progress-bar[data-value], .hbar[data-value], .bar[data-value]').forEach(bar => {
        bar.style.transition = '';
        this.play(bar, window);
      });
    }));
  }

  private onClick(event: Event, window: Window): void {
    const target = event.target as Element | null;
    if (!target || typeof target.closest !== 'function') {
      return;
    }

    const trigger = target.closest<HTMLElement>('[data-dropdown-trigger]');
    if (trigger) {
      const dropdown = trigger.closest<HTMLElement>('.dropdown');
      if (!dropdown) {
        return;
      }
      const open = !dropdown.classList.contains('is-open');
      this.closeDropdowns(dropdown);
      this.toggleClass(dropdown, 'is-open', open);
      trigger.setAttribute('aria-expanded', String(open));
      return;
    }
    if (!target.closest('.dropdown-menu') || target.closest('.dropdown-item')) {
      this.closeDropdowns();
    }

    const tab = target.closest<HTMLElement>('[data-tab]');
    if (tab) {
      const group = tab.closest<HTMLElement>('[data-tabs]');
      const scope = group?.dataset['tabs']
        ? this.document.querySelector(group.dataset['tabs'])
        : this.document;
      group?.querySelectorAll<HTMLElement>('[data-tab]').forEach(button => {
        const active = button === tab;
        this.toggleClass(button, 'is-active', active);
        button.setAttribute('aria-selected', String(active));
      });
      scope?.querySelectorAll<HTMLElement>('[data-panel]').forEach(panel => {
        const active = panel.dataset['panel'] === tab.dataset['tab'];
        this.toggleClass(panel, 'is-active', active);
        if (active) {
          this.replay(panel, window);
        }
      });
    }

    const accordion = target.closest<HTMLElement>('.accordion-trigger');
    if (accordion) {
      const item = accordion.closest<HTMLElement>('.accordion-item');
      if (item) {
        this.toggleClass(item, 'is-open');
        accordion.setAttribute('aria-expanded', String(item.classList.contains('is-open')));
      }
    }

    if (target.closest('[data-action="collapse"]')) {
      if (window.matchMedia('(max-width: 1024px)').matches) {
        this.renderer.removeClass(this.document.body, 'sidebar-open');
      } else {
        this.toggleClass(this.document.body, 'sidebar-collapsed');
      }
    }
    if (target.closest('[data-action="mobile-menu"]')) {
      this.renderer.addClass(this.document.body, 'sidebar-open');
    }
    if (target.closest('.sidebar-overlay')) {
      this.renderer.removeClass(this.document.body, 'sidebar-open');
    }

    const mobileToggle = target.closest<HTMLElement>('.menu-toggle');
    if (mobileToggle) {
      const panel = this.document.querySelector<HTMLElement>('#mobilePanel');
      if (panel) {
        const open = !panel.classList.contains('is-open');
        this.toggleClass(panel, 'is-open', open);
        mobileToggle.setAttribute('aria-expanded', String(open));
      }
    }
    if (target.closest('#mobilePanel a')) {
      this.document.querySelector('#mobilePanel')?.classList.remove('is-open');
    }

    if (target.closest('[data-action="theme"], [data-action="site-theme"]')) {
      this.setTheme(this.document.documentElement.dataset['theme'] === 'dark' ? 'light' : 'dark');
    }
    const themeChoice = target.closest<HTMLElement>('[data-theme-choice]');
    if (themeChoice) {
      const choice = themeChoice.dataset['themeChoice'];
      if (choice) {
        this.setTheme(choice);
      }
    }

    const modalOpener = target.closest<HTMLElement>('[data-modal-open]');
    if (modalOpener) {
      event.preventDefault();
      this.openModal(modalOpener.dataset['modalOpen'] ?? '', window);
    }
    const closer = target.closest<HTMLElement>('[data-close]');
    const modalCloser = closer?.closest<HTMLElement>('.modal-backdrop');
    if (modalCloser) {
      this.closeModal(modalCloser, window);
    }
    if (target.classList.contains('modal-backdrop') && !target.hasAttribute('data-managed')) {
      this.closeModal(target as HTMLElement, window);
    }

    const passwordToggle = target.closest<HTMLElement>('[data-toggle-password]');
    if (passwordToggle) {
      const input = passwordToggle.parentElement?.querySelector<HTMLInputElement>('input');
      if (input) {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        passwordToggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
        passwordToggle.innerHTML = `<i data-lucide="${show ? 'eye-off' : 'eye'}"></i>`;
        this.icons.render();
      }
    }

    const toggle = target.closest<HTMLElement>('[data-toggle]');
    const toggleClass = toggle?.dataset['toggle'];
    if (toggle && toggleClass) {
      const on = !toggle.classList.contains(toggleClass);
      this.toggleClass(toggle, toggleClass, on);
      toggle.setAttribute('aria-pressed', String(on));
      if (toggle.dataset['labelOn']) {
        const label = toggle.querySelector('span');
        if (label) {
          label.textContent = on ? toggle.dataset['labelOn'] : (toggle.dataset['labelOff'] ?? '');
        }
      }
    }

    const segment = target.closest<HTMLElement>('.segmented button');
    segment?.parentElement?.querySelectorAll<HTMLElement>('button').forEach(button => {
      this.toggleClass(button, 'is-active', button === segment);
    });

    const billing = target.closest<HTMLElement>('[data-billing]');
    if (billing) {
      const yearly = billing.dataset['billing'] === 'yearly';
      this.document.querySelectorAll<HTMLElement>('.price[data-monthly]').forEach(price => {
        const amount = yearly ? price.dataset['yearly'] : price.dataset['monthly'];
        price.innerHTML = `${amount}<small> /month${yearly ? ', billed yearly' : ''}</small>`;
      });
    }

    const pulse = target.closest<HTMLElement>('[data-pulse]');
    if (pulse) {
      this.renderer.removeClass(pulse, 'pulse');
      void pulse.offsetWidth;
      this.renderer.addClass(pulse, 'pulse');
    }
  }

  private toggleClass(element: Element, className: string, force?: boolean): void {
    const shouldAdd = force ?? !element.classList.contains(className);
    if (shouldAdd) {
      this.renderer.addClass(element, className);
    } else {
      this.renderer.removeClass(element, className);
    }
  }

  private closeDropdowns(except?: HTMLElement): void {
    this.document.querySelectorAll<HTMLElement>('.dropdown.is-open').forEach(dropdown => {
      if (dropdown === except) {
        return;
      }

      this.renderer.removeClass(dropdown, 'is-open');
      dropdown.querySelector('[data-dropdown-trigger]')?.setAttribute('aria-expanded', 'false');
    });
  }

  private openModal(selector: string, window: Window): void {
    const modal = this.document.querySelector<HTMLElement>(selector);
    if (!modal) {
      return;
    }
    modal.hidden = false;
    this.document.body.style.overflow = 'hidden';
    window.requestAnimationFrame(() => this.renderer.addClass(modal, 'is-open'));
    window.setTimeout(() => modal.querySelector<HTMLElement>('input, select, textarea, [data-close]')?.focus(), 80);
  }

  private closeModal(modal: HTMLElement, window: Window): void {
    this.renderer.removeClass(modal, 'is-open');
    window.setTimeout(() => {
      modal.hidden = true;
      if (!this.document.querySelector('.modal-backdrop.is-open')) {
        this.document.body.style.overflow = '';
      }
    }, 200);
  }

  private initializeDropzones(): Array<() => void> {
    const cleanup: Array<() => void> = [];
    this.document.querySelectorAll<HTMLElement>('.dropzone').forEach(dropzone => {
      ['dragenter', 'dragover'].forEach(eventName => {
        cleanup.push(this.renderer.listen(dropzone, eventName, (event: Event) => {
          event.preventDefault();
          this.renderer.addClass(dropzone, 'is-dragover');
        }));
      });
      ['dragleave', 'drop'].forEach(eventName => {
        cleanup.push(this.renderer.listen(dropzone, eventName, (event: Event) => {
          event.preventDefault();
          this.renderer.removeClass(dropzone, 'is-dragover');
        }));
      });
    });
    return cleanup;
  }

  private initializeKanban(window: Window): Array<() => void> {
    const cleanup: Array<() => void> = [];
    let dragged: HTMLElement | null = null;
    cleanup.push(this.renderer.listen(this.document, 'dragstart', (event: Event) => {
      const card = (event.target as Element | null)?.closest<HTMLElement>('.k-card');
      if (card) {
        dragged = card;
        this.renderer.addClass(card, 'is-dragging');
      }
    }));
    cleanup.push(this.renderer.listen(this.document, 'dragend', () => {
      if (dragged) {
        this.renderer.removeClass(dragged, 'is-dragging');
      }
      dragged = null;
      this.document.querySelectorAll('.kanban-list.is-over').forEach(list => {
        this.renderer.removeClass(list, 'is-over');
      });
    }));

    this.document.querySelectorAll<HTMLElement>('.kanban-list').forEach(list => {
      if (list.closest('[data-kanban-managed]')) {
        // Kanban piloté par Angular : seul l'effet visuel de survol est géré ici.
        cleanup.push(this.renderer.listen(list, 'dragover', () => this.renderer.addClass(list, 'is-over')));
        cleanup.push(this.renderer.listen(list, 'dragleave', () => this.renderer.removeClass(list, 'is-over')));
        cleanup.push(this.renderer.listen(list, 'drop', () => {
          this.renderer.removeClass(list, 'is-over');
          dragged = null;
        }));
        return;
      }
      cleanup.push(this.renderer.listen(list, 'dragover', (event: Event) => {
        if (dragged) {
          event.preventDefault();
          this.renderer.addClass(list, 'is-over');
        }
      }));
      cleanup.push(this.renderer.listen(list, 'dragleave', () => this.renderer.removeClass(list, 'is-over')));
      cleanup.push(this.renderer.listen(list, 'drop', (event: Event) => {
        event.preventDefault();
        this.renderer.removeClass(list, 'is-over');
        if (!dragged) {
          return;
        }
        const addButton = list.querySelector('.k-add');
        list.insertBefore(dragged, addButton);
        this.document.querySelectorAll<HTMLElement>('.kanban-col').forEach(column => {
          const badge = column.querySelector<HTMLElement>('.kanban-head .badge');
          if (badge) {
            badge.textContent = String(column.querySelectorAll('.k-card').length);
          }
        });
      }));
    });
    return cleanup;
  }
}
