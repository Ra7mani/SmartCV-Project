import { DOCUMENT } from '@angular/common';
import { Inject, Injectable } from '@angular/core';

interface LucideWindow extends Window {
  lucide?: {
    createIcons: () => void;
  };
}

@Injectable({ providedIn: 'root' })
export class IconRendererService {
  constructor(@Inject(DOCUMENT) private readonly document: Document) {}

  render(): void {
    const window = this.document.defaultView as LucideWindow | null;
    window?.lucide?.createIcons();
  }
}
