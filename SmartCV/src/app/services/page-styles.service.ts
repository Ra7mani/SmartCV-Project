import { DOCUMENT } from '@angular/common';
import { Inject, Injectable } from '@angular/core';
import { TemplatePageDefinition } from '../models/template-page.model';
import { TEMPLATE_PAGES } from '../pages/template-pages';

const ASSET_ROOT = '/assets/smartcv-ai/css/';
const SHARED_STYLES = new Set(['variables', 'reset', 'global', 'components', 'layout']);
const STYLE_ORDER = [
  'variables', 'reset', 'global', 'components', 'layout',
  'landing', 'dashboard', 'recruiter', 'analysis', 'jobs', 'matching', 'responsive'
];

@Injectable({ providedIn: 'root' })
export class PageStylesService {
  private readonly links = new Map<string, HTMLLinkElement>();
  private readonly styles = Array.from(new Set(TEMPLATE_PAGES.flatMap(page => page.styles)));

  constructor(
    @Inject(DOCUMENT) private readonly document: Document
  ) {}

  activate(page: TemplatePageDefinition): void {
    const activeStyles = new Set(page.styles);
    STYLE_ORDER
      .filter(style => this.styles.includes(style) && !SHARED_STYLES.has(style) && activeStyles.has(style))
      .forEach(style => this.getLink(style));
    this.links.forEach((link, style) => {
      link.media = activeStyles.has(style) ? 'all' : 'not all';
    });
  }

  deactivate(): void {
    this.links.forEach((link, style) => {
      if (!SHARED_STYLES.has(style)) {
        link.media = 'not all';
      }
    });
  }

  private getLink(style: string): HTMLLinkElement {
    const existing = this.links.get(style);
    if (existing) {
      return existing;
    }

    const renderedLink = this.document.head.querySelector<HTMLLinkElement>(
      `link[data-smartcv-template-style="${style}"]`
    );
    if (renderedLink) {
      this.links.set(style, renderedLink);
      return renderedLink;
    }

    const link = this.document.createElement('link');
    link.rel = 'preload';
    link.setAttribute('as', 'style');
    link.href = `${ASSET_ROOT}${style}.css`;
    link.media = 'not all';
    link.setAttribute('data-smartcv-template-style', style);
    link.setAttribute('onload', "this.onload=null;this.rel='stylesheet'");
    this.document.head.appendChild(link);
    this.links.set(style, link);
    return link;
  }
}
